import { resolveSimulationSettings, type RennWorld } from '@/types/world'
import type { PerspectiveCamera } from 'three'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import { GAME_TESTER_SNAPSHOT_VERSION, gameTesterWorldHash, isSnapshotSocketGrabs, type GameTesterCameraSnapshot, type GameTesterRestoreResult, type GameTesterSnapshot } from '../snapshot'
import { captureGameTesterTransformerState, restoreGameTesterTransformerState } from './transformerState'
import { captureSnapshotEntities, captureSnapshotGrabs, restoreSnapshotEntities } from './entityState'
import { applyGameTesterCamera, captureGameTesterCamera, type GameTesterViewport } from './cameraState'
import { isGameTesterCameraSnapshot } from '../cameraSnapshotValidation'
import { DEFAULT_FREE_FLY_KEYS } from '@/types/camera'

const unsupported = [
  'Custom script globals and non-serializable inventory or mission state',
  'Physics contact cache and suspension internals',
  'Random state, pending callbacks, transient effects and camera smoothing history',
  'External onSpawn side effects are not replayed on restore',
  'Runtime entity creation/deletion and material or arbitrary document mutations',
  'Held hardware input is recorded for diagnosis and released on browser restore',
]
const buildId = (): string | null => typeof __BUILD_SHA__ === "string" ? __BUILD_SHA__ : null
export function captureBrowserSnapshot(handles: SceneRuntimeHandleBag, cam: PerspectiveCamera | null, worldId?: string, sourceWorld?: RennWorld, viewport?: GameTesterViewport): GameTesterSnapshot | null {
  const registry = handles.registryRef.current
  if (!registry || handles.gameTesterRestoringRef?.current) return null
  const keyboard = handles.rawKeyboardRef.current
  const wheel = handles.rawWheelRef.current
  const touch = handles.touchDriveRef?.current
  const entities = captureSnapshotEntities(registry, handles.physicsRef.current)
  const grabs = captureSnapshotGrabs(handles.physicsRef.current)
  const transformers = captureGameTesterTransformerState(registry, entities.map(entity => entity.id))
  const scripts = handles.scriptRunnerRef.current?.captureGameTesterState() ?? null
  const cameraCtrl = handles.cameraCtrlRef.current
  return {
    version: GAME_TESTER_SNAPSHOT_VERSION, worldId: worldId ?? null,
    worldHash: gameTesterWorldHash(sourceWorld ?? handles.worldRef.current), buildId: buildId(), capturedAt: new Date().toISOString(),
    simulation: {
      tick: handles.gameTesterTickRef?.current ?? 0, dt: resolveSimulationSettings(handles.worldRef.current.world.simulation).fixedDt, time: handles.timeRef.current,
      entities,
      ...(grabs ? { grabs } : {}),
      transformers: transformers.states,
      activeAvatarId: handles.avatarSessionRef.current?.getCurrentAvatarId() ?? null,
      scripts,
      input: keyboard && wheel ? { keys: { ...keyboard }, wheel: { ...wheel }, ...(touch ? { touch: { ...touch } } : {}) } : undefined,
    },
    camera: cam ? captureGameTesterCamera(cam, cameraCtrl?.captureAvatarFocusState() ?? null, viewport,
      cameraCtrl?.captureGameTesterSmoothedFollowTarget()) : null,
    diagnostics: { unsupported: [...unsupported, ...transformers.unsupported, ...(scripts?.unsupported ?? [])] },
  }
}

/** Restore only the perspective, leaving simulation and saved data untouched. */
export function restoreBrowserCamera(handles: SceneRuntimeHandleBag, cam: PerspectiveCamera | null, saved: GameTesterCameraSnapshot): boolean {
  if (!cam || !applyGameTesterCamera(cam, saved)) return false
  // The saved world pose is authoritative. The tester-specific reset seeds
  // controller state without applying a preset or starting a vehicle blend.
  handles.cameraCtrlRef.current?.restoreGameTesterCameraFocus(saved.focus ?? null, saved.smoothedFollowTarget)
  if (handles.freeFlyKeysRef?.current) Object.assign(handles.freeFlyKeysRef.current, DEFAULT_FREE_FLY_KEYS)
  return true
}

function finiteTuple(value: unknown, length: number): value is number[] {
  return Array.isArray(value) && value.length === length && Array.from(value).every(Number.isFinite)
}

function validSnapshotEntities(entities: unknown): entities is GameTesterSnapshot['simulation']['entities'] {
  if (!Array.isArray(entities)) return false
  const ids = new Set<string>()
  for (const entity of entities) {
    if (!entity || typeof entity.id !== 'string' || !entity.id || ids.has(entity.id) ||
      !finiteTuple(entity.position, 3) || !finiteTuple(entity.quaternion, 4) || !finiteTuple(entity.scale, 3) ||
      (entity.linearVelocity !== null && !finiteTuple(entity.linearVelocity, 3)) ||
      (entity.angularVelocity !== null && !finiteTuple(entity.angularVelocity, 3))) return false
    const squaredLength = entity.quaternion.reduce((sum: number, value: number) => sum + value * value, 0)
    if (!Number.isFinite(squaredLength) || squaredLength < 1e-16) return false
    ids.add(entity.id)
  }
  return true
}

export function restoreBrowserSnapshot(handles: SceneRuntimeHandleBag, cam: PerspectiveCamera | null, snapshot: GameTesterSnapshot, _sourceWorld?: RennWorld): GameTesterRestoreResult {
  const registry = handles.registryRef.current
  if (!registry) return { ok: false, fatal: true, warnings: ['Runtime is still initializing'] }
  // Reject an unusable snapshot before changing poses, scripts or camera state.
  if (!snapshot || snapshot.version !== GAME_TESTER_SNAPSHOT_VERSION || !snapshot.simulation ||
    !Number.isSafeInteger(snapshot.simulation.tick) || snapshot.simulation.tick < 0 ||
    !Number.isFinite(snapshot.simulation.time) || snapshot.simulation.time < 0 ||
    !validSnapshotEntities(snapshot.simulation.entities) ||
    !snapshot.diagnostics || !Array.isArray(snapshot.diagnostics.unsupported) ||
    snapshot.diagnostics.unsupported.some(warning => typeof warning !== 'string')) {
    return { ok: false, fatal: true, warnings: ['Invalid game tester snapshot'] }
  }
  if (snapshot.camera !== null && !isGameTesterCameraSnapshot(snapshot.camera)) {
    return { ok: false, fatal: true, warnings: ['Invalid camera snapshot'] }
  }
  if (snapshot.camera && !cam) return { ok: false, fatal: true, warnings: ['Camera runtime unavailable'] }
  if (snapshot.simulation.grabs !== undefined &&
    !isSnapshotSocketGrabs(snapshot.simulation.grabs, new Set(snapshot.simulation.entities.map(entity => entity.id)))) {
    return { ok: false, fatal: true, warnings: ['Invalid socket grab state'] }
  }
  try {
    return applyBrowserSnapshot(handles, cam, snapshot, registry)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    return { ok: false, fatal: true, warnings: [`Could not apply game tester snapshot: ${message}`] }
  }
}

function applyBrowserSnapshot(handles: SceneRuntimeHandleBag, cam: PerspectiveCamera | null, snapshot: GameTesterSnapshot, registry: NonNullable<SceneRuntimeHandleBag['registryRef']['current']>): GameTesterRestoreResult {
  const warnings = [...snapshot.diagnostics.unsupported]
  if (snapshot.buildId !== buildId()) warnings.push('Snapshot build differs from current build')
  if (!snapshot.buildId) warnings.push('Build identity unavailable')
  const entityRestore = restoreSnapshotEntities(registry, handles.physicsRef.current, snapshot.simulation.entities, snapshot.simulation.grabs)
  let entitiesComplete = entityRestore.ok
  const errors = entityRestore.ok ? [] : [...entityRestore.warnings]
  if (entityRestore.ok) warnings.push(...entityRestore.warnings)
  const avatar = handles.avatarSessionRef.current
  if (snapshot.simulation.activeAvatarId && !avatar?.setCurrentAvatar(snapshot.simulation.activeAvatarId)) errors.push('Could not restore controlled avatar')
  if (snapshot.simulation.scripts) {
    const runner = handles.scriptRunnerRef.current
    if (runner) {
      errors.push(...runner.restoreGameTesterState(snapshot.simulation.scripts))
      // Sampling vehicle animations can move the actor and set locks; reapply authoritative body state.
      const reapplied = restoreSnapshotEntities(registry, handles.physicsRef.current, snapshot.simulation.entities, snapshot.simulation.grabs)
      entitiesComplete &&= reapplied.ok
      if (reapplied.ok) warnings.push(...reapplied.warnings)
      else errors.push(...reapplied.warnings)
    }
    else errors.push('Script runtime unavailable')
  }
  if (snapshot.simulation.transformers) errors.push(...restoreGameTesterTransformerState(registry, snapshot.simulation.transformers))
  handles.timeRef.current = snapshot.simulation.time
  if (handles.gameTesterTickRef) handles.gameTesterTickRef.current = snapshot.simulation.tick
  if (snapshot.camera && cam) {
    if (!restoreBrowserCamera(handles, cam, snapshot.camera)) errors.push('Invalid camera snapshot')
  }
  const keyboard = handles.rawKeyboardRef.current
  if (keyboard) for (const key of Object.keys(keyboard) as (keyof typeof keyboard)[]) keyboard[key] = false
  const wheel = handles.rawWheelRef.current
  if (wheel) for (const key of Object.keys(wheel) as (keyof typeof wheel)[]) wheel[key] = 0
  if (handles.touchDriveRef?.current) handles.touchDriveRef.current = { steer: 0, drive: 0 }
  avatar?.setInteractionDown(false)
  handles.activeDebugForcesRef.current = []
  return { ok: entitiesComplete && errors.length === 0, warnings: [...errors, ...warnings] }
}
