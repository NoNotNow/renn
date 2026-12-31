import type { MutableRefObject, RefObject } from 'react'
import type { RawDriveTouchState, RawKeyboardState, RawWheelState } from '@/types/transformer'
import type { FreeFlyKeys } from '@/types/camera'
import type { RawMouseDragState } from '@/input/rawMouseDrag'
import * as THREE from 'three'
import { loadWorld } from '@/loader/loadWorld'
import type { LoadedEntity } from '@/loader/loadWorld'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import {
  type CameraConfig,
  type EditorFreePose,
  type RennWorld,
  type Rotation,
  type Vec3,
} from '@/types/world'
import { CameraController } from '@/camera/cameraController'
import type { HudPatch } from '@/scripts/gameApi'
import type { ScriptRunner } from '@/scripts/scriptRunner'
import type { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import type { VariableOverlayController } from '@/runtime/variableOverlayController'
import type { CoordinateOverlayController } from '@/runtime/coordinateOverlayController'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { runSceneRuntimePhysicsAndRegistry } from '@/runtime/sceneRuntimeSessionPhysics'
import { reloadOnStaleBundle } from '@/utils/staleBundleRecovery'
import {
  installSceneRuntimeAvatarCycleKeydown,
  installSceneRuntimeBuilderPickGizmo,
  installSceneRuntimeResizeHandling,
  scheduleSceneRuntimeFrameLoop,
} from '@/runtime/sceneRuntimeSessionFrame'
import type { ActiveDebugForce } from '@/runtime/debugForces'
import {
  type BuilderGizmoMode,
} from '@/editor/transformGizmoController'
import type { SceneFrameTiming } from '@/runtime/frameTiming'
import {
  collectMaterialMapAssetIds,
  scheduleMaterialTextureDecodePrefetch,
  warmUpRendererTextures,
  type PrefetchDisposer,
} from '@/loader/prefetchMaterialTextures'
import {
  executeSceneRuntimeLoadPath,
  isStaleSceneRuntimeLoadGeneration,
  runSceneRuntimeGpuWarmUp,
} from '@/runtime/sceneRuntimeSessionLoad'
import { disposeAssetResolverIfStaleLoadWorld, disposeUnregisteredSceneRuntimeLoad } from './sceneRuntimeLoadResources'
import { disposeSceneRuntimeSession } from '@/runtime/sceneRuntimeSessionTeardown'
import { disposeMobileVisualGeometry } from '@/runtime/mobileVisualGeometry'
import { disposeWorldLights } from '@/loader/worldLights'
import type { GameTesterFrameCaptureQueue, GameTesterFrameMetrics } from '@/gameTester/runtime/captureFrame'
import type { GameTesterSnapshot, GameTesterRestoreResult } from '@/gameTester/snapshot'
import { restoreBrowserSnapshot } from '@/gameTester/runtime/browserState'
import type { AvatarSession } from '@/runtime/avatarSession'
import { disposeSceneRenderer, type RendererDiagnostics, type SceneRenderer } from '@/runtime/sceneRenderer'


/**
 * Serializable inputs that force tearing down and rebuilding the SceneView runtime
 * (mirrors the main scene-setup `useEffect` dependency list in SceneView.tsx).
 *
 * Refs (`freeFlyKeysRef`, `editorFreePoseRef`) are intentionally omitted — they are
 * stable for a SceneView instance and do not participate in the restart key today.
 */
/** Inputs for full runtime restart. World `shadowsEnabled` is excluded — incremental shadow effect in SceneView. */
export interface SceneRuntimeRestartInputs {
  sceneKey: string
  sceneVersion: number
  logarithmicDepthBuffer: boolean | undefined
  videoTextureMaxAnisotropy: number | undefined
  playMode: boolean
  /** Backend choice: changing it rebuilds the runtime with the other renderer. */
  renderBackend?: string
  /** Meshlet pipeline flag: only meaningful on WebGPU, but part of the key for symmetry. */
  meshletPipeline?: boolean
}

/** Stable string compared across React effect runs to decide full runtime restart. */
export function buildSceneRuntimeRestartKey(inputs: SceneRuntimeRestartInputs): string {
  return JSON.stringify({
    sceneKey: inputs.sceneKey,
    sceneVersion: inputs.sceneVersion,
    logarithmicDepthBuffer: inputs.logarithmicDepthBuffer ?? null,
    videoTextureMaxAnisotropy: inputs.videoTextureMaxAnisotropy ?? null,
    playMode: inputs.playMode,
    renderBackend: inputs.renderBackend ?? null,
    meshletPipeline: inputs.meshletPipeline ?? null,
  })
}

/** Host-owned React state and bridges the runtime pushes during load / teardown. */
export interface SceneRuntimeHostCallbacks {
  setSceneBootstrapPending: (pending: boolean) => void
  setScene: (scene: THREE.Scene | null) => void
  setCamera: (camera: THREE.PerspectiveCamera | null) => void
  setRenderer: (renderer: SceneRenderer | null) => void
  /**
   * Which backend was actually built and why a WebGPU request degraded to WebGL. Optional so
   * existing hosts (and tests) keep working; the runtime simply skips diagnostics without it.
   */
  setRendererDiagnostics?: (diagnostics: RendererDiagnostics | null) => void
  setWorldLoadError: (message: string | null) => void
  setSchemaLoadWarnings: (warnings: string[]) => void
  setRegistryEpoch: (updater: (prev: number) => number) => void
  setScriptSnackbarMessage: (message: string | null) => void
  setHudScore: (score: number) => void
  setHudDamage: (damage: number) => void
  setHudDrive: (drive: { speedMs: number; wheelAngle: number }) => void
  resetHud: () => void
}

/** Ref bag SceneView owns; session mutates during load and teardown. */
export interface SceneRuntimeHandleBag {
  effectIdRef: MutableRefObject<number>
  assetResolverRef: MutableRefObject<DisposableAssetResolver | null>
  entitiesRef: MutableRefObject<LoadedEntity[]>
  registryRef: MutableRefObject<RenderItemRegistry | null>
  cameraCtrlRef: MutableRefObject<CameraController | null>
  avatarSessionRef: MutableRefObject<AvatarSession | null>
  physicsRef: MutableRefObject<PhysicsWorld | null>
  scriptRunnerRef: MutableRefObject<ScriptRunner | null>
  css2dRendererRef: MutableRefObject<CSS2DRenderer | null>
  variableOverlayControllerRef: MutableRefObject<VariableOverlayController | null>
  coordinateOverlayControllerRef: MutableRefObject<CoordinateOverlayController | null>
  frameRef: MutableRefObject<number>
  frameTimingRef: MutableRefObject<SceneFrameTiming | null>
  resizeHandlerRef: MutableRefObject<(() => void) | null>
  savedCameraStateRef: MutableRefObject<{
    position: THREE.Vector3
    quaternion: THREE.Quaternion
    up: THREE.Vector3
  } | null>
  disposePickGizmoRef: MutableRefObject<(() => void) | null>
  syncGizmoAttachRef: MutableRefObject<(() => void) | null>
  gizmoDraggingRef: MutableRefObject<boolean>
  worldRef: MutableRefObject<RennWorld>
  assetsRef: MutableRefObject<Map<string, Blob>>
  playModeRef: MutableRefObject<boolean>
  editNavigationModeRef: MutableRefObject<boolean>
  runPhysicsRef: MutableRefObject<boolean>
  runScriptsRef: MutableRefObject<boolean>
  rawKeyboardRef: RefObject<RawKeyboardState>
  mobileKeysRef?: MutableRefObject<RawKeyboardState>
  rawWheelRef: RefObject<RawWheelState>
  /** Optional: HUD steering-wheel touch axes (null/ref-with-null when the HUD is hidden). */
  touchDriveRef?: MutableRefObject<RawDriveTouchState | null>
  timeRef: MutableRefObject<number>
  gameTesterTickRef?: MutableRefObject<number>
  /** Next transformer scheduling frame, held while the tester is paused. */
  gameTesterNextTransformerFrameRef?: MutableRefObject<number>
  gameTesterPausedRef?: MutableRefObject<boolean>
  gameTesterRestoringRef?: MutableRefObject<boolean>
  /** Tester **Schritt**: queued single-tick requests, one consumed per rAF frame while paused. */
  gameTesterStepRequestRef?: MutableRefObject<number>
  /** Tester **Zeitlupe**: simulated seconds per real second, `1` (or absent) leaves the loop unchanged. */
  gameTesterSpeedRef?: MutableRefObject<number>
  gameTesterCaptureQueue?: GameTesterFrameCaptureQueue
  gameTesterFrameMetrics?: GameTesterFrameMetrics
  recordFrameStatsOverlayRef: MutableRefObject<boolean>
  activeDebugForcesRef: MutableRefObject<ActiveDebugForce[]>
  freeFlyKeysRef: RefObject<FreeFlyKeys | null>
  rawMouseDragRef: RefObject<RawMouseDragState | null>
  orbitWheelRef: MutableRefObject<{ deltaX: number; deltaY: number; zoomLog: number }>
  editorFreePoseRef?: MutableRefObject<EditorFreePose | null>
  lastEditorPoseWriteTimeRef: MutableRefObject<number>
  selectedEntityIdsRef: MutableRefObject<string[]>
  gizmoModeRef: MutableRefObject<BuilderGizmoMode>
  onSelectEntityRef: MutableRefObject<SceneViewSelectEntityFn | undefined>
  onEntityPoseCommitRef: MutableRefObject<
    ((commits: import('@/editor/transformGizmoController').BuilderPoseCommitEntry[]) => void) | undefined
  >
  onCurrentAvatarChangeRef: MutableRefObject<((entityId: string | null) => void) | undefined>
  onTexturePaintStrokeEndRef: MutableRefObject<
    ((payload: import('@/editor/transformGizmoController').TexturePaintStrokePayload) => string | void | Promise<string | void>) | undefined
  >
  pushUndoBeforePaintStrokeRef: MutableRefObject<(() => void) | undefined>
  textureBrushRgbRef: MutableRefObject<Vec3>
  textureBrushAlphaRef: MutableRefObject<number>
  textureBrushRadiusPxRef: MutableRefObject<number>
  getPaintTargetAssetIdRef: MutableRefObject<((entityId: string) => string | null) | undefined>
  prepareWorldPaintStrokeRef: MutableRefObject<
    ((entityId: string) => Promise<{ mapAssetId: string; blob: Blob } | null>) | undefined
  >
  showGameHudRef: MutableRefObject<boolean>
  showRearViewMirrorRef?: MutableRefObject<boolean>
  mobilePerformanceRef?: MutableRefObject<boolean>
  hudPatchBridgeRef: MutableRefObject<(patch: HudPatch) => void>
  lastHudDriveRef: MutableRefObject<{ speedMs: number; wheelAngle: number } | null>
  /** HUD rear-view mirror camera (created on the first HUD frame, reused afterwards). */
  rearViewCameraRef: MutableRefObject<THREE.PerspectiveCamera | null>
  skyDomeRef: MutableRefObject<THREE.Mesh | null>
  coordinateOverlayDisplayVidRef: MutableRefObject<string | null>
}

export type SceneViewSelectEntityFn = (
  entityId: string | null,
  options?: { additive?: boolean; range?: boolean; orderedVisibleEntityIds?: readonly string[] },
) => void



export interface SceneRuntimeSessionConfig {
  world: RennWorld
  restartKey: string
  container: HTMLElement
  host: SceneRuntimeHostCallbacks
  handles: SceneRuntimeHandleBag
  cameraConfig?: CameraConfig
  runPhysics: boolean
  runScripts: boolean
  shadowsEnabled: boolean
  /** Initial device render scale. Changes are applied incrementally by SceneView. */
  pixelRatio?: number
  initialPosesRef?: MutableRefObject<
    Map<string, { position: Vec3; rotation: Rotation; scale?: Vec3 }> | null
  >
  gameTesterSourceWorld?: RennWorld
  gameTesterRestore?: GameTesterSnapshot | null
  onGameTesterRestored?: (result: GameTesterRestoreResult) => void
  onPosesRestored?: (poses: Map<string, { position: Vec3; rotation: Rotation; scale?: Vec3 }>) => void
}

export interface SceneRuntimeRuntimeDeps {
  loadWorld: typeof loadWorld
  warmUpRendererTextures: typeof warmUpRendererTextures
  scheduleMaterialTextureDecodePrefetch: typeof scheduleMaterialTextureDecodePrefetch
  collectMaterialMapAssetIds: typeof collectMaterialMapAssetIds
  requestAnimationFrame: typeof requestAnimationFrame
  cancelAnimationFrame: typeof cancelAnimationFrame
  importRapierPhysics: () => Promise<typeof import('@/physics/rapierPhysics')>
}

export function createDefaultSceneRuntimeRuntimeDeps(): SceneRuntimeRuntimeDeps {
  return {
    loadWorld,
    warmUpRendererTextures,
    scheduleMaterialTextureDecodePrefetch,
    collectMaterialMapAssetIds,
    // Must not pass bare rAF refs — unbound calls throw "Illegal invocation" in browsers.
    requestAnimationFrame: (callback) => requestAnimationFrame(callback),
    cancelAnimationFrame: (handle) => cancelAnimationFrame(handle),
    importRapierPhysics: () => import('@/physics/rapierPhysics'),
  }
}

/**
 * Long-lived handles shared by the animation loop, imperative SceneView ref API,
 * and incremental effects (gravity, camera config, shadows).
 */
export interface SceneRuntimeSession extends SceneRuntimeHandles {
  /** Idempotent; safe to call after dispose. */
  start(): void
  /** Stops rAF, disposes GPU/physics/registry, clears bridges. */
  dispose(): void
}

export interface SceneRuntimeHandles {
  readonly generation: number
}

// A handle bag can outlive a session. Stop its previous owner before publishing a new run,
// including when a different session object starts with the same bag.
const sceneRuntimeOwners = new WeakMap<MutableRefObject<number>, () => void>()

export function createSceneRuntimeSession(
  config: SceneRuntimeSessionConfig,
  deps: SceneRuntimeRuntimeDeps = createDefaultSceneRuntimeRuntimeDeps(),
): SceneRuntimeSession {
  const { host, handles } = config
  let disposed = false
  let generation = 0
  let stopCurrent: (() => void) | null = null

  return {
    get generation() {
      return generation
    },
    start(): void {
      if (disposed) return
      const requestedGeneration = ++generation
      sceneRuntimeOwners.get(handles.effectIdRef)?.()
      // Teardown callbacks may have started a newer session synchronously.
      if (disposed || generation !== requestedGeneration || sceneRuntimeOwners.has(handles.effectIdRef)) return
      handles.effectIdRef.current += 1
      const currentEffectId = handles.effectIdRef.current
      let cancelled = false
      const isActiveGeneration = () =>
        !isStaleSceneRuntimeLoadGeneration(() => cancelled, handles.effectIdRef, currentEffectId)
      const isCancelled = () => !isActiveGeneration()
      const scriptSnackbarTimer = { id: undefined as number | undefined }
      let cam: THREE.PerspectiveCamera | null = null
      let rend: SceneRenderer | null = null
      let cameraCtrl: CameraController | null = null
      let sessionScene: THREE.Scene | null = null
      let ownedLoad: { entities: readonly LoadedEntity[]; assetResolver: DisposableAssetResolver | null } | null = null
      let ownedRegistry: RenderItemRegistry | null = null
      let ownedPhysics: PhysicsWorld | null = null
      let loadPathPending = false
      let ro: ResizeObserver | null = null
      let removeAvatarKeydown: (() => void) | undefined
      let disposeEffects: (() => void) | null = null
      let prefetchDisposer: PrefetchDisposer | null = null

      const releaseUnregisteredLoad = (): void => {
        if (!ownedLoad) return
        disposeUnregisteredSceneRuntimeLoad(ownedLoad, sessionScene, handles)
        ownedLoad = null
      }

      const stop = (): void => {
        if (cancelled) return
        const ownsHandles = isActiveGeneration()
        // Host callbacks during teardown may synchronously stop or restart us.
        cancelled = true
        if (sceneRuntimeOwners.get(handles.effectIdRef) === stop) sceneRuntimeOwners.delete(handles.effectIdRef)
        if (stopCurrent === stop) stopCurrent = null
        if (ownsHandles) {
          disposeSceneRuntimeSession({
            config, host, handles, deps, scriptSnackbarTimer, prefetchDisposer, ownedLoad,
            deferOwnedLoadRelease: loadPathPending,
            gpu: { cam, rend, cameraCtrl, loadedScene: sessionScene },
            listeners: { ro, removeAvatarKeydown },
            disposeEffects,
            markCancelled: () => { cancelled = true },
          })
        } else {
          // The shared effect ID was changed outside this session. Keep the newer
          // generation's handles and bridges intact and release only local resources.
          prefetchDisposer?.cancel()
          disposeEffects?.()
          removeAvatarKeydown?.()
          ro?.disconnect()
          if (rend) {
            disposeSceneRenderer(rend)
            if (rend.domElement.parentNode === config.container) config.container.removeChild(rend.domElement)
          }
          if (ownedRegistry) {
            ownedRegistry.clear()
            if (handles.registryRef.current === ownedRegistry) handles.registryRef.current = null
            if (sessionScene) {
              disposeMobileVisualGeometry(sessionScene)
              disposeWorldLights(sessionScene)
            }
            disposeAssetResolverIfStaleLoadWorld(ownedLoad?.assetResolver)
            if (handles.assetResolverRef.current === ownedLoad?.assetResolver) handles.assetResolverRef.current = null
            ownedLoad = null
          } else if (!loadPathPending) releaseUnregisteredLoad()
          if (ownedPhysics) {
            ownedPhysics.dispose()
            if (handles.physicsRef.current === ownedPhysics) handles.physicsRef.current = null
          }
        }
      }
      stopCurrent = stop
      sceneRuntimeOwners.set(handles.effectIdRef, stop)

      host.setSceneBootstrapPending(true)
      if (!isActiveGeneration()) return
      if (handles.gameTesterTickRef) handles.gameTesterTickRef.current = 0
      if (handles.gameTesterNextTransformerFrameRef) handles.gameTesterNextTransformerFrameRef.current = 1
      if (handles.gameTesterRestoringRef) handles.gameTesterRestoringRef.current = Boolean(config.gameTesterRestore)
      host.setSchemaLoadWarnings([])
      if (!isActiveGeneration()) return
      host.setWorldLoadError(null)
      if (!isActiveGeneration()) return
      host.setHudScore(0)
      if (!isActiveGeneration()) return
      host.setHudDamage(0)
      if (!isActiveGeneration()) return

      let restoreReported = false
      const reportRestore = (result: GameTesterRestoreResult): void => {
        if (!config.gameTesterRestore || restoreReported || !isActiveGeneration()) return
        restoreReported = true
        if (!result.fatal && handles.gameTesterRestoringRef) handles.gameTesterRestoringRef.current = false
        config.onGameTesterRestored?.(result)
      }
      const reportError = (err: unknown): void => {
        if (!isActiveGeneration()) return
        console.error('Failed to load world:', err)
        // A missing hashed chunk means this tab predates the deployed build.
        // Reloading beats reporting a fatal world-load error the user cannot act on.
        if (reloadOnStaleBundle(err)) return
        const msg = err instanceof Error
          ? err.message
          : typeof err === 'string' ? err : 'Unknown error while loading the world.'
        host.setWorldLoadError(msg)
        if (!isActiveGeneration()) return
        host.setSceneBootstrapPending(false)
        reportRestore({ ok: false, fatal: true, warnings: [msg] })
      }

      deps.loadWorld(config.world, () => handles.assetsRef.current).then(async (loadResult) => {
        if (!isActiveGeneration()) {
          // World switched while this load was in flight: the scene never reached a registry or the
          // renderer, so nothing else will release it. `loadWorld` always builds a fresh Scene, so
          // its mobile geometry and world lights are safe to dispose here (entities are released
          // separately, below, because other loads may share their cached assets).
          disposeUnregisteredSceneRuntimeLoad(loadResult, loadResult.scene)
          return
        }
        sessionScene = loadResult.scene
        ownedLoad = { entities: loadResult.entities, assetResolver: loadResult.assetResolver }
        loadPathPending = true
        let loadPath: Awaited<ReturnType<typeof executeSceneRuntimeLoadPath>>
        try {
          loadPath = await executeSceneRuntimeLoadPath({
            config, host, handles, cancelled: isCancelled, currentEffectId, scriptSnackbarTimer, loadResult,
            onRendererCreated: (renderer, camera, controller) => {
              rend = renderer
              cam = camera
              cameraCtrl = controller
            },
          })
        } finally {
          loadPathPending = false
          // A pending renderer can still be compiling this scene after stop().
          if (!isActiveGeneration()) releaseUnregisteredLoad()
        }
        if (!loadPath || !isActiveGeneration()) return

        const loadedScene = loadPath.loadedScene
        const loadedWorld = loadPath.loadedWorld
        const entities = loadPath.entities
        const assetResolver = loadPath.assetResolver
        const controlledEntityIdRef = loadPath.controlledEntityIdRef
        const avatarSession = loadPath.avatarSession

        const installPickGizmoIfBuilder = (): void => {
          installSceneRuntimeBuilderPickGizmo({
            isActiveGeneration, loadedScene, cam, rend, handles,
          })
        }

        runSceneRuntimePhysicsAndRegistry({
          config, host, handles, deps, cancelled: isCancelled, currentEffectId,
          loadedWorld, entities, controlledEntityIdRef, installPickGizmoIfBuilder,
          onPhysicsAdopted: (physics) => { ownedPhysics = physics },
          onRegistryAdopted: (registry) => { ownedRegistry = registry },
          onRegistryReady: () => {
            if (!config.gameTesterRestore || !isActiveGeneration()) return
            const result = restoreBrowserSnapshot(handles, cam, config.gameTesterRestore, config.gameTesterSourceWorld)
            reportRestore(result)
          },
          onRegistryError: reportError,
        })

        // Host callbacks can synchronously stop or restart a session.
        if (!isActiveGeneration()) return
        prefetchDisposer = runSceneRuntimeGpuWarmUp({
          config, host, handles, deps, rend: loadPath.rend, loadedScene, loadedWorld, assetResolver, isActiveGeneration,
        })
        if (!isActiveGeneration()) {
          prefetchDisposer?.cancel()
          return
        }

        disposeEffects = scheduleSceneRuntimeFrameLoop({
          isCancelled, handles, host, requestAnimationFrame: deps.requestAnimationFrame,
          cam, rend, loadedScene,
        })
        removeAvatarKeydown = installSceneRuntimeAvatarCycleKeydown(avatarSession, handles)
        ro = installSceneRuntimeResizeHandling({
          container: config.container, handles, getCam: () => cam, getRend: () => rend,
        })
      }).catch(reportError)
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      stopCurrent?.()
    },
  }
}

/** Test-only no-op for contract tests; production uses `createSceneRuntimeSession`. */
export function createSceneRuntimeSessionStub(
  config: SceneRuntimeSessionConfig,
): SceneRuntimeSession {
  let disposed = false
  const generation = 0
  return {
    generation,
    start() {
      if (disposed) return
      config.host.setSceneBootstrapPending(true)
      config.host.setSceneBootstrapPending(false)
    },
    dispose() {
      if (disposed) return
      disposed = true
      config.host.setScene(null)
      config.host.setCamera(null)
      config.host.setRenderer(null)
      config.host.resetHud()
    },
  }
}
