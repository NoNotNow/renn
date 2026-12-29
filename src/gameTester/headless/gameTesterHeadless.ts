import { LogicVerificationHost } from '@/agent/logicVerificationHost'
import { prepareWorldForLogicVerification } from '@/agent/prepareWorldForLogicVerification'
import { captureSnapshotEntities, captureSnapshotGrabs, restoreSnapshotEntities } from '@/gameTester/runtime/entityState'
import { captureGameTesterTransformerState, restoreGameTesterTransformerState } from '@/gameTester/runtime/transformerState'
import { getGameTesterSnapshotCoreError } from '@/gameTester/snapshotValidation'
import {
  GAME_TESTER_SNAPSHOT_VERSION,
  gameTesterWorldHash,
  type GameTesterRestoreResult,
  type GameTesterSavePayload,
  type GameTesterSnapshot,
} from '@/gameTester/snapshot'

/** Capture the shared state. The headless host has no rendered camera. */
export function captureGameTesterHeadless(
  host: LogicVerificationHost,
  identity: { worldId?: string | null; buildId?: string | null } = {},
): GameTesterSnapshot {
  const { world, registry, physicsWorld, dt } = host.getLiveSceneConfig()
  const entities = captureSnapshotEntities(registry, physicsWorld)
  const grabs = captureSnapshotGrabs(physicsWorld)
  const transformers = captureGameTesterTransformerState(registry, entities.map(entity => entity.id))
  const scripts = host.captureGameTesterScripts()
  return {
    version: GAME_TESTER_SNAPSHOT_VERSION,
    worldId: identity.worldId ?? null,
    worldHash: gameTesterWorldHash(world),
    buildId: identity.buildId ?? null,
    capturedAt: new Date().toISOString(),
    simulation: {
      tick: host.getStepCount(),
      time: host.getSimTime(),
      nextTransformerFrameIndex: registry.getGameTesterNextTransformerFrameIndex(),
      dt,
      input: host.getGameTesterInput(),
      entities,
      ...(grabs ? { grabs } : {}),
      transformers: transformers.states,
      activeAvatarId: host.getControlledEntityId(),
      scripts,
    },
    camera: null,
    diagnostics: { unsupported: [
      ...(scripts ? scripts.unsupported ?? [] : ['Script state is unavailable when the optional game tester script runtime is disabled']),
      'Physics contacts and controller state are not restored',
      'Camera state is unavailable in the headless verification host',
      ...transformers.unsupported,
    ] },
  }
}

/** Always rebuild from the saved document before applying state. Caller owns the returned host. */
export async function restoreGameTesterHeadless(
  payload: GameTesterSavePayload,
  options: { dt?: number } = {},
): Promise<GameTesterRestoreResult & { host: LogicVerificationHost | null }> {
  const { snapshot, world, assets } = payload
  const coreError = getGameTesterSnapshotCoreError(snapshot)
  if (coreError) {
    return { ok: false, warnings: [coreError === 'socketGrabs' ? 'Invalid socket grab state' : 'Invalid game tester snapshot'], host: null }
  }
  // Headless captures use the host's migrated document. A caller may still
  // supply the original document passed to create(), which is prepared again
  // by the host. Compare both representations without mutating the caller.
  if (gameTesterWorldHash(world) !== snapshot.worldHash) {
    let preparedHash: string | null = null
    try { preparedHash = gameTesterWorldHash(prepareWorldForLogicVerification(world)) } catch { /* Invalid document */ }
    if (preparedHash !== snapshot.worldHash) {
      return { ok: false, warnings: ['World content differs from the snapshot'], host: null }
    }
  }
  const dt = options.dt ?? snapshot.simulation.dt
  if (dt !== undefined && (!Number.isFinite(dt) || dt <= 0)) {
    return { ok: false, warnings: ['A positive finite simulation timestep is required'], host: null }
  }
  const { tick, time, entities, activeAvatarId, input } = snapshot.simulation
  const host = await LogicVerificationHost.create({
    world, assets, dt,
    ...(snapshot.simulation.scripts ? { gameTesterScripts: 'restore' as const, controlledEntityId: activeAvatarId } :
      activeAvatarId ? { controlledEntityId: activeAvatarId } : {}),
  })
  try {
    const { registry, physicsWorld } = host.getLiveSceneConfig()
    if (snapshot.simulation.nextTransformerFrameIndex !== undefined) {
      registry.restoreGameTesterNextTransformerFrameIndex(snapshot.simulation.nextTransformerFrameIndex)
    }
    const entityRestore = restoreSnapshotEntities(registry, physicsWorld, entities, snapshot.simulation.grabs)
    let entitiesComplete = entityRestore.ok
    const warnings = [...entityRestore.warnings]
    host.restoreGameTesterClock(tick, time, input)
    if (snapshot.simulation.scripts) {
      const scriptWarnings = host.restoreGameTesterScripts(snapshot.simulation.scripts)
      if (scriptWarnings.length) {
        host.dispose()
        return { ok: false, warnings: [...warnings, ...scriptWarnings], host: null }
      }
      // Vehicle animation sampling can change body poses and transition locks.
      const reapplied = restoreSnapshotEntities(registry, physicsWorld, entities, snapshot.simulation.grabs)
      entitiesComplete &&= reapplied.ok
      warnings.push(...reapplied.warnings)
    }
    if (snapshot.simulation.transformers) {
      const transformerWarnings = restoreGameTesterTransformerState(registry, snapshot.simulation.transformers)
      if (transformerWarnings.length) {
        host.dispose()
        return { ok: false, warnings: [...warnings, ...transformerWarnings], host: null }
      }
    }
    if (snapshot.camera) warnings.push('Camera cannot be restored in the headless verification host')
    if (!entitiesComplete) {
      host.dispose()
      return { ok: false, warnings, host: null }
    }
    return { ok: true, warnings: [...warnings, ...snapshot.diagnostics.unsupported, 'Physics controller internals are not restored'], host }
  } catch (error) {
    host.dispose()
    throw error
  }
}
