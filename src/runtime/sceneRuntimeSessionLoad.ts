import { readTerraceCameraCookie } from './terraceCameraCookie'
import type { MutableRefObject } from 'react'
import * as THREE from 'three'
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import type { LoadedEntity } from '@/loader/loadWorld'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import type { CameraConfig, RennWorld } from '@/types/world'
import { applyInitialSceneCameraPose } from '@/runtime/sceneInitialCameraPose'
import {
  createSceneRenderer,
  disposeSceneRenderer,
  type SceneRenderer,
} from '@/runtime/sceneRenderer'
import { setMobileTextureQuality } from '@/runtime/mobileTextureQuality'
import { setPerformanceLocalLights } from '@/runtime/performanceLocalLights'
import { disposeMobileVisualGeometry, setMobileVisualGeometry } from '@/runtime/mobileVisualGeometry'
import { CameraController } from '@/camera/cameraController'
import type { HudPatch } from '@/scripts/gameApi'
import { createRegistryGameAPI } from '@/scripts/registryGameApi'
import { ScriptRunner } from '@/scripts/scriptRunner'
import { BUILDER_VARIABLE_OVERLAY_GROUP_WIDTH } from '@/editor/transformGizmoController'
import { getSceneUserData } from '@/types/sceneUserData'
import {
  type PrefetchDisposer,
} from '@/loader/prefetchMaterialTextures'
import { setTransformerHudFn, setTransformerSnackbarFn } from '@/transformers/customCodeTransformer'
import { VariableOverlayController } from '@/runtime/variableOverlayController'
import { CoordinateOverlayController } from '@/runtime/coordinateOverlayController'
import { AvatarSession } from '@/runtime/avatarSession'
import { applySceneViewportSize, resolveSceneViewportSize } from '@/runtime/sceneViewportSize'
import type {
  SceneRuntimeHandleBag,
  SceneRuntimeHostCallbacks,
  SceneRuntimeRuntimeDeps,
  SceneRuntimeSessionConfig,
} from './sceneRuntimeSession'

/** A getter lets asynchronous work observe cancellation after an await. */
export type SceneRuntimeCancellation = () => boolean

/** Check the current cancellation state and the shared effect ID together. */
export function isStaleSceneRuntimeLoadGeneration(
  cancelled: SceneRuntimeCancellation,
  effectIdRef: MutableRefObject<number>,
  currentEffectId: number,
): boolean {
  return cancelled() || effectIdRef.current !== currentEffectId
}

export { disposeAssetResolverIfStaleLoadWorld, disposeStaleLoadWorldEntities } from './sceneRuntimeLoadResources'

export interface SceneRuntimeLoadWorldResult {
  scene: THREE.Scene
  entities: LoadedEntity[]
  world: RennWorld
  assetResolver: DisposableAssetResolver | null
  warnings: string[]
}

export interface SceneRuntimeLoadPathResult {
  cam: THREE.PerspectiveCamera
  rend: SceneRenderer
  cameraCtrl: CameraController
  loadedScene: THREE.Scene
  loadedWorld: RennWorld
  entities: LoadedEntity[]
  assetResolver: DisposableAssetResolver | null
  controlledEntityIdRef?: { current: string | null }
  avatarSession: AvatarSession | null
}

export interface SceneRuntimeLoadPathContext {
  config: SceneRuntimeSessionConfig
  host: SceneRuntimeHostCallbacks
  handles: SceneRuntimeHandleBag
  cancelled: SceneRuntimeCancellation
  currentEffectId: number
  scriptSnackbarTimer: { id: number | undefined }
  loadResult: SceneRuntimeLoadWorldResult
  /** Register the renderer before publishing it or returning across a microtask boundary. */
  onRendererCreated?: (renderer: SceneRenderer, cam: THREE.PerspectiveCamera, cameraCtrl: CameraController) => void
}

/**
 * Camera, renderer, CSS2D, script runner, and overlay controllers after `loadWorld` resolves.
 * Returns null when generation guard aborts (resolver disposed).
 *
 * Async because the renderer factory is (`WebGPURenderer.init()` / `compileAsync()`); the WebGL
 * path resolves immediately. The generation guard is re-checked after the await so a cancelled
 * load does not leave a renderer canvas in a container that belongs to the next generation.
 */
export async function executeSceneRuntimeLoadPath(
  ctx: SceneRuntimeLoadPathContext,
): Promise<SceneRuntimeLoadPathResult | null> {
  const { config, host, handles, loadResult } = ctx
  const { scene: loadedScene, entities, world: loadedWorld, assetResolver, warnings } = loadResult
  const isStale = () => isStaleSceneRuntimeLoadGeneration(ctx.cancelled, handles.effectIdRef, ctx.currentEffectId)

  if (isStale()) {
    return null
  }

  host.setWorldLoadError(null)
  if (isStale()) return null

  if (warnings.length > 0) {
    host.setSchemaLoadWarnings(warnings)
  }
  if (isStale()) return null

  setMobileTextureQuality(loadedScene, handles.mobilePerformanceRef?.current === true)
  if (handles.mobilePerformanceRef?.current) {
    await setMobileVisualGeometry(loadedScene, true).catch((error: unknown) => {
      console.warn('Unable to apply mobile visual geometry:', error)
    })
    if (isStale()) {
      disposeMobileVisualGeometry(loadedScene)
      return null
    }
    if (!handles.mobilePerformanceRef.current) disposeMobileVisualGeometry(loadedScene)
  }
  setPerformanceLocalLights(loadedScene, handles.mobilePerformanceRef?.current === true)
  handles.entitiesRef.current = entities
  host.setScene(loadedScene)
  if (isStale()) return null
  handles.assetResolverRef.current = assetResolver

  const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 1000)

  const currentCameraConfig = config.cameraConfig ?? config.world.world.camera
  applyInitialSceneCameraPose(
    cam,
    currentCameraConfig,
    handles.editNavigationModeRef.current,
    handles.savedCameraStateRef.current,
  )
  host.setCamera(cam)
  if (isStale()) return null

  const getEntityPosition = (entityId: string): THREE.Vector3 | null => {
    const reg = handles.registryRef.current
    if (reg) return reg.getVisualPositionAsVector3(entityId) ?? null
    const obj = loadedScene.getObjectByName(entityId)
    return obj instanceof THREE.Mesh ? obj.position.clone() : null
  }

  const getEntityQuaternion = (entityId: string): THREE.Quaternion | null => {
    const reg = handles.registryRef.current
    if (reg) return reg.getVisualRotationAsQuaternion(entityId) ?? null
    return null
  }

  const getEntityTraversal = (entityId: string): boolean =>
    handles.physicsRef.current?.getCharacterMotionState(entityId)?.traversal === true

  const cameraCtrl = new CameraController({
    camera: cam,
    scene: loadedScene,
    cameraConfig: config.cameraConfig,
    getEntityPosition,
    getEntityQuaternion,
    getEntityTraversal,
  })
  cameraCtrl.resetFreeFlySmoothing()
  handles.cameraCtrlRef.current = cameraCtrl

  const controlledEntityIdRef: { current: string | null } = { current: null }
  const avatarSession = new AvatarSession({
    entities: loadedWorld.entities,
    worldCamera: (config.cameraConfig ?? loadedWorld.world.camera) as CameraConfig | undefined,
    getCameraController: () => cameraCtrl,
    controlledEntityIdRef,
    applyInitialFocus: config.runScripts && config.runPhysics,
    onCurrentAvatarChange: (id) => handles.onCurrentAvatarChangeRef.current?.(id),
  })
  // Restore only the play camera for the Terrace Village example.
  if (handles.playModeRef.current && typeof document !== 'undefined' &&
    new URLSearchParams(window.location.search).get('example') === 'terrace_village') {
    const target = avatarSession.getCurrentAvatarId()
    const saved = target ? readTerraceCameraCookie(document.cookie, target) : null
    if (saved) cameraCtrl.applyAvatarFocusState(saved)
  }
  handles.avatarSessionRef.current = avatarSession

  const getPhysicsWorld = () => handles.physicsRef.current
  const onScriptSnackbar = (message: string, durationSeconds: number) => {
    if (isStale()) return
    if (ctx.scriptSnackbarTimer.id !== undefined) {
      window.clearTimeout(ctx.scriptSnackbarTimer.id)
      ctx.scriptSnackbarTimer.id = undefined
    }
    host.setScriptSnackbarMessage(message)
    if (isStale()) return
    const ms = Math.max(durationSeconds * 1000, 10_000)
    ctx.scriptSnackbarTimer.id = window.setTimeout(() => {
      ctx.scriptSnackbarTimer.id = undefined
      host.setScriptSnackbarMessage(null)
    }, ms)
  }
  setTransformerSnackbarFn(onScriptSnackbar)
  const onHudPatch = (patch: HudPatch) => {
    if (!isStale()) handles.hudPatchBridgeRef.current(patch)
  }
  setTransformerHudFn(onHudPatch)
  const gameApi = createRegistryGameAPI({
    getRegistry: () => handles.registryRef.current,
    getPhysicsWorld,
    entities: () => handles.entitiesRef.current.map(({ entity }) => entity),
    timeRef: handles.timeRef,
    onSnackbar: onScriptSnackbar,
    onHudPatch,
    avatarSession,
  })
  const scriptRunner = new ScriptRunner(loadedWorld, gameApi, (id) => {
    const obj = loadedScene.getObjectByName(id)
    return obj instanceof THREE.Mesh ? obj : null
  }, entities, Boolean(config.gameTesterSourceWorld || config.gameTesterRestore))
  handles.scriptRunnerRef.current = scriptRunner
  if (!config.gameTesterRestore) {
    for (const { entity } of entities) {
      scriptRunner.runOnSpawn(entity.id)
      if (isStale()) return null
    }
  }

  // Backend choice lives in `sceneRenderer.ts`: WebGL by default, WebGPU when the world (or
  // `?renderer=`) asks for it and the browser has an adapter, WebGL again (with a recorded reason)
  // on any WebGPU failure. Sizing, shadow flags and canvas styles are identical for both.
  const created = await createSceneRenderer({
    container: config.container,
    settings: config.world.world,
    shadowsEnabled: config.shadowsEnabled,
    pixelRatio: config.pixelRatio,
    // Documented WebGPU warm-up: compiles the node materials and prepares the meshlet geometry.
    // Ignored on WebGL, which has no equivalent.
    warmUp: { scene: loadedScene, camera: cam },
  })
  const rend = created.renderer
  cameraCtrl.setCharacterFragmentFadeSupported(!(rend as SceneRenderer & { isWebGPURenderer?: boolean }).isWebGPURenderer)
  const viewportSize = resolveSceneViewportSize(config.container, 'initial')
  if (isStale()) {
    disposeSceneRenderer(rend)
    if (rend.domElement.parentNode === config.container) {
      config.container.removeChild(rend.domElement)
    }
    return null
  }
  ctx.onRendererCreated?.(rend, cam, cameraCtrl)
  host.setRenderer(rend)
  if (isStale()) return null
  host.setRendererDiagnostics?.({
    backend: created.backend,
    meshlets: created.meshlets,
    fallbackReason: created.fallbackReason,
  })
  if (isStale()) return null

  const css2d = new CSS2DRenderer()
  applySceneViewportSize(viewportSize, { css2d })
  css2d.domElement.style.position = 'absolute'
  css2d.domElement.style.left = '0'
  css2d.domElement.style.top = '0'
  css2d.domElement.style.pointerEvents = 'none'
  css2d.domElement.style.zIndex = '1'
  config.container.appendChild(css2d.domElement)
  handles.css2dRendererRef.current = css2d

  handles.variableOverlayControllerRef.current?.dispose()
  handles.variableOverlayControllerRef.current = handles.playModeRef.current
    ? null
    : new VariableOverlayController(loadedScene, BUILDER_VARIABLE_OVERLAY_GROUP_WIDTH)

  handles.coordinateOverlayControllerRef.current?.dispose()
  handles.coordinateOverlayControllerRef.current = handles.playModeRef.current
    ? null
    : new CoordinateOverlayController(loadedScene)

  const sceneUserData = getSceneUserData(loadedScene)
  if (sceneUserData.directionalLight) sceneUserData.directionalLight.castShadow = config.shadowsEnabled
  applySceneViewportSize(viewportSize, { camera: cam })

  return {
    cam,
    rend,
    cameraCtrl,
    loadedScene,
    loadedWorld,
    entities,
    assetResolver,
    controlledEntityIdRef,
    avatarSession,
  }
}

export interface SceneRuntimeGpuWarmUpInput {
  config: SceneRuntimeSessionConfig
  host: SceneRuntimeHostCallbacks
  handles: SceneRuntimeHandleBag
  deps: SceneRuntimeRuntimeDeps
  rend: SceneRenderer
  loadedScene: THREE.Scene
  loadedWorld: RennWorld
  assetResolver: DisposableAssetResolver | null
  isActiveGeneration?: () => boolean
}

/** GPU warm-up, bootstrap completion, and idle texture prefetch after load path. */
export function runSceneRuntimeGpuWarmUp(input: SceneRuntimeGpuWarmUpInput): PrefetchDisposer | null {
  const { host, handles, deps, rend, loadedScene, loadedWorld, assetResolver } = input
  if (input.isActiveGeneration && !input.isActiveGeneration()) return null
  deps.warmUpRendererTextures(rend, loadedScene)
  if (input.isActiveGeneration && !input.isActiveGeneration()) return null
  host.setSceneBootstrapPending(false)
  if (input.isActiveGeneration && !input.isActiveGeneration()) return null

  if (assetResolver) {
    return deps.scheduleMaterialTextureDecodePrefetch(
      assetResolver,
      deps.collectMaterialMapAssetIds(loadedWorld),
      (id) => handles.assetsRef.current.get(id),
    )
  }
  return null
}
