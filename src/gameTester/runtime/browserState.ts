import { resolveSimulationSettings, type RennWorld } from '@/types/world'
import type { PerspectiveCamera } from 'three'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import { GAME_TESTER_SNAPSHOT_VERSION, gameTesterWorldHash, type GameTesterCameraSnapshot, type GameTesterRestoreResult, type GameTesterSnapshot } from '../snapshot'
import { captureGameTesterTransformerState, restoreGameTesterTransformerState } from './transformerState'
import { captureSnapshotEntities, restoreSnapshotEntities } from './entityState'
import { applyGameTesterCamera, captureGameTesterCamera, type GameTesterViewport } from './cameraState'

const unsupported = [
  'Custom script globals and non-serializable inventory or mission state',
  'Physics contact cache and suspension internals',
  'Random state, pending callbacks, transient effects and camera smoothing history',
  'External onSpawn side effects are not replayed on restore',
  'Runtime entity creation/deletion and material or arbitrary document mutations',
  'Held hardware input is recorded for diagnosis and released on browser restore',
]
const buildId = (): string | null => typeof __BUILD_SHA__ === "string" ? __BUILD_SHA__ : null
// Play supplies an immutable source document; the runtime uses a separate clone.
const sourceHashes = new WeakMap<RennWorld, string>()

function captureWorldHash(source: RennWorld | undefined, runtimeWorld: RennWorld): string {
  if (!source) return gameTesterWorldHash(runtimeWorld)
  const cached = sourceHashes.get(source)
  if (cached) return cached
  const hash = gameTesterWorldHash(source)
  sourceHashes.set(source, hash)
  return hash
}

export function captureBrowserSnapshot(handles: SceneRuntimeHandleBag, cam: PerspectiveCamera | null, worldId?: string, sourceWorld?: RennWorld, viewport?: GameTesterViewport): GameTesterSnapshot | null {
  const registry = handles.registryRef.current
  if (!registry || handles.gameTesterRestoringRef?.current) return null
  const keyboard = handles.rawKeyboardRef.current
  const wheel = handles.rawWheelRef.current
  const touch = handles.touchDriveRef?.current
  const entities = captureSnapshotEntities(registry, handles.physicsRef.current)
  const transformers = captureGameTesterTransformerState(registry, entities.map(entity => entity.id))
  const scripts = handles.scriptRunnerRef.current?.captureGameTesterState() ?? null
  return {
    version: GAME_TESTER_SNAPSHOT_VERSION, worldId: worldId ?? null,
    worldHash: captureWorldHash(sourceWorld, handles.worldRef.current), buildId: buildId(), capturedAt: new Date().toISOString(),
    simulation: {
      tick: handles.gameTesterTickRef?.current ?? 0, dt: resolveSimulationSettings(handles.worldRef.current.world.simulation).fixedDt, time: handles.timeRef.current,
      entities,
      transformers: transformers.states,
      activeAvatarId: handles.avatarSessionRef.current?.getCurrentAvatarId() ?? null,
      scripts,
      input: keyboard && wheel ? { keys: { ...keyboard }, wheel: { ...wheel }, ...(touch ? { touch: { ...touch } } : {}) } : undefined,
    },
    camera: cam ? captureGameTesterCamera(cam, handles.cameraCtrlRef.current?.captureAvatarFocusState() ?? null, viewport) : null,
    diagnostics: { unsupported: [...unsupported, ...transformers.unsupported, ...(scripts?.unsupported ?? [])] },
  }
}

/** Restore only the perspective, leaving simulation and saved data untouched. */
export function restoreBrowserCamera(handles: SceneRuntimeHandleBag, cam: PerspectiveCamera | null, saved: GameTesterCameraSnapshot): boolean {
  if (!cam || !applyGameTesterCamera(cam, saved)) return false
  if (saved.focus) {
    handles.cameraCtrlRef.current?.applyAvatarFocusState(saved.focus)
    // Applying a focus preset can reposition the camera. The captured world pose wins.
    return applyGameTesterCamera(cam, saved)
  }
  return true
}

export function restoreBrowserSnapshot(handles: SceneRuntimeHandleBag, cam: PerspectiveCamera | null, snapshot: GameTesterSnapshot, sourceWorld?: RennWorld): GameTesterRestoreResult {
  const registry = handles.registryRef.current
  if (!registry) return { ok: false, warnings: ['Runtime is still initializing'] }
  if (snapshot.version !== GAME_TESTER_SNAPSHOT_VERSION) return { ok: false, warnings: ['Unsupported snapshot version'] }
  if (!Number.isFinite(snapshot.simulation.time) || snapshot.simulation.time < 0 || !Number.isInteger(snapshot.simulation.tick) || snapshot.simulation.tick < 0) return { ok: false, warnings: ['Invalid simulation clock'] }
  if (snapshot.worldHash !== gameTesterWorldHash(sourceWorld ?? handles.worldRef.current)) return { ok: false, warnings: ['Snapshot world hash differs from loaded world'] }
  const warnings = [...snapshot.diagnostics.unsupported]
  if (snapshot.buildId !== buildId()) warnings.push('Snapshot build differs from current build')
  if (!snapshot.buildId) warnings.push('Build identity unavailable')
  const errors = restoreSnapshotEntities(registry, handles.physicsRef.current, snapshot.simulation.entities)
  const avatar = handles.avatarSessionRef.current
  if (snapshot.simulation.activeAvatarId && !avatar?.setCurrentAvatar(snapshot.simulation.activeAvatarId)) errors.push('Could not restore controlled avatar')
  if (snapshot.simulation.scripts) {
    const runner = handles.scriptRunnerRef.current
    if (runner) {
      errors.push(...runner.restoreGameTesterState(snapshot.simulation.scripts))
      // Sampling vehicle animations can move the actor and set locks; reapply authoritative body state.
      errors.push(...restoreSnapshotEntities(registry, handles.physicsRef.current, snapshot.simulation.entities))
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
  return { ok: errors.length === 0, warnings: [...errors, ...warnings] }
}
