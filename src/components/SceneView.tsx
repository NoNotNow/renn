import { useRef, useEffect, forwardRef, useImperativeHandle, useState, useMemo, useCallback } from 'react'
import type { MutableRefObject, Ref, RefObject } from 'react'
import * as THREE from 'three'
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import { buildLoadedEntity } from '@/loader/loadWorld'
import type {
  RennWorld,
  Vec3,
  Rotation,
  CameraConfig,
  Entity,
  EditorFreePose,
  AvatarFocusSnapshot,
} from '@/types/world'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import {
  DEFAULT_GRAVITY,
  DEFAULT_ROTATION,
  resolveFogSettings,
} from '@/types/world'
import { resolveMobileRenderSettings } from '@/runtime/mobilePerformance'
import { setMobileTextureQuality } from '@/runtime/mobileTextureQuality'
import { setPerformanceLocalLights } from '@/runtime/performanceLocalLights'
import { setMobileVisualGeometry } from '@/runtime/mobileVisualGeometry'
import { useMobilePerformance } from '@/hooks/useMobilePerformance'
import { useMobileControlScale } from '@/hooks/useMobileControlScale'
import { theme } from '@/config/theme'
import { applySceneFog } from '@/utils/sceneFog'
import { eulerToQuaternion } from '@/utils/rotationUtils'
import type { LoadedEntity } from '@/loader/loadWorld'
import { CameraController } from '@/camera/cameraController'
import type { HudPatch } from '@/scripts/gameApi'
import { ScriptRunner } from '@/scripts/scriptRunner'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { disposeMeshHierarchy } from '@/runtime/renderItemRegistryMeshSync'
import { buildIfCurrent, SceneEntityBuildOwnership } from '@/runtime/sceneEntityBuildOwnership'
import { tryEnqueueDebugForce, type ActiveDebugForce } from '@/runtime/debugForces'
import { setNdcFromPointerEvent } from '@/utils/pointerNdc'
import {
  perspectiveCameraToSceneCameraPose,
  type SceneCameraPose,
} from '@/utils/sceneCameraPose'
import type { SceneFrameTiming } from '@/runtime/frameTiming'
import type { RendererDiagnostics, SceneRenderer } from '@/runtime/sceneRenderer'
import { useKeyboardInput } from '@/hooks/useKeyboardInput'
import { useSkyDome } from '@/hooks/useSkyDome'
import { useWorldAudio, type SoundPlaybackCommand } from '@/hooks/useWorldAudio'
import { useSceneFullscreen } from '@/hooks/useSceneFullscreen'
import { SceneFullscreenButton } from '@/components/SceneFullscreenButton'
import { WorldLoadErrorOverlay } from '@/components/WorldLoadErrorOverlay'
import {
  DEFAULT_TEXTURE_BRUSH_RGB,
  TEXTURE_PAINT_RADIUS_PX,
  type BuilderGizmoMode,
  type BuilderPoseCommitEntry,
  type TexturePaintStrokePayload,
} from '@/editor/transformGizmoController'
import { getSceneUserData } from '@/types/sceneUserData'
import {
  useRawKeyboardInput,
  useRawWheelInput,
  isKeyboardEventInEditableContext,
} from '@/input/rawInput'
import { useRawMouseDrag } from '@/input/rawMouseDrag'
import { useCharacterPointerInput } from '@/input/characterPointerInput'
import { useTouchCameraGestures } from '@/input/touchCameraGestures'
import type { TransformerConfig, TransformerDef, TransformerPipe } from '@/types/transformer'
import {
  BUILDER_SCENE_CANVAS_HOST_ATTR,
  SUPPRESS_ESCAPE_SCENE_FOCUS_ATTR,
} from '@/config/constants'
import { getSceneDependencyKey } from '@/utils/sceneDependencyKey'
import { diffEntityWorld, worldPipeRegistryChanged } from '@/utils/incrementalSceneSync'
import { syncEntityDocumentToScene } from '@/utils/syncEntityDocumentToScene'
import { countVisualModelTriangles } from '@/utils/geometryExtractor'
import { findEntityRootForPicking } from '@/utils/entityPicking'
import { ScriptSnackbar } from '@/components/ScriptSnackbar'
import { setVariableOverlayFn } from '@/runtime/variableOverlayBridge'
import { VariableOverlayController } from '@/runtime/variableOverlayController'
import { setCoordinateOverlayFn } from '@/runtime/coordinateOverlayBridge'
import { CoordinateOverlayController } from '@/runtime/coordinateOverlayController'
import { GameHud } from '@/components/GameHud'
import { MobileKeyboardControls } from '@/components/MobileKeyboardControls'
import { emptyKeyboardState } from '@/input/keyboardState'
import { DEFAULT_HUD_VISIBILITY, type HudVisibility } from '@/runtime/hudVisibility'
import { GameWorldMap } from '@/components/GameWorldMap'
import { SceneToolsToolbar } from '@/components/SceneToolsToolbar'
import type { MapPose } from '@/utils/worldMap'
import { FrameStatsOverlay } from '@/components/FrameStatsOverlay'
import { WarningSnackbar } from '@/components/WarningSnackbar'
import IndeterminateLoadingBar from '@/components/IndeterminateLoadingBar'
import { AvatarSession } from '@/runtime/avatarSession'
import { requestCharacterWakeUpForInput } from '@/runtime/avatarKeyboardIntent'
import { getAvatarRosterEntityIds } from '@/utils/avatarUtils'
import {
  buildSceneRuntimeRestartKey,
  createDefaultSceneRuntimeRuntimeDeps,
  createSceneRuntimeSession,
  type SceneRuntimeHandleBag,
  type SceneRuntimeHostCallbacks,
} from '@/runtime/sceneRuntimeSession'
import { useLogicVerificationBrowserAttach } from '@/hooks/useLogicVerificationBrowserAttach'
import { registerAgentBuilderLiveSceneSync } from '@/agent/agentBuilderLiveSceneSync'
import { readoptLogicVerificationAttachHost } from '@/agent/logicVerificationBrowserAttachHandler'
import type { GameTesterSnapshot, GameTesterRestoreResult } from '@/gameTester/snapshot'
import { captureGameTesterDocument } from '@/gameTester/captureDocument'
import { captureBrowserSnapshot, restoreBrowserCamera, restoreBrowserSnapshot } from '@/gameTester/runtime/browserState'
import { GameTesterFrameCaptureQueue, GameTesterFrameMetrics, type GameTesterMoment } from '@/gameTester/runtime/captureFrame'
import { GameTesterSceneReadiness } from '@/gameTester/runtime/sceneReadiness'
export interface SceneViewProps {
  gameTesterSourceWorld?: RennWorld
  gameTesterWorldId?: string | null
  gameTesterRestore?: GameTesterSnapshot | null
  onGameTesterRestored?: (result: GameTesterRestoreResult) => void
  gameTesterPaused?: boolean
  /** Tester Zeitlupe: simulated seconds per real second. Omit (or 1) for unchanged gameplay. */
  gameTesterSpeed?: number
  world: RennWorld
  cameraConfig?: CameraConfig
  assets?: Map<string, Blob>
  runPhysics?: boolean
  runScripts?: boolean
  className?: string
  selectedEntityIds?: string[]
  onSelectEntity?: (
    entityId: string | null,
    options?: { additive?: boolean; range?: boolean; orderedVisibleEntityIds?: readonly string[] },
  ) => void
  /** Builder: called after a gizmo drag ends with the committed poses (one or many). */
  onEntityPoseCommit?: (commits: BuilderPoseCommitEntry[]) => void
  gizmoMode?: BuilderGizmoMode
  version?: number
  /** Ref set by parent before world update; applied to registry after reload and then cleared. */
  initialPosesRef?: MutableRefObject<
    Map<string, { position: Vec3; rotation: Rotation; scale?: Vec3 }> | null
  >
  /** Called after initial poses are applied so parent can sync world state. */
  onPosesRestored?: (poses: Map<string, { position: Vec3; rotation: Rotation; scale?: Vec3 }>) => void
  /**
   * Builder: WASD free-fly, no transformer run, physics step paused, scripts paused.
   * Does not change persisted world or camera config.
   */
  editNavigationMode?: boolean
  /** Builder: session ref for last free-fly pose; merged on save via ProjectContext.getWorldToSave. */
  editorFreePoseRef?: MutableRefObject<EditorFreePose | null>
  /** Optional command from editor UI to manually control world background sound. */
  soundPlaybackCommand?: SoundPlaybackCommand | null
  /**
   * Builder: when `mode` is set, the next click on the canvas picks an entity (raycast)
   * and calls `onEntityPicked` (Performance booster).
   */
  performancePick?: {
    mode: 'mesh' | 'texture' | null
    onEntityPicked: (entityId: string) => void
  } | null
  /** When true, show score/damage HUD; scripts update via `ctx.setScore` / `ctx.setDamage`. */
  showGameHud?: boolean
  hudVisibility?: HudVisibility
  /** Map visibility can be controlled independently of the game HUD. */
  showMinimap?: boolean
  onToggleMinimap?: () => void
  /**
   * Builder: persist `showFrameStats: false` when the user closes the overlay.
   * Omit on Play so close only hides for the session (world is not mutated).
   */
  onFrameStatsClose?: () => void
  /** Optional: e.g. Builder `setCameraTarget` when the play avatar changes (+/− or script). */
  onCurrentAvatarChange?: (entityId: string | null) => void
  /** Builder: persist painted texture after pointer-up (single-entity brush stroke). */
  onTexturePaintStrokeEnd?: (payload: TexturePaintStrokePayload) => string | void | Promise<string | void>
  /** Builder: snapshot before a brush stroke (undo). */
  pushUndoBeforePaintStroke?: () => void
  /** Builder: brush stroke RGB (0–1). */
  textureBrushRgb?: Vec3
  /** Builder: brush stroke alpha (0–1). */
  textureBrushAlpha?: number
  /** Builder: brush radius in texture pixels (clamped 1–800 in gizmo controller). */
  textureBrushRadiusPx?: number
  /** Builder: paint this asset (e.g. active compositor layer) instead of `entity.material.map`. */
  getPaintTargetAssetId?: (entityId: string) => string | null
  /** Builder: create a default composite texture when the first 3D brush stroke has no map yet. */
  prepareWorldPaintStroke?: (entityId: string) => Promise<{ mapAssetId: string; blob: Blob } | null>
  /** Called when this scene root enters or exits native fullscreen (e.g. Builder restores side drawers). */
  onFullscreenChange?: (active: boolean) => void
  /**
   * When set (e.g. Builder), `requestFullscreen` targets this node instead of the SceneView wrapper.
   * Must be stable for the lifetime of the SceneView instance.
   */
  fullscreenTargetRef?: RefObject<HTMLElement | null>
  /**
   * When set, pointer-reveal for the fullscreen button is driven by the parent (e.g. document-wide
   * listeners). SceneView does not attach pointer handlers on the scene root for chrome visibility.
   */
  fullscreenChromeControl?: { visible: boolean; bumpActivity: () => void }
  /**
   * When this returns false, plain Escape does not exit fullscreen (e.g. Workspace is open).
   */
  shouldExitFullscreenOnEscape?: () => boolean
  /**
   * Play route: disable picking/gizmo, shape wireframe overlays and variable/coordinate overlays.
   */
  playMode?: boolean
}

export type EntityPhysicsPatch = Partial<Pick<Entity, 'mass' | 'restitution' | 'friction' | 'linearDamping' | 'angularDamping' | 'bodyType' | 'colliderEnabled' | 'vehicleSuspension' | 'vehicleSuspensionSettings' | 'characterController' | 'kinematicVehicleController' | 'collisionGroups' | 'colliderSensor'>>

/** Upper bound of queued tester steps, so holding the key cannot bank seconds of catch-up ticks. */
const MAX_GAME_TESTER_STEP_REQUESTS = 30

export type { SceneCameraPose } from '@/utils/sceneCameraPose'

export interface SceneViewHandle {
  captureGameTesterSnapshot: (worldId?: string) => GameTesterSnapshot | null
  captureGameTesterMoment: (worldId?: string) => Promise<GameTesterMoment>
  restoreGameTesterCamera: (snapshot: NonNullable<GameTesterSnapshot['camera']>) => boolean
  restoreGameTesterSnapshot: (snapshot: GameTesterSnapshot) => GameTesterRestoreResult
  /**
   * Tester Schritt: queue exactly one fixed simulation tick (physics + script update) for the next
   * frame. Returns false while the tester is not paused, where a step has no meaning.
   */
  stepGameTesterTick: () => boolean
  setViewPreset: (preset: 'top' | 'front' | 'right') => void
  updateEntityPose: (id: string, pose: { position?: Vec3; rotation?: Rotation; scale?: Vec3 }) => void
  updateEntityPhysics: (id: string, patch: EntityPhysicsPatch) => void
  /** Hot-swaps geometry and rebuilds collider. Returns false for trimesh (caller must rebuild). */
  updateEntityShape: (id: string, entity: Entity) => boolean
  /** Replaces the mesh material asynchronously (fire-and-forget; texture loading may defer). */
  updateEntityMaterial: (id: string, entity: Entity) => Promise<void>
  /** Applies model position/rotation/scale / double-sided GLTF shading; rebuilds trimesh collider only when position, rotation or scale change. */
  updateEntityModelTransform: (
    id: string,
    patch: { modelPosition?: Vec3; modelRotation?: Rotation; modelScale?: Vec3; doubleSided?: boolean }
  ) => void
  /** Sync world entity snapshot to registry and GLTF sides only (no texture load). */
  refreshEntityAppearance: (id: string, entity: Entity) => void
  /** Sync entity.transformers to runtime chain (e.g. enabled flags) without scene reload. */
  syncEntityTransformers: (id: string, configs: TransformerConfig[] | undefined) => void
  /** Update world transformer + pipe registries used for merged runtime param resolution. */
  setWorldPipeRegistry: (
    transformers: Record<string, TransformerDef>,
    transformerPipes: Record<string, TransformerPipe>,
  ) => void
  getAllPoses: () => Map<string, { position: Vec3; rotation: Rotation; scale: Vec3 }> | null
  resetCamera: () => void
  applyDebugForce: (entityId: string, force: Vec3, duration: number) => void
  /** Builder: root entity mesh (for trimesh, includes wrapper with `userData.trimeshScene`). */
  getMeshForEntity: (entityId: string) => THREE.Mesh | null
  getEntityTriangleCount: (entityId: string) => number | null
  /** Live follow/orbit camera state for persisting avatar defaults (Builder). */
  getAvatarFocusSnapshot: () => AvatarFocusSnapshot | null
  /** Advance active play avatar when roster has 2+ members (Builder Digit1 / Numpad1). */
  cycleActiveAvatar: () => boolean
  /** Builder: world-space camera position, forward, vertical FOV (rad), aspect — null if camera not ready. */
  getCameraPose: () => SceneCameraPose | null
  /** Incrementally sync scene/registry/physics after document edits (add/remove/update entities). */
  syncWorldEntities: (prev: RennWorld, next: RennWorld) => Promise<void>
  /** Toggle native fullscreen for this scene host (Builder column or scene root). */
  toggleFullscreen: () => void
}

/**
 * TransformControls helper root of the mounted gizmo (`isTransformControlsRoot`), or null.
 *
 * Picking needs it because the handles render with depth test off: they are visible on top of
 * everything, so a ray that hits a handle means the user clicked the handle, even when a mesh is
 * geometrically in front of it.
 */
function findTransformControlRoot(scene: THREE.Scene | null): THREE.Object3D | null {
  if (!scene) return null
  for (const child of scene.children) {
    if ((child as { isTransformControlsRoot?: boolean }).isTransformControlsRoot === true) return child
  }
  return null
}

/** True for a root the registry draws as an `InstancedMesh` (one draw call for many entities). */
function isInstanceBatchRoot(obj: THREE.Object3D): boolean {
  return (obj.userData as { instancingBatch?: boolean } | undefined)?.instancingBatch === true
}

function SceneViewInner({
  world,
  cameraConfig,
  assets: _assets = new Map(),
  runPhysics = true,
  runScripts = true,
  className = '',
  selectedEntityIds = [],
  onSelectEntity,
  onEntityPoseCommit,
  gizmoMode = 'translate',
  version = 0,
  initialPosesRef,
  onPosesRestored,
  editNavigationMode = false,
  editorFreePoseRef,
  soundPlaybackCommand = null,
  performancePick = null,
  showGameHud = false,
  hudVisibility = DEFAULT_HUD_VISIBILITY,
  showMinimap,
  onToggleMinimap,
  onFrameStatsClose,
  onCurrentAvatarChange,
  onTexturePaintStrokeEnd,
  pushUndoBeforePaintStroke,
  textureBrushRgb = DEFAULT_TEXTURE_BRUSH_RGB,
  textureBrushAlpha = 1,
  textureBrushRadiusPx = TEXTURE_PAINT_RADIUS_PX,
  getPaintTargetAssetId,
  prepareWorldPaintStroke,
  onFullscreenChange,
  fullscreenTargetRef,
  fullscreenChromeControl,
  shouldExitFullscreenOnEscape,
  playMode = false,
  gameTesterSourceWorld,
  gameTesterWorldId,
  gameTesterRestore,
  onGameTesterRestored,
  gameTesterPaused = false,
  gameTesterSpeed = 1,
}: SceneViewProps, ref: Ref<SceneViewHandle>) {
  const sceneKey = useMemo(() => getSceneDependencyKey(world), [world])
  const sceneRootRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const [scene, setScene] = useState<THREE.Scene | null>(null)
  const runtimeSceneRef = useRef<THREE.Scene | null>(null)
  const entityBuildOwnership = useMemo(() => new SceneEntityBuildOwnership<RenderItemRegistry>(), [])
  const sceneEditWorldRef = useRef<RennWorld | null>(null)
  const [camera, setCamera] = useState<THREE.PerspectiveCamera | null>(null)
  const [renderer, setRenderer] = useState<SceneRenderer | null>(null)
  /** Which backend was built and why; `null` until the runtime reports it. */
  const [rendererDiagnostics, setRendererDiagnostics] = useState<RendererDiagnostics | null>(null)
  const cameraCtrlRef = useRef<CameraController | null>(null)
  const avatarSessionRef = useRef<AvatarSession | null>(null)
  const scriptRunnerRef = useRef<ScriptRunner | null>(null)
  const physicsRef = useRef<PhysicsWorld | null>(null)
  const registryRef = useRef<RenderItemRegistry | null>(null)
  const readMapEntityPosition = useCallback((id: string) => registryRef.current?.getPosition(id) ?? null, [])
  const readMapPose = useCallback((): MapPose | null => {
    // Builder navigation follows the editor camera even when the world has an avatar.
    if (!playMode && camera) {
      const p = camera.getWorldPosition(new THREE.Vector3())
      const f = camera.getWorldDirection(new THREE.Vector3())
      return { position: [p.x, p.y, p.z], forward: [f.x, f.y, f.z], source: 'camera' }
    }
    const target = avatarSessionRef.current?.getCurrentAvatarId() ??
      cameraCtrlRef.current?.getConfig().target?.trim()
    const registry = registryRef.current
    if (target && registry) {
      const position = registry.getPosition(target)
      const forward = registry.getForwardVector(target)
      if (position && forward) return { position, forward, source: 'player' }
    }
    if (!camera) return null
    const p = camera.getWorldPosition(new THREE.Vector3())
    const f = camera.getWorldDirection(new THREE.Vector3())
    return { position: [p.x, p.y, p.z], forward: [f.x, f.y, f.z], source: 'camera' }
  }, [camera, playMode])
  const entitiesRef = useRef<LoadedEntity[]>([])
  const assetResolverRef = useRef<DisposableAssetResolver | null>(null)
  const timeRef = useRef(0)
  const gameTesterTickRef = useRef(0)
  const gameTesterNextTransformerFrameRef = useRef(1)
  const gameTesterPausedRef = useRef(gameTesterPaused)
  gameTesterPausedRef.current = gameTesterPaused
  const gameTesterRestoringRef = useRef(false)
  /** Tester Schritt: queued single-tick requests; the frame loop consumes one per rAF frame. */
  const gameTesterStepRequestRef = useRef(0)
  // A queued step belongs to the paused simulation only — resuming drops it instead of firing later.
  if (!gameTesterPaused) gameTesterStepRequestRef.current = 0
  /** Tester Zeitlupe: 1 keeps the frame loop exactly as it is without the tester. */
  const gameTesterSpeedRef = useRef(gameTesterSpeed)
  gameTesterSpeedRef.current = gameTesterSpeed
  const gameTesterCaptureQueue = useMemo(() => new GameTesterFrameCaptureQueue(), [])
  const gameTesterSceneReadiness = useMemo(() => new GameTesterSceneReadiness(), [])
  const gameTesterRestartKeyRef = useRef<string | null>(null)
  const gameTesterFrameMetrics = useMemo(() => playMode ? new GameTesterFrameMetrics() : undefined, [playMode])
  const frameRef = useRef<number>(0)
  const frameTimingRef = useRef<SceneFrameTiming | null>(null)
  const effectIdRef = useRef(0)
  const savedCameraStateRef = useRef<{
    position: THREE.Vector3
    quaternion: THREE.Quaternion
    up: THREE.Vector3
  } | null>(null)
  const resizeHandlerRef = useRef<(() => void) | null>(null)

  const freeFlyKeysRef = useKeyboardInput()
  const mobileKeysRef = useRef(emptyKeyboardState())
  const rawKeyboardRef = useRawKeyboardInput()
  const rawWheelRef = useRawWheelInput(containerRef)
  const rawMouseDragRef = useRawMouseDrag(containerRef)
  const orbitWheelRef = useRef({ deltaX: 0, deltaY: 0, zoomLog: 0 })
  const lastEditorPoseWriteTimeRef = useRef(0)

  const activeDebugForcesRef = useRef<ActiveDebugForce[]>([])

  const [playFrameStatsDismissed, setPlayFrameStatsDismissed] = useState(false)
  const performance = useMobilePerformance(playMode || showGameHud)
  const performanceModeEnabled = performance.preference
  const [localMinimap, setLocalMinimap] = useState<boolean | null>(null)
  const minimapVisible = showMinimap ?? localMinimap ?? (showGameHud && hudVisibility.minimap)
  const toggleMinimap = onToggleMinimap ?? (() => setLocalMinimap(!minimapVisible))
  // One persisted factor drives the toolbar stepper and every dimension of the on-screen pads.
  const mobileControlScale = useMobileControlScale()
  const mobilePerformanceRef = useRef(performanceModeEnabled)
  mobilePerformanceRef.current = performanceModeEnabled
  const { shadowsEnabled, pixelRatio } = resolveMobileRenderSettings(world.world, performanceModeEnabled)
  const prevShowFrameStatsRef = useRef(world.world.showFrameStats === true)

  useEffect(() => {
    const cur = world.world.showFrameStats === true
    if (!prevShowFrameStatsRef.current && cur) {
      setPlayFrameStatsDismissed(false)
    }
    prevShowFrameStatsRef.current = cur
  }, [world.world.showFrameStats])

  useEffect(() => {
    const onKeyDownCapture = (e: KeyboardEvent): void => {
      if (e.code === 'KeyV' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey &&
        playModeRef.current && !isKeyboardEventInEditableContext(e) &&
        cameraCtrlRef.current?.toggleSafeFollowOverview()) {
        e.preventDefault()
        return
      }
      if (e.key !== 'Escape') return
      if (!isKeyboardEventInEditableContext(e)) return
      const path = typeof e.composedPath === 'function' ? e.composedPath() : []
      for (const n of path) {
        if (n instanceof Element && n.hasAttribute(SUPPRESS_ESCAPE_SCENE_FOCUS_ATTR)) return
      }
      const host = containerRef.current
      if (!host) return
      const ae = document.activeElement
      if (ae instanceof HTMLElement) ae.blur()
      host.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', onKeyDownCapture, true)
    return () => window.removeEventListener('keydown', onKeyDownCapture, true)
  }, [])

  const [playFrameStatsRequested, setPlayFrameStatsRequested] = useState(false)
  const showFrameStatsOverlay = playMode
    ? playFrameStatsRequested || (world.world.showFrameStats === true && !playFrameStatsDismissed)
    : world.world.showFrameStats === true &&
      (onFrameStatsClose !== undefined ? true : !playFrameStatsDismissed)

  const handleFrameStatsClose = useCallback(() => {
    if (onFrameStatsClose) {
      onFrameStatsClose()
    } else {
      setPlayFrameStatsRequested(false)
      setPlayFrameStatsDismissed(true)
    }
  }, [onFrameStatsClose])

  const recordFrameStatsOverlayRef = useRef(false)
  recordFrameStatsOverlayRef.current = showFrameStatsOverlay

  const playModeRef = useRef(playMode)
  playModeRef.current = playMode

  const worldRef = useRef(world)
  worldRef.current = world
  const assetsRef = useRef(_assets)
  assetsRef.current = _assets
  const gameTesterSourceWorldRef = useRef(gameTesterSourceWorld)
  gameTesterSourceWorldRef.current = gameTesterSourceWorld
  const gameTesterWorldIdRef = useRef(gameTesterWorldId)
  gameTesterWorldIdRef.current = gameTesterWorldId
  const [registryEpoch, setRegistryEpoch] = useState(0)
  const [schemaLoadWarnings, setSchemaLoadWarnings] = useState<string[]>([])
  const dismissSchemaLoadWarnings = useCallback(() => setSchemaLoadWarnings([]), [])
  const [worldLoadError, setWorldLoadError] = useState<string | null>(null)
  const dismissWorldLoadError = useCallback(() => setWorldLoadError(null), [])
  /** Covers async loadWorld + sync GPU texture warm-up until the first animation frame is scheduled. */
  const [sceneBootstrapPending, setSceneBootstrapPending] = useState(true)
  const [scriptSnackbarMessage, setScriptSnackbarMessage] = useState<string | null>(null)
  const [hudScore, setHudScore] = useState(0)
  const [hudDamage, setHudDamage] = useState(0)
  const [hudDrive, setHudDrive] = useState({ speedMs: 0, wheelAngle: 0 })
  // Synchronous copies of HUD values supplied by the script bridge; React can
  // commit the matching DOM after this frame's canvas has already rendered.
  const gameTesterHudRef = useRef({ score: 0, damage: 0 })
  const hudVisibilityRef = useRef(hudVisibility)
  hudVisibilityRef.current = hudVisibility
  const lastHudDriveRef = useRef<{ speedMs: number; wheelAngle: number } | null>(null)
  /** HUD rear-view mirror camera; lazily created by the frame loop on the first HUD frame. */
  const rearViewCameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const gizmoDraggingRef = useRef(false)
  // Touch gestures feed the same wheel state as trackpad scroll and pinch.
  useTouchCameraGestures(containerRef, {
    wheelRef: rawWheelRef,
    isBlocked: () => gizmoDraggingRef.current,
  })
  const disposePickGizmoRef = useRef<(() => void) | null>(null)
  const syncGizmoAttachRef = useRef<(() => void) | null>(null)
  const selectedEntityIdsRef = useRef<string[]>([])
  const gizmoModeRef = useRef<BuilderGizmoMode>('translate')
  const onSelectEntityRef = useRef(onSelectEntity)
  const onEntityPoseCommitRef = useRef(onEntityPoseCommit)
  const [currentAvatarId, setCurrentAvatarId] = useState<string | null>(null)
  const onCurrentAvatarChangeRef = useRef(onCurrentAvatarChange)
  const onTexturePaintStrokeEndRef = useRef(onTexturePaintStrokeEnd)
  onTexturePaintStrokeEndRef.current = onTexturePaintStrokeEnd
  const pushUndoBeforePaintStrokeRef = useRef(pushUndoBeforePaintStroke)
  pushUndoBeforePaintStrokeRef.current = pushUndoBeforePaintStroke
  const textureBrushRgbRef = useRef<Vec3>(textureBrushRgb)
  textureBrushRgbRef.current = textureBrushRgb
  const textureBrushAlphaRef = useRef(textureBrushAlpha)
  textureBrushAlphaRef.current = textureBrushAlpha
  const textureBrushRadiusPxRef = useRef(textureBrushRadiusPx)
  textureBrushRadiusPxRef.current = textureBrushRadiusPx
  const getPaintTargetAssetIdRef = useRef(getPaintTargetAssetId)
  getPaintTargetAssetIdRef.current = getPaintTargetAssetId
  const prepareWorldPaintStrokeRef = useRef(prepareWorldPaintStroke)
  prepareWorldPaintStrokeRef.current = prepareWorldPaintStroke
  const editNavigationModeRef = useRef(editNavigationMode)
  editNavigationModeRef.current = editNavigationMode
  const runPhysicsRef = useRef(runPhysics)
  runPhysicsRef.current = runPhysics
  const characterIds = useMemo(() => new Set(world.entities
    .filter((e) => e.bodyType === 'kinematic' && e.characterController && e.avatar && e.avatar.enabled !== false)
    .map((e) => e.id)), [world.entities])
  const characterIdsRef = useRef(characterIds)
  characterIdsRef.current = characterIds
  const getPointerCharacter = useCallback((): string | null => {
    if (editNavigationModeRef.current || !runPhysicsRef.current || !runScriptsRef.current) return null
    const id = avatarSessionRef.current?.getCurrentAvatarId()
    const camera = cameraCtrlRef.current?.getConfig()
    if (!id || !characterIdsRef.current.has(id) || camera?.control !== 'follow' || camera.target !== id) return null
    if (camera.mode !== 'follow' && camera.mode !== 'thirdPerson' && camera.mode !== 'firstPerson') return null
    return id
  }, [])
  useCharacterPointerInput(renderer?.domElement ?? null, rawMouseDragRef, getPointerCharacter)
  const runScriptsRef = useRef(runScripts)
  runScriptsRef.current = runScripts
  const showGameHudRef = useRef(showGameHud)
  showGameHudRef.current = showGameHud
  const showRearViewMirrorRef = useRef(hudVisibility.rearViewMirror)
  showRearViewMirrorRef.current = hudVisibility.rearViewMirror
  /** Stable bridge into latest HUD setters — avoids scene reload when toggling HUD visibility. */
  const hudPatchBridgeRef = useRef<(patch: HudPatch) => void>(() => {})
  hudPatchBridgeRef.current = (patch: HudPatch) => {
    if (patch.score !== undefined) {
      gameTesterHudRef.current.score = patch.score
      setHudScore(patch.score)
    }
    if (patch.damage !== undefined) {
      gameTesterHudRef.current.damage = patch.damage
      setHudDamage(patch.damage)
    }
  }
  const css2dRendererRef = useRef<CSS2DRenderer | null>(null)
  const variableOverlayControllerRef = useRef<VariableOverlayController | null>(null)
  const coordinateOverlayControllerRef = useRef<CoordinateOverlayController | null>(null)
  /** Last visualize-mode display entity id; used to clear coordinate lines on selection change only. */
  const coordinateOverlayDisplayVidRef = useRef<string | null>(null)

  const fullscreen = useSceneFullscreen({
    sceneRootRef,
    fullscreenTargetRef,
    onFullscreenChange,
    externalChromeControl: fullscreenChromeControl,
    shouldExitFullscreenOnEscape,
  })

  const { skyDomeRef } = useSkyDome({
    scene,
    skyboxAssetId: world.world.skybox,
    assets: _assets,
  })

  useWorldAudio({
    sound: world.world.sound,
    assets: _assets,
    playbackCommand: soundPlaybackCommand,
  })

  useEffect(() => {
    onCurrentAvatarChangeRef.current = (id) => {
      setCurrentAvatarId(id)
      onCurrentAvatarChange?.(id)
    }
  }, [onCurrentAvatarChange])

  selectedEntityIdsRef.current = selectedEntityIds
  gizmoModeRef.current = gizmoMode
  onSelectEntityRef.current = onSelectEntity
  onEntityPoseCommitRef.current = onEntityPoseCommit

  const selectionSyncKey = selectedEntityIds.join('\0')

  useEffect(() => {
    syncGizmoAttachRef.current?.()
  }, [selectionSyncKey, gizmoMode, sceneKey, registryEpoch])

  // Re-wire after full scene reload: main effect cleanup calls `setVariableOverlayFn(null)` when
  // `sceneKey` / `version` change (e.g. adding a transformer). Without re-running, Visualize would
  // stay active in the UI but the bridge would stay disconnected until gizmo mode toggled.
  useEffect(() => {
    if (playMode || gizmoMode !== 'visualize') {
      setVariableOverlayFn(null)
      return
    }
    setVariableOverlayFn(() => {})
    return () => {
      setVariableOverlayFn(null)
    }
  }, [playMode, gizmoMode, sceneKey, version])

  const debugTargetLineEntityId = world.world.debugTargetLineEntityId
  const coordinateOverlayFromWorld =
    typeof debugTargetLineEntityId === 'string' && debugTargetLineEntityId.length > 0
  useEffect(() => {
    // Play worlds that set `world.debugTargetLineEntityId` keep their visualizeLine entries
    // (maze training showcase); worlds without the flag behave as before (no overlay in play,
    // where gizmoMode stays at its 'translate' default).
    if (gizmoMode !== 'visualize' && !coordinateOverlayFromWorld) {
      setCoordinateOverlayFn(null)
      return
    }
    setCoordinateOverlayFn(() => {})
    return () => {
      setCoordinateOverlayFn(null)
    }
  }, [gizmoMode, sceneKey, version, coordinateOverlayFromWorld])

  useEffect(() => {
    const entities =
      playMode ? world.entities.map((e) => ({ ...e, showShapeWireframe: undefined })) : world.entities
    registryRef.current?.syncAllShapeWireframeOverlays(entities)
  }, [world, registryEpoch, playMode])

  const perfPickMode = performancePick?.mode
  const perfPickCb = performancePick?.onEntityPicked

  useEffect(() => {
    if (playMode || !perfPickMode || !scene || !camera || !renderer || !perfPickCb) return
    const dom = renderer.domElement
    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const onDown = (e: PointerEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setNdcFromPointerEvent(ndc, e, dom)
      raycaster.setFromCamera(ndc, camera)
      // Batch meshes are roots too: a batched entity is drawn by an `InstancedMesh`, so the hit is an
      // instance id that only the registry can resolve back to an entity.
      const roots = scene.children.filter(
        (o) =>
          (o.userData?.entityId != null && o.userData.entity?.visible !== false) ||
          isInstanceBatchRoot(o),
      )
      const hits = raycaster.intersectObjects(roots, true)
      const registry = registryRef.current
      for (const hit of hits) {
        if (hit.instanceId !== undefined) {
          const instancedId = registry?.resolveInstancePick(hit.object, hit.instanceId) ?? null
          // A culled or already-released instance resolves to null: keep looking at the next hit
          // instead of dropping the click.
          if (instancedId !== null) {
            perfPickCb(instancedId)
            return
          }
          continue
        }
        const root = findEntityRootForPicking(hit.object)
        const id = root?.userData?.entityId
        if (typeof id === 'string') {
          perfPickCb(id)
          return
        }
      }
    }
    dom.addEventListener('pointerdown', onDown, { capture: true })
    return () => dom.removeEventListener('pointerdown', onDown, { capture: true })
  }, [playMode, scene, camera, renderer, perfPickMode, perfPickCb])

  /**
   * Entities that must draw their own mesh while they are selected or followed by the camera.
   *
   * A batch slot cannot host a gizmo, a per-entity material or a paint stroke, and the gizmo attaches
   * to `mesh`, so the selection has to leave the batch *before* the gizmo syncs. The registry promotes
   * immediately and keeps the ids out of the next batch sync; deselecting re-batches them.
   */
  useEffect(() => {
    const registry = registryRef.current
    if (!registry) return
    const ids: string[] = [...selectedEntityIdsRef.current]
    const target = (cameraConfig?.target ?? cameraCtrlRef.current?.getConfig().target ?? '').trim()
    if (target.length > 0 && !ids.includes(target)) ids.push(target)
    registry.setInstancingExclusions(ids)
  }, [selectionSyncKey, cameraConfig?.target, registryEpoch])

  /**
   * Pick bridge for batched entities.
   *
   * A batch mesh is a scene root **without** `entityId` (one `InstancedMesh` draws many entities), so
   * the builder's picker - which collects roots by `userData.entityId` - cannot see a batched entity
   * at all: a click on one is a miss, which deselects. This resolves the instance under the pointer
   * and hands the entity id to the same selection callback the picker calls.
   *
   * Capture on the canvas host, because an ancestor's capture listener runs before the
   * TransformControls / picker listeners on the canvas itself. When a batch instance is under the
   * pointer the event is consumed, so the picker's "nothing hit -> deselect" never runs. A hit on a
   * gizmo handle wins over any mesh behind it (handles draw on top), and a click that resolves to no
   * live instance falls through to the normal picker untouched.
   */
  useEffect(() => {
    if (playMode || perfPickMode || !scene || !camera || !renderer) return
    const dom = renderer.domElement
    const host = containerRef.current ?? dom
    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const batchRoots: THREE.Object3D[] = []
    const onPointerDownCapture = (e: PointerEvent): void => {
      if (e.button === 1) return
      if (gizmoDraggingRef.current) return
      const registry = registryRef.current
      const select = onSelectEntityRef.current
      if (!registry || !select) return
      setNdcFromPointerEvent(ndc, e, dom)
      const helper = findTransformControlRoot(scene)
      if (helper) {
        raycaster.setFromCamera(ndc, camera)
        if (raycaster.intersectObject(helper, true).length > 0) return
      }
      batchRoots.length = 0
      for (const child of scene.children) {
        if (isInstanceBatchRoot(child)) batchRoots.push(child)
      }
      if (batchRoots.length === 0) return
      raycaster.setFromCamera(ndc, camera)
      for (const hit of raycaster.intersectObjects(batchRoots, false)) {
        // `null` means the instance was culled (zero-scale row), released between frames or is already
        // owned by another batch: keep walking the hits instead of dropping the click.
        const id = registry.resolveInstancePick(hit.object, hit.instanceId)
        if (id === null) continue
        e.stopPropagation()
        select(id, { additive: e.shiftKey || e.metaKey || e.ctrlKey })
        return
      }
    }
    const listener = onPointerDownCapture as EventListener
    host.addEventListener('pointerdown', listener, { capture: true })
    return () => host.removeEventListener('pointerdown', listener, { capture: true })
  }, [playMode, perfPickMode, scene, camera, renderer])

  const syncWorldEntities = useCallback(async (prev: RennWorld, next: RennWorld) => {
    const sceneObj = runtimeSceneRef.current
    const registry = registryRef.current
    if (!sceneObj || !registry) {
      gameTesterSceneReadiness.invalidate()
      return
    }
    sceneEditWorldRef.current = next

    if (worldPipeRegistryChanged(prev, next)) {
      registry.setWorldPipeRegistry(next.transformers ?? {}, next.transformerPipes ?? {})
    }

    const { removedIds, added, updated } = diffEntityWorld(prev, next)
    // Reserve every build before yielding. A later edit can supersede an
    // entity even while an earlier entity in this batch is still loading.
    const pendingUpdates = new Set(updated.filter(({ next: entity }) => entityBuildOwnership.has(entity.id, registry)).map(({ next: entity }) => entity.id))
    const builds = [
      ...added,
      ...updated.filter(({ next: entity }) => pendingUpdates.has(entity.id)).map(({ next: entity }) => entity),
    ].map(entity => ({ entity, request: entityBuildOwnership.begin(entity.id, registry) }))

    for (const id of removedIds) {
      entityBuildOwnership.invalidate(id)
      registry.removeEntity(id, sceneObj)
      scriptRunnerRef.current?.removeEntity(id)
      entitiesRef.current = entitiesRef.current.filter((entry) => entry.entity.id !== id)
    }

    const entitySceneOps = {
      updateEntityPose: (id: string, pose: { position?: Vec3; rotation?: Rotation; scale?: Vec3 }) => {
        if (pose.position) registry.setPosition(id, pose.position)
        if (pose.rotation) registry.setRotation(id, pose.rotation)
        if (pose.scale) registry.setScale(id, pose.scale)
      },
      updateEntityPhysics: (id: string, patch: EntityPhysicsPatch) => registry.updatePhysics(id, patch),
      updateEntityShape: (id: string, ent: Entity) => registry.updateShape(id, ent),
      updateEntityMaterial: async (id: string, ent: Entity) => {
        await gameTesterSceneReadiness.track(() => registry.updateMaterial(id, ent, assetResolverRef.current ?? undefined))
      },
      updateEntityModelTransform: (
        id: string,
        patch: { modelPosition?: Vec3; modelRotation?: Rotation; modelScale?: Vec3; doubleSided?: boolean },
      ) => registry.setModelTransform(id, patch),
      refreshEntityAppearance: (id: string, ent: Entity) => registry.patchEntityAppearance(id, ent),
      syncEntityTransformers: (id: string, configs: TransformerConfig[] | undefined) =>
        registry.syncEntityTransformers(id, configs),
    }

    for (const { prev: prevEntity, next: nextEntity } of updated) {
      // The mesh does not exist yet. Its replacement build uses the latest entity.
      if (pendingUpdates.has(nextEntity.id)) continue
      syncEntityDocumentToScene(entitySceneOps, next, prevEntity, nextEntity)
      const idx = entitiesRef.current.findIndex((e) => e.entity.id === nextEntity.id)
      if (idx >= 0) {
        entitiesRef.current[idx] = { entity: nextEntity, mesh: entitiesRef.current[idx]!.mesh }
      }
    }

    avatarSessionRef.current?.syncWorld(next)

    registry.syncAllShapeWireframeOverlays(next.entities)

    const structural = worldPipeRegistryChanged(prev, next) || removedIds.length > 0
    if (structural) {
      setRegistryEpoch((n) => n + 1)
    }
    if (structural || updated.length > 0) {
      readoptLogicVerificationAttachHost()
    }

    const getOwner = () => runtimeSceneRef.current === sceneObj ? registryRef.current : null
    let published = false
    try {
      for (const { entity, request } of builds) {
        await buildIfCurrent(entityBuildOwnership, request, getOwner,
          () => buildLoadedEntity(entity, assetResolverRef.current),
          loaded => {
            const currentWorld = sceneEditWorldRef.current ?? next
            sceneObj.add(loaded.mesh)
            registry.addLoadedEntity(entity, loaded.mesh, currentWorld.scripts)
            scriptRunnerRef.current?.addEntity(entity, currentWorld)
            scriptRunnerRef.current?.runOnSpawn(entity.id)
            entitiesRef.current.push(loaded)
            published = true
          },
          loaded => disposeMeshHierarchy(loaded.mesh),
        )
      }
    } finally {
      // A failed build also releases reservations for the unstarted tail.
      for (const { request } of builds) entityBuildOwnership.finish(request)
      if (published && getOwner() === registry) {
        registry.syncAllShapeWireframeOverlays((sceneEditWorldRef.current ?? next).entities)
        setRegistryEpoch(n => n + 1)
        readoptLogicVerificationAttachHost()
      }
    }
  }, [entityBuildOwnership, gameTesterSceneReadiness])

  const syncWorldEntitiesRef = useRef(syncWorldEntities)
  syncWorldEntitiesRef.current = (prev, next) => gameTesterSceneReadiness.track(() => syncWorldEntities(prev, next))

  const gameTesterViewport = useCallback(() => ({
    width: sceneRootRef.current?.clientWidth ?? 0,
    height: sceneRootRef.current?.clientHeight ?? 0,
    pixelRatio: window.devicePixelRatio || 1,
  }), [])

  useImperativeHandle(ref, () => ({
    captureGameTesterSnapshot: (worldId) => captureBrowserSnapshot(sceneRuntimeHandles, camera, worldId, gameTesterSourceWorld, gameTesterViewport()),
    captureGameTesterMoment: (worldId) => gameTesterCaptureQueue.request(renderedCamera => {
      if (!gameTesterRestartKeyRef.current || !gameTesterSceneReadiness.canCapture(gameTesterRestartKeyRef.current)) return null
      // Requests can wait for a rendered frame while the editor changes documents.
      // Read the current source, identity and assets together at the frame seam.
      const sourceWorld = gameTesterSourceWorldRef.current ?? worldRef.current
      const sourceWorldId = gameTesterWorldIdRef.current === undefined ? worldId : gameTesterWorldIdRef.current ?? undefined
      const snapshot = captureBrowserSnapshot(sceneRuntimeHandles, renderedCamera, sourceWorldId, sourceWorld, gameTesterViewport())
      if (!snapshot) return null
      const document = captureGameTesterDocument(sourceWorld, assetsRef.current)
      const hud = showGameHudRef.current ? {
        ...gameTesterHudRef.current,
        ...(lastHudDriveRef.current ?? { speedMs: 0, wheelAngle: 0 }),
        visibility: { ...hudVisibilityRef.current },
      } : undefined
      return { snapshot, document, hud, ...gameTesterFrameMetrics?.snapshot() }
    }),
    restoreGameTesterCamera: (snapshot) => restoreBrowserCamera(sceneRuntimeHandles, camera, snapshot),
    restoreGameTesterSnapshot: (snapshot) => restoreBrowserSnapshot(sceneRuntimeHandles, camera, snapshot, gameTesterSourceWorld),
    stepGameTesterTick: (): boolean => {
      // Paused only: the frame loop turns one request into exactly one fixed tick (`fixedDt`).
      // A running restore owns the simulation, so a step there would race the snapshot apply.
      if (!gameTesterPausedRef.current || gameTesterRestoringRef.current) return false
      gameTesterStepRequestRef.current = Math.min(gameTesterStepRequestRef.current + 1, MAX_GAME_TESTER_STEP_REQUESTS)
      return true
    },
    setViewPreset: (preset: 'top' | 'front' | 'right') => {
      cameraCtrlRef.current?.setViewPreset(preset)
    },
    updateEntityPose: (id: string, pose: { position?: Vec3; rotation?: Rotation; scale?: Vec3 }) => {
      if (pose.position) registryRef.current?.setPosition(id, pose.position)
      if (pose.rotation) registryRef.current?.setRotation(id, pose.rotation)
      if (pose.scale) registryRef.current?.setScale(id, pose.scale)
    },
    updateEntityPhysics: (id: string, patch: EntityPhysicsPatch) => {
      registryRef.current?.updatePhysics(id, patch)
    },
    updateEntityShape: (id: string, entity: Entity) => {
      return registryRef.current?.updateShape(id, entity) ?? false
    },
    updateEntityMaterial: async (id: string, entity: Entity) => {
      const registry = registryRef.current
      if (registry) await gameTesterSceneReadiness.track(() => registry.updateMaterial(id, entity, assetResolverRef.current ?? undefined))
    },
    updateEntityModelTransform: (
      id: string,
      patch: { modelPosition?: Vec3; modelRotation?: Rotation; modelScale?: Vec3; doubleSided?: boolean }
    ) => {
      registryRef.current?.setModelTransform(id, patch)
    },
    refreshEntityAppearance: (id: string, entity: Entity) => {
      registryRef.current?.patchEntityAppearance(id, entity)
    },
    syncEntityTransformers: (id: string, configs: TransformerConfig[] | undefined) => {
      registryRef.current?.syncEntityTransformers(id, configs)
    },
    setWorldPipeRegistry: (transformers, transformerPipes) => {
      registryRef.current?.setWorldPipeRegistry(transformers, transformerPipes)
    },
    getAllPoses: () => registryRef.current?.getAllPoses() ?? null,
    resetCamera: () => {
      if (!camera) return
      
      // Clear saved camera state so it doesn't restore old position
      savedCameraStateRef.current = null
      if (editorFreePoseRef) editorFreePoseRef.current = null
      
      // Get default position and rotation from world config
      const camCfg = world.world.camera
      const defaultPos = camCfg?.defaultPosition ?? [0, 5, 10]
      const defaultRot = camCfg?.defaultRotation ?? DEFAULT_ROTATION
      
      // Reset camera position and rotation
      camera.position.set(defaultPos[0], defaultPos[1], defaultPos[2])
      const quat = eulerToQuaternion(defaultRot)
      camera.quaternion.copy(quat)
      camera.up.set(0, 1, 0)
      cameraCtrlRef.current?.resetFreeFlySmoothing()
    },
    applyDebugForce: (entityId: string, force: Vec3, duration: number) => {
      tryEnqueueDebugForce({
        physics: physicsRef.current,
        queue: activeDebugForcesRef.current,
        entityId,
        force,
        endTime: timeRef.current + duration,
      })
    },
    getMeshForEntity: (entityId: string) => registryRef.current?.get(entityId)?.mesh ?? null,
    getEntityTriangleCount: (entityId: string) => {
      const m = registryRef.current?.get(entityId)?.mesh
      if (!m) return null
      return countVisualModelTriangles(m)
    },
    getAvatarFocusSnapshot: () => cameraCtrlRef.current?.captureAvatarFocusState() ?? null,
    cycleActiveAvatar: () => {
      const session = avatarSessionRef.current
      if (!session || session.getRosterEntityIds().length < 2) return false
      session.cycleAvatar(1)
      return true
    },
    getCameraPose: (): SceneCameraPose | null => {
      const cam = camera
      if (!cam) return null
      return perspectiveCameraToSceneCameraPose(cam)
    },
    syncWorldEntities: (prev, next) => syncWorldEntitiesRef.current(prev, next),
    toggleFullscreen: () => fullscreen.toggle(),
  }), [camera, world.world.camera, editorFreePoseRef, fullscreen, gameTesterSourceWorld, gameTesterCaptureQueue, gameTesterFrameMetrics, gameTesterViewport, gameTesterSceneReadiness])

  const sceneRuntimeRestartKey = useMemo(
    () =>
      buildSceneRuntimeRestartKey({
        sceneKey,
        sceneVersion: version,
        logarithmicDepthBuffer: world.world.logarithmicDepthBuffer,
        videoTextureMaxAnisotropy: world.world.videoTextureMaxAnisotropy,
        playMode,
        renderBackend: world.world.renderBackend,
        meshletPipeline: world.world.meshletPipeline,
      }),
    [
      sceneKey,
      version,
      world.world.logarithmicDepthBuffer,
      world.world.videoTextureMaxAnisotropy,
      playMode,
      world.world.renderBackend,
      world.world.meshletPipeline,
    ],
  )
  gameTesterRestartKeyRef.current = sceneRuntimeRestartKey

  const sceneRuntimeHandles = useMemo(
    (): SceneRuntimeHandleBag => ({
      effectIdRef,
      assetResolverRef,
      entitiesRef,
      registryRef,
      cameraCtrlRef,
      avatarSessionRef,
      physicsRef,
      scriptRunnerRef,
      css2dRendererRef,
      variableOverlayControllerRef,
      coordinateOverlayControllerRef,
      frameRef,
      frameTimingRef,
      resizeHandlerRef,
      savedCameraStateRef,
      disposePickGizmoRef,
      syncGizmoAttachRef,
      gizmoDraggingRef,
      worldRef,
      assetsRef,
      playModeRef,
      editNavigationModeRef,
      runPhysicsRef,
      runScriptsRef,
      rawKeyboardRef,
      mobileKeysRef,
      rawWheelRef,
      timeRef,
      gameTesterTickRef,
      gameTesterNextTransformerFrameRef,
      gameTesterPausedRef,
      gameTesterRestoringRef,
      gameTesterStepRequestRef,
      gameTesterSpeedRef,
      gameTesterCaptureQueue,
      gameTesterFrameMetrics,
      recordFrameStatsOverlayRef,
      activeDebugForcesRef,
      freeFlyKeysRef,
      rawMouseDragRef,
      orbitWheelRef,
      editorFreePoseRef,
      lastEditorPoseWriteTimeRef,
      selectedEntityIdsRef,
      gizmoModeRef,
      onSelectEntityRef,
      onEntityPoseCommitRef,
      onCurrentAvatarChangeRef,
      onTexturePaintStrokeEndRef,
      pushUndoBeforePaintStrokeRef,
      textureBrushRgbRef,
      textureBrushAlphaRef,
      textureBrushRadiusPxRef,
      getPaintTargetAssetIdRef,
      prepareWorldPaintStrokeRef,
      showGameHudRef,
      showRearViewMirrorRef,
      mobilePerformanceRef,
      hudPatchBridgeRef,
      lastHudDriveRef,
      rearViewCameraRef,
      skyDomeRef,
      coordinateOverlayDisplayVidRef,
    }),
    [
      effectIdRef,
      assetResolverRef,
      entitiesRef,
      registryRef,
      cameraCtrlRef,
      avatarSessionRef,
      physicsRef,
      scriptRunnerRef,
      css2dRendererRef,
      variableOverlayControllerRef,
      coordinateOverlayControllerRef,
      frameRef,
      frameTimingRef,
      resizeHandlerRef,
      savedCameraStateRef,
      disposePickGizmoRef,
      syncGizmoAttachRef,
      gizmoDraggingRef,
      worldRef,
      assetsRef,
      playModeRef,
      editNavigationModeRef,
      runPhysicsRef,
      runScriptsRef,
      rawKeyboardRef,
      mobileKeysRef,
      rawWheelRef,
      timeRef,
      gameTesterTickRef,
      gameTesterNextTransformerFrameRef,
      gameTesterPausedRef,
      gameTesterRestoringRef,
      gameTesterStepRequestRef,
      gameTesterSpeedRef,
      gameTesterCaptureQueue,
      gameTesterFrameMetrics,
      recordFrameStatsOverlayRef,
      activeDebugForcesRef,
      freeFlyKeysRef,
      rawMouseDragRef,
      orbitWheelRef,
      editorFreePoseRef,
      lastEditorPoseWriteTimeRef,
      selectedEntityIdsRef,
      gizmoModeRef,
      onSelectEntityRef,
      onEntityPoseCommitRef,
      onCurrentAvatarChangeRef,
      onTexturePaintStrokeEndRef,
      pushUndoBeforePaintStrokeRef,
      textureBrushRgbRef,
      textureBrushAlphaRef,
      textureBrushRadiusPxRef,
      getPaintTargetAssetIdRef,
      prepareWorldPaintStrokeRef,
      showGameHudRef,
      showRearViewMirrorRef,
      mobilePerformanceRef,
      hudPatchBridgeRef,
      lastHudDriveRef,
      rearViewCameraRef,
      skyDomeRef,
      coordinateOverlayDisplayVidRef,
    ],
  )

  const handleMobileActivity = useCallback(() => {
    requestCharacterWakeUpForInput(avatarSessionRef.current, sceneRuntimeHandles)
  }, [sceneRuntimeHandles])
  const handleMobileInteract = useCallback((down: boolean) => {
    avatarSessionRef.current?.setTouchInteractionDown(down)
  }, [])
  const handleMobileCycleAvatar = useCallback(() => {
    avatarSessionRef.current?.cycleAvatar(1)
  }, [])
  const avatarCount = useMemo(() => getAvatarRosterEntityIds(world.entities).length, [world.entities])

  const sceneRuntimeDeps = useMemo(() => createDefaultSceneRuntimeRuntimeDeps(), [])

  const sceneRuntimeHost = useMemo((): SceneRuntimeHostCallbacks => {
    const resetHud = (): void => {
      gameTesterHudRef.current = { score: 0, damage: 0 }
      setHudScore(0)
      setHudDamage(0)
      lastHudDriveRef.current = null
      setHudDrive({ speedMs: 0, wheelAngle: 0 })
    }
    return {
      setSceneBootstrapPending,
      setScene: next => {
        if (runtimeSceneRef.current !== next) {
          entityBuildOwnership.clear()
          sceneEditWorldRef.current = null
          runtimeSceneRef.current = next
        }
        setScene(next)
      },
      setCamera,
      // Render diagnostics read draw calls per pass (`RenderStats.drawCalls` / `rearViewDrawCalls`), so
      // the renderer stops resetting `info.render` on its own; `runSceneFrame` resets it before each
      // pass and reads it right after. Set once here, at renderer creation.
      setRenderer: (next: SceneRenderer | null) => {
        if (next) next.info.autoReset = false
        setRenderer(next)
      },
      setRendererDiagnostics,
      setWorldLoadError,
      setSchemaLoadWarnings,
      setRegistryEpoch,
      setScriptSnackbarMessage,
      setHudScore: (score: number) => {
        gameTesterHudRef.current.score = score
        setHudScore(score)
      },
      setHudDamage: (damage: number) => {
        gameTesterHudRef.current.damage = damage
        setHudDamage(damage)
      },
      setHudDrive,
      resetHud,
    }
  }, [entityBuildOwnership])

  useLogicVerificationBrowserAttach({
    enabled: import.meta.env.DEV,
    registryRef,
    physicsRef,
    worldRef,
    entitiesRef,
    avatarSessionRef,
  })

  useEffect(() => {
    if (!import.meta.env.DEV) return
    registerAgentBuilderLiveSceneSync(async (prev, next, _affected) => {
      await syncWorldEntitiesRef.current(prev, next)
    })
    return () => registerAgentBuilderLiveSceneSync(null)
  }, [])

  // Main scene setup effect
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    gameTesterSceneReadiness.start(sceneRuntimeRestartKey)
    const session = createSceneRuntimeSession(
      {
        world,
        restartKey: sceneRuntimeRestartKey,
        container,
        handles: sceneRuntimeHandles,
        host: sceneRuntimeHost,
        cameraConfig,
        runPhysics,
        runScripts,
        shadowsEnabled,
        pixelRatio,
        initialPosesRef,
        onPosesRestored,
        gameTesterSourceWorld,
        gameTesterRestore,
        onGameTesterRestored,
      },
      sceneRuntimeDeps,
    )
    session.start()
    return () => {
      gameTesterSceneReadiness.stop()
      session.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restart key mirrors legacy effect deps; world/cameraConfig read from closure like before
  }, [
    sceneKey,
    version,
    freeFlyKeysRef,
    editorFreePoseRef,
    world.world.logarithmicDepthBuffer,
    world.world.videoTextureMaxAnisotropy,
    world.world.renderBackend,
    world.world.meshletPipeline,
    playMode,
  ])


  // Update camera config when it changes (without reloading the world).
  // After setConfig, sync AvatarSession with `world` and re-apply follow focus so each avatar’s
  // persisted preferred (orbit angle, mode, control, distance) is not shared across targets.
  useEffect(() => {
    if (!cameraCtrlRef.current || !cameraConfig) return
    const ctrl = cameraCtrlRef.current
    const session = avatarSessionRef.current
    if (session) {
      session.syncWorld(world)
    }
    ctrl.setConfig(cameraConfig)
    if (session && runScriptsRef.current && runPhysicsRef.current && cameraConfig.control === 'follow' && cameraConfig.target) {
      session.setCurrentAvatar(cameraConfig.target)
    }
  }, [cameraConfig, world])

  // Update gravity when it changes
  useEffect(() => {
    if (!runPhysicsRef.current) return
    const pw = physicsRef.current
    if (!pw) return
    const gravity = world.world.gravity ?? DEFAULT_GRAVITY
    pw.setGravity(gravity)
  }, [world.world.gravity])

  // Update shadows when setting changes
  useEffect(() => {
    if (renderer) renderer.shadowMap.enabled = shadowsEnabled
    if (scene) {
      const sceneUserData = getSceneUserData(scene)
      if (sceneUserData.directionalLight) sceneUserData.directionalLight.castShadow = shadowsEnabled
    }
  }, [shadowsEnabled, renderer, scene])

  // Update pixel ratio when quality setting changes (no full reload needed)
  useEffect(() => {
    if (renderer) renderer.setPixelRatio(pixelRatio)
  }, [pixelRatio, renderer])

  useEffect(() => {
    if (scene) setPerformanceLocalLights(scene, performanceModeEnabled)
  }, [scene, performanceModeEnabled])

  useEffect(() => {
    if (scene) setMobileTextureQuality(scene, performanceModeEnabled)
  }, [scene, performanceModeEnabled])

  useEffect(() => {
    if (scene) void setMobileVisualGeometry(scene, performanceModeEnabled).catch((error: unknown) => {
      console.warn('Unable to apply mobile visual geometry:', error)
    })
  }, [scene, performanceModeEnabled])

  // No plane-based orthographic box here any more: the per-frame fit
  // (`syncDirectionalLightShadowFocusToCamera`, run from `runSceneFrame` before every render) is the
  // authoritative coverage, so rewriting it from the largest ground plane would fight it.

  // Update sky color when it changes (without full reload)
  useEffect(() => {
    if (!scene) return
    const skyColor = world.world.skyColor
    if (skyColor) {
      const [r, g, b] = skyColor
      scene.background = new THREE.Color(r, g, b)
    }
  }, [world.world.skyColor, scene])

  // Update fog when it changes (without full reload)
  useEffect(() => {
    if (!scene) return
    applySceneFog(scene, resolveFogSettings(world.world.fog, world.world.skyColor))
  }, [world.world.fog, world.world.skyColor, scene])

  const allowInternalFsChromePointer = fullscreen.supported && !fullscreen.useExternalChrome
  return (
    <div
      ref={sceneRootRef}
      className={className}
      style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }}
      onPointerMove={allowInternalFsChromePointer ? fullscreen.bumpChrome : undefined}
      onPointerDown={allowInternalFsChromePointer ? fullscreen.bumpChrome : undefined}
    >
      <div
        ref={containerRef}
        tabIndex={-1}
        {...{ [BUILDER_SCENE_CANVAS_HOST_ATTR]: true }}
        style={{
          width: '100%',
          height: '100%',
          position: 'relative',
          outline: 'none',
          overscrollBehavior: 'none',
          touchAction: 'none',
        }}
      />
      {sceneBootstrapPending ? (
        <div
          data-testid="scene-bootstrap-loading"
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 20,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 16,
            background: '#171a22',
            color: '#e6e9f2',
          }}
        >
          <p style={{ margin: 0, fontSize: 14 }}>Loading scene…</p>
          <IndeterminateLoadingBar />
        </div>
      ) : null}
      {worldLoadError !== null ? (
        <WorldLoadErrorOverlay message={worldLoadError} onDismiss={dismissWorldLoadError} />
      ) : null}
      {scriptSnackbarMessage !== null ? <ScriptSnackbar message={scriptSnackbarMessage} /> : null}
      {playMode && !showFrameStatsOverlay && (
        <button
          type="button"
          className="scene-frame-stats-button"
          onClick={() => { setPlayFrameStatsRequested(true); setPlayFrameStatsDismissed(false) }}
          style={{ color: theme.text.primary, background: theme.bg.panel, borderColor: theme.button.primaryBorder }}
        >
          Frame stats
        </button>
      )}
      <SceneToolsToolbar performanceEnabled={performanceModeEnabled}
        onTogglePerformance={() => performance.setPreference(!performance.preference)}
        minimapVisible={minimapVisible} onToggleMinimap={toggleMinimap}
        controlScale={mobileControlScale.scale} onControlScaleChange={mobileControlScale.setScale} />
      {showGameHud && <GameHud score={hudScore} damage={hudDamage} speedMs={hudDrive.speedMs} wheelAngle={hudDrive.wheelAngle} visibility={hudVisibility} />}
      {minimapVisible && <GameWorldMap entities={world.entities} readPose={readMapPose} readEntityPosition={readMapEntityPosition} reserveTopRight />}
      <MobileKeyboardControls
        key={currentAvatarId ?? 'all'} world={world} avatarId={currentAvatarId}
        keysRef={mobileKeysRef}
        onActivity={handleMobileActivity} onInteract={handleMobileInteract}
        onCycleAvatar={handleMobileCycleAvatar} avatarCount={avatarCount}
        scale={mobileControlScale.scale}
      />
      {showFrameStatsOverlay ? (
        <FrameStatsOverlay
          frameTimingRef={frameTimingRef}
          rendererDiagnostics={rendererDiagnostics}
          onClose={handleFrameStatsClose}
        />
      ) : null}
      <WarningSnackbar messages={schemaLoadWarnings} onDismiss={dismissSchemaLoadWarnings} />
      {fullscreen.supported ? (
        <SceneFullscreenButton
          active={fullscreen.active}
          visible={fullscreen.chromeVisible}
          onToggle={fullscreen.toggle}
          onReturnFocusToScene={() => {
            containerRef.current?.focus({ preventScroll: true })
          }}
        />
      ) : null}
    </div>
  )
}

const SceneView = forwardRef<SceneViewHandle, SceneViewProps>(SceneViewInner)
SceneView.displayName = 'SceneView'
export default SceneView
