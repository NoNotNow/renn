import * as THREE from 'three'
import type { CameraController } from '@/camera/cameraController'
import { setTransformerHudFn, setTransformerSnackbarFn } from '@/transformers/customCodeTransformer'
import type { LoadedEntity } from '@/loader/loadWorld'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { disposeStaleLoadWorldEntities } from './sceneRuntimeLoadResources'
import { disposeSceneRenderer, type SceneRenderer } from '@/runtime/sceneRenderer'
import { setVariableOverlayFn } from '@/runtime/variableOverlayBridge'
import { setCoordinateOverlayFn } from '@/runtime/coordinateOverlayBridge'
import type { PrefetchDisposer } from '@/loader/prefetchMaterialTextures'
import { disposeMobileVisualGeometry } from '@/runtime/mobileVisualGeometry'
import { setPerformanceLocalLights } from '@/runtime/performanceLocalLights'
import { disposeWorldLights } from '@/loader/worldLights'
import type {
  SceneRuntimeHandleBag,
  SceneRuntimeHostCallbacks,
  SceneRuntimeRuntimeDeps,
  SceneRuntimeSessionConfig,
} from './sceneRuntimeSession'

/** Live GPU objects held in session closure after a successful load. */
export interface SceneRuntimeTeardownGpu {
  cam: THREE.PerspectiveCamera | null
  rend: SceneRenderer | null
  cameraCtrl: CameraController | null
  loadedScene?: THREE.Scene | null
}

export interface SceneRuntimeTeardownListeners {
  ro: ResizeObserver | null
  removeAvatarKeydown: (() => void) | undefined
}

export interface DisposeSceneRuntimeSessionArgs {
  config: SceneRuntimeSessionConfig
  host: SceneRuntimeHostCallbacks
  handles: SceneRuntimeHandleBag
  deps: SceneRuntimeRuntimeDeps
  scriptSnackbarTimer: { id: number | undefined }
  prefetchDisposer: PrefetchDisposer | null
  /** Resources owned by this load before the registry takes ownership. */
  ownedLoad?: { entities: readonly LoadedEntity[]; assetResolver: DisposableAssetResolver | null } | null
  /** An in-flight renderer may still be using the load's resources. */
  deferOwnedLoadRelease?: boolean
  gpu: SceneRuntimeTeardownGpu
  listeners: SceneRuntimeTeardownListeners
  /** Disposes world-owned effects (particles, launch state) created by the frame loop. */
  disposeEffects?: (() => void) | null
  /** Set session `cancelled` so in-flight load / rAF bail out. */
  markCancelled: () => void
}

/**
 * Mirrors the SceneView main-effect cleanup block: bridges/HUD first, then
 * null physics ref → stop rAF → registry clear → physics dispose → DOM.
 */
export function disposeSceneRuntimeSession(args: DisposeSceneRuntimeSessionArgs): void {
  const { config, host, handles, deps, gpu, listeners, markCancelled } = args
  const { cam, rend, cameraCtrl } = gpu
  cameraCtrl?.dispose?.()

  host.setSceneBootstrapPending(false)
  markCancelled()
  handles.gameTesterCaptureQueue?.cancelPending()
  handles.gameTesterFrameMetrics?.clear()
  if (gpu.loadedScene && !args.deferOwnedLoadRelease) {
    setPerformanceLocalLights(gpu.loadedScene, false)
    disposeMobileVisualGeometry(gpu.loadedScene)
    disposeWorldLights(gpu.loadedScene)
  }
  args.prefetchDisposer?.cancel()

  setTransformerSnackbarFn(null)
  setTransformerHudFn(null)
  if (args.scriptSnackbarTimer.id !== undefined) {
    window.clearTimeout(args.scriptSnackbarTimer.id)
    args.scriptSnackbarTimer.id = undefined
  }
  host.setScriptSnackbarMessage(null)
  host.resetHud()

  handles.disposePickGizmoRef.current?.()
  handles.disposePickGizmoRef.current = null
  handles.syncGizmoAttachRef.current = null
  handles.gizmoDraggingRef.current = false

  // `useSkyDome` and `useWorldAudio` own their own dispose; they re-run when
  // `scene` flips to null (below) and on hook unmount.

  const assetResolver = args.ownedLoad === undefined ? handles.assetResolverRef.current : args.ownedLoad?.assetResolver
  if (!args.deferOwnedLoadRelease) assetResolver?.dispose()
  if (handles.assetResolverRef.current === assetResolver) handles.assetResolverRef.current = null

  if (cam && cameraCtrl) {
    const camConfig = cameraCtrl.getConfig()
    const saveFreePose =
      handles.editNavigationModeRef.current || (camConfig.control ?? 'free') === 'free'
    if (saveFreePose) {
      handles.savedCameraStateRef.current = {
        position: cam.position.clone(),
        quaternion: cam.quaternion.clone(),
        up: cam.up.clone(),
      }
    }
  }

  // Clear physics ref immediately so any in-flight frame sees null (legacy SceneView order).
  const pw = handles.physicsRef.current
  handles.physicsRef.current = null

  deps.cancelAnimationFrame(handles.frameRef.current)
  if (args.disposeEffects) {
    try {
      args.disposeEffects()
    } catch (e) {
      console.warn('Error disposing scene effects:', e)
    }
  }
  listeners.removeAvatarKeydown?.()
  if (listeners.ro) {
    listeners.ro.disconnect()
  }
  const resizeHandler = handles.resizeHandlerRef.current
  if (resizeHandler) {
    window.removeEventListener('resize', resizeHandler)
    handles.resizeHandlerRef.current = null
  }

  handles.avatarSessionRef.current = null
  handles.cameraCtrlRef.current = null
  handles.scriptRunnerRef.current = null

  const registry = handles.registryRef.current
  registry?.clear()
  handles.registryRef.current = null
  if (!registry && args.ownedLoad && !args.deferOwnedLoadRelease) {
    disposeStaleLoadWorldEntities(args.ownedLoad.entities)
  }
  if (args.ownedLoad && handles.entitiesRef.current === args.ownedLoad.entities) handles.entitiesRef.current = []
  handles.activeDebugForcesRef.current = []

  if (pw) {
    try {
      pw.dispose()
    } catch (e) {
      console.warn('Error disposing physics world:', e)
    }
  }

  handles.variableOverlayControllerRef.current?.dispose()
  handles.variableOverlayControllerRef.current = null
  handles.coordinateOverlayControllerRef.current?.dispose()
  handles.coordinateOverlayControllerRef.current = null
  const css2d = handles.css2dRendererRef.current
  if (css2d) {
    try {
      if (config.container && css2d.domElement.parentNode === config.container) {
        config.container.removeChild(css2d.domElement)
      }
    } catch (e) {
      console.warn('Error removing CSS2D layer:', e)
    }
    handles.css2dRendererRef.current = null
  }
  setVariableOverlayFn(null)
  setCoordinateOverlayFn(null)

  if (rend) {
    // `disposeSceneRenderer` handles the WebGPU backend's async `dispose()` too.
    disposeSceneRenderer(rend)
    try {
      if (config.container && rend.domElement.parentNode === config.container) {
        config.container.removeChild(rend.domElement)
      }
    } catch (e) {
      console.warn('Error removing renderer canvas:', e)
    }
  }

  host.setScene(null)
  host.setCamera(null)
  host.setRenderer(null)
  host.setRendererDiagnostics?.(null)
}
