import * as THREE from 'three'
import type { CameraController } from '@/camera/cameraController'
import { setTransformerHudFn, setTransformerSnackbarFn } from '@/transformers/customCodeTransformer'
import { releaseAll } from '@/loader/sharedAssets'
import { disposeSceneRenderer, type SceneRenderer } from '@/runtime/sceneRenderer'
import { setVariableOverlayFn } from '@/runtime/variableOverlayBridge'
import { setCoordinateOverlayFn } from '@/runtime/coordinateOverlayBridge'
import type { PrefetchDisposer } from '@/loader/prefetchMaterialTextures'
import { disposeMobileVisualGeometry } from '@/runtime/mobileVisualGeometry'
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

  host.setSceneBootstrapPending(false)
  markCancelled()
  handles.gameTesterCaptureQueue?.cancelPending()
  handles.gameTesterFrameMetrics?.clear()
  if (gpu.loadedScene) disposeMobileVisualGeometry(gpu.loadedScene)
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

  if (handles.assetResolverRef.current) {
    handles.assetResolverRef.current.dispose()
    handles.assetResolverRef.current = null
  }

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

  handles.registryRef.current?.clear()
  handles.registryRef.current = null
  handles.activeDebugForcesRef.current = []

  // Registry clear above released one reference per entity. Sweep the shared caches only afterwards:
  // `releaseAll` disposes whatever is still held (a load that never reached the registry, a mesh a
  // second path already forgot), and it is idempotent, so a repeated teardown finds nothing to do.
  releaseAll()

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
