import { resolveSimulationSettings, type RennWorld } from '@/types/world'
import { collectReferencedAssetIds } from '@/utils/collectReferencedAssetIds'
import {
  GAME_TESTER_SNAPSHOT_VERSION,
  gameTesterCanonicalWorldJson,
  gameTesterWorldHash,
  isSnapshotSocketGrabs,
  type GameTesterSavePayload,
  type GameTesterSnapshot,
} from '../snapshot'
import { GAME_TESTER_REPORT_PRIVACY_WARNING } from './privacy'

export interface GameTesterRetestIdentity {
  worldId: string | null
  worldHash: string | null
  buildId: string | null
}

export interface GameTesterRetestCaptureIdentity extends GameTesterRetestIdentity {
  version?: number
  tick?: number | null
  time?: number | null
  runtimeStateRedacted?: boolean
}

export interface GameTesterRetestCurrentWorld {
  world: RennWorld
  assets: Map<string, Blob>
  worldId: string | null
  buildId: string | null
}

export type GameTesterRetestCompatibilityStatus = 'compatible' | 'confirmationRequired' | 'blocked'

export interface GameTesterRetestCompatibility {
  status: GameTesterRetestCompatibilityStatus
  ok: boolean
  requiresConfirmation: boolean
  /** False for the inexpensive list preview. Only full verification may authorize loading. */
  verified: boolean
  warnings: string[]
  reasons: string[]
}

function result(reasons: string[], warnings: string[], requiresConfirmation: boolean, verified: boolean): GameTesterRetestCompatibility {
  const ok = reasons.length === 0
  return {
    status: !ok ? 'blocked' : requiresConfirmation ? 'confirmationRequired' : 'compatible',
    ok, requiresConfirmation: ok && requiresConfirmation, verified, warnings, reasons,
  }
}

function knownBuild(id: string | null): id is string {
  return typeof id === 'string' && id.trim().length > 0 && !/^(?:unknown|unbekannt|undefined|null|n\/?a|\?)(?:\+.*)?$/i.test(id.trim())
}

function dirtyBuild(id: string): boolean {
  return /(?:^|\+)dirty(?:$|\W)/i.test(id)
}

function worldIdentity(identity: GameTesterRetestIdentity): string | null {
  return identity.worldId ?? (identity.worldHash ? `document:${identity.worldHash}` : null)
}

function validTick(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function validTime(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/** Lightweight metadata check for the report list. It never authorizes loading on its own. */
export function checkGameTesterRetestIdentity(original: GameTesterRetestCaptureIdentity, current: GameTesterRetestIdentity): GameTesterRetestCompatibility {
  const reasons: string[] = []
  const warnings: string[] = []
  let confirmation = false
  if (original.version !== undefined && original.version !== GAME_TESTER_SNAPSHOT_VERSION) {
    reasons.push('Das Snapshot-Format der Aufnahme wird nicht unterstützt.')
  }
  if ((original.tick !== undefined && !validTick(original.tick)) || (original.time !== undefined && !validTime(original.time))) {
    reasons.push('Die Aufnahme enthält einen ungültigen Simulationstakt oder eine ungültige Simulationszeit.')
  }
  if (original.runtimeStateRedacted === true) {
    reasons.push('Für den Datenschutz wurden Skript- oder Transformer-Zustände entfernt. Dieser Snapshot kann nicht sicher wiederhergestellt werden.')
  }
  if (!original.worldHash || !current.worldHash) {
    reasons.push('Der Inhalt der ursprünglichen oder aktuellen Welt ist nicht verifizierbar.')
  } else if (original.worldHash !== current.worldHash) {
    reasons.push('Die aktuelle Welt unterscheidet sich inhaltlich von der ursprünglichen Aufnahme.')
  }
  if (worldIdentity(original) !== worldIdentity(current)) {
    confirmation = true
    warnings.push('Die Welt-ID unterscheidet sich. Der Weltinhalt und die zugehörigen Assets müssen vollständig übereinstimmen.')
  }
  if (!knownBuild(original.buildId) || !knownBuild(current.buildId)) {
    reasons.push('Die Build-ID der ursprünglichen Aufnahme oder des aktuellen Spiels ist unbekannt. Die Kompatibilität kann nicht sicher geprüft werden.')
  } else {
    if (original.buildId !== current.buildId) {
      confirmation = true
      warnings.push(`Der aktuelle Build (${current.buildId}) unterscheidet sich vom ursprünglichen Build (${original.buildId}). Die Aufnahme wird unter der aktuellen Version nachgetestet.`)
    }
    if (dirtyBuild(original.buildId) || dirtyBuild(current.buildId)) {
      confirmation = true
      warnings.push('Mindestens eine Build-ID stammt aus einem Entwicklungsstand mit lokalen Änderungen. Übereinstimmende Build-IDs allein belegen hier keine identischen Programmstände.')
    }
  }
  return result(reasons, warnings, confirmation, false)
}

const assetHashes = new WeakMap<Blob, Promise<string>>()

function blobBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

function assetHash(blob: Blob): Promise<string> {
  const cached = assetHashes.get(blob)
  if (cached) return cached
  const hash = (async () => {
    if (!globalThis.crypto?.subtle) throw new Error('SHA-256 unavailable')
    const digest = await crypto.subtle.digest('SHA-256', await blobBytes(blob))
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  })().catch(error => { assetHashes.delete(blob); throw error })
  assetHashes.set(blob, hash)
  return hash
}

function finiteVector(value: unknown, length: number): value is number[] {
  return Array.isArray(value) && value.length === length && value.every(component => typeof component === 'number' && Number.isFinite(component))
}

function checkRuntimeState(snapshot: GameTesterSnapshot, world: RennWorld, reasons: string[], warnings: string[]): void {
  const simulation = snapshot.simulation
  const privacy = snapshot.diagnostics?.reportPrivacy
  const hasAttachedScripts = world.entities.some(entity => !!entity.scripts?.length)
  const hasCustomState = simulation.transformers?.some(stage => stage.type === 'custom' || stage.custom !== null) === true
  const potentialLegacyRedaction = hasAttachedScripts || (simulation.scripts?.contexts?.length ?? 0) > 0 || hasCustomState
  if (privacy !== undefined && typeof privacy.runtimeStateRedacted !== 'boolean') {
    reasons.push('Die Datenschutz-Metadaten des Snapshots sind ungültig.')
  } else if (privacy === undefined && potentialLegacyRedaction && snapshot.diagnostics?.unsupported?.some(warning => warning === GAME_TESTER_REPORT_PRIVACY_WARNING)) {
    reasons.push('Bei dieser älteren Aufnahme ist unklar, ob Skript- oder Transformer-Zustand für den Datenschutz entfernt wurde.')
  }
  if ((simulation.scripts?.unsupported?.length ?? 0) > 0 || (hasAttachedScripts && !simulation.scripts)) {
    reasons.push('Der Skriptzustand ist nicht vollständig erfasst. Eine sichere Wiederherstellung ist nicht möglich.')
  }
  if (simulation.transformers?.some(stage => stage.type === 'custom' && stage.enabled && stage.custom === null)) {
    reasons.push('Der Zustand eines aktiven Custom-Transformers ist nicht vollständig erfasst.')
  }
  if (simulation.dt !== undefined) {
    const currentDt = resolveSimulationSettings(world.world.simulation).fixedDt
    if (!Number.isFinite(simulation.dt) || simulation.dt <= 0 || Math.abs(simulation.dt - currentDt) > 1e-10) {
      reasons.push('Die gespeicherte Simulationsschrittweite ist ungültig oder entspricht nicht der aktuellen Welt.')
    }
  } else warnings.push('Die ursprüngliche Simulationsschrittweite wurde nicht gespeichert.')
  const ids = new Set<string>()
  if (!Array.isArray(simulation.entities) || simulation.entities.some(entity => {
    if (!entity || typeof entity.id !== 'string' || ids.has(entity.id)) return true
    ids.add(entity.id)
    return !finiteVector(entity.position, 3) || !finiteVector(entity.quaternion, 4) || Math.hypot(...entity.quaternion) < 1e-8 ||
      !finiteVector(entity.scale, 3) || (entity.linearVelocity !== null && !finiteVector(entity.linearVelocity, 3)) ||
      (entity.angularVelocity !== null && !finiteVector(entity.angularVelocity, 3))
  })) {
    reasons.push('Mindestens ein gespeicherter Physikzustand ist ungültig.')
  } else if (ids.size !== world.entities.length || world.entities.some(entity => !ids.has(entity.id))) {
    reasons.push('Die gespeicherten Laufzeitobjekte entsprechen nicht den Objekten der Ausgangswelt.')
  }
  if (simulation.grabs !== undefined && !isSnapshotSocketGrabs(simulation.grabs, ids)) {
    reasons.push('Der gespeicherte Zustand einer gehaltenen Verbindung ist ungültig.')
  }
  if (snapshot.camera !== null && (!snapshot.camera || !finiteVector(snapshot.camera.position, 3) || !finiteVector(snapshot.camera.quaternion, 4) ||
    Math.hypot(...snapshot.camera.quaternion) < 1e-8 || !finiteVector(snapshot.camera.up, 3) || Math.hypot(...snapshot.camera.up) < 1e-8 ||
    !Number.isFinite(snapshot.camera.fov) || snapshot.camera.fov <= 0 || snapshot.camera.fov >= 180 ||
    !Number.isFinite(snapshot.camera.aspect) || snapshot.camera.aspect <= 0)) {
    reasons.push('Die gespeicherte Kameraperspektive ist ungültig.')
  } else if (snapshot.camera === null) warnings.push('Die ursprüngliche Kameraperspektive ist nicht verfügbar.')
}

/** Full check for the selected immutable capture. Compare actual canonical document content
 * and SHA-256 asset bytes, not just the short world fingerprint or the asset names. */
export async function verifyGameTesterRetestCompatibility(payload: GameTesterSavePayload, current: GameTesterRetestCurrentWorld): Promise<GameTesterRetestCompatibility> {
  const { snapshot, world } = payload
  let currentHash: string
  try { currentHash = gameTesterWorldHash(current.world) }
  catch { return result(['Die aktuelle Welt kann nicht verifiziert werden.'], [], false, true) }
  const identity = checkGameTesterRetestIdentity({
    worldId: snapshot.worldId, worldHash: snapshot.worldHash, buildId: snapshot.buildId,
    version: snapshot.version, tick: snapshot.simulation?.tick ?? null, time: snapshot.simulation?.time ?? null,
    runtimeStateRedacted: snapshot.diagnostics?.reportPrivacy?.runtimeStateRedacted,
  }, { worldId: current.worldId, worldHash: currentHash, buildId: current.buildId })
  const { reasons, warnings } = identity
  if (snapshot.version !== GAME_TESTER_SNAPSHOT_VERSION || !snapshot.simulation) {
    return result(reasons, warnings, identity.requiresConfirmation, true)
  }
  try {
    if (gameTesterWorldHash(world) !== snapshot.worldHash) reasons.push('Die gespeicherte Ausgangswelt stimmt nicht mit ihrem Snapshot überein.')
    if (gameTesterCanonicalWorldJson(world) !== gameTesterCanonicalWorldJson(current.world)) {
      if (snapshot.worldHash === currentHash) reasons.push('Die Welt-Prüfsumme stimmt überein, der vollständige Weltinhalt unterscheidet sich jedoch.')
      else if (!reasons.some(reason => reason.includes('inhaltlich'))) reasons.push('Der vollständige Weltinhalt unterscheidet sich.')
    }
    checkRuntimeState(snapshot, world, reasons, warnings)
    if (reasons.length) return result(reasons, warnings, identity.requiresConfirmation, true)
    const originalIds = collectReferencedAssetIds(world)
    const currentIds = collectReferencedAssetIds(current.world)
    if (originalIds.size !== currentIds.size || [...originalIds].some(id => !currentIds.has(id))) {
      reasons.push('Die von den Welten benötigten Asset-IDs stimmen nicht überein.')
      return result(reasons, warnings, identity.requiresConfirmation, true)
    }
    // Sequential hashing bounds memory use even for large model libraries.
    for (const id of originalIds) {
      const saved = payload.assets.get(id)
      const live = current.assets.get(id)
      if (!saved || !live) {
        reasons.push(`Das benötigte Asset „${id}“ fehlt in der ursprünglichen Aufnahme oder der aktuellen Welt.`)
        continue
      }
      if (saved.size !== live.size || saved.type !== live.type || await assetHash(saved) !== await assetHash(live)) {
        reasons.push(`Das benötigte Asset „${id}“ unterscheidet sich in Inhalt oder Dateityp.`)
      }
    }
  } catch {
    reasons.push('Welt, Snapshot oder Asset-Inhalte konnten nicht vollständig verifiziert werden.')
  }
  if ((snapshot.diagnostics?.unsupported?.length ?? 0) > 0) {
    warnings.push('Der ursprüngliche Snapshot enthält bekannte Einschränkungen bei der Zustandswiederherstellung.')
  }
  return result(reasons, warnings, identity.requiresConfirmation, true)
}
