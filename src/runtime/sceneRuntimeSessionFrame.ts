import * as THREE from 'three'
import { resolveSimulationSettings } from '@/types/world'
import { addSceneFrameTiming, emptySceneFrameTiming } from '@/runtime/frameTiming'
import {
  runSceneFrame,
  advanceSemiFixedAccumulator,
  advanceGameTesterSingleStep,
  planSemiFixedPushFrames,
  scaleGameTesterElapsed,
} from '@/runtime/sceneFrameLoop'
import {
  installBuilderPickAndGizmo,
} from '@/editor/transformGizmoController'
import { installGameInputFocusRelease, isKeyboardEventInEditableContext } from '@/input/rawInput'
import {
  setVariableOverlayDisplayEntityId,
  getVariableOverlaySlots,
} from '@/runtime/variableOverlayBridge'
import {
  setCoordinateOverlayDisplayEntityId,
  clearCoordinateEntries,
  getCoordinateOverlayEntries,
} from '@/runtime/coordinateOverlayBridge'
import type { AvatarSession } from '@/runtime/avatarSession'
import { createRocketLaunchRuntime } from '@/runtime/rocketLaunchRuntime'
import { createRocketLaunchAudio } from '@/runtime/rocketLaunchAudio'
import type {
  SceneRuntimeHandleBag,
  SceneRuntimeHostCallbacks,
  SceneRuntimeRuntimeDeps,
} from './sceneRuntimeSession'
import type { SceneRenderer } from '@/runtime/sceneRenderer'

export interface SceneRuntimeBuilderPickGizmoContext {
  isActiveGeneration: () => boolean
  loadedScene: THREE.Scene
  cam: THREE.PerspectiveCamera | null
  rend: SceneRenderer | null
  handles: SceneRuntimeHandleBag
}

/** Builder pick/gizmo install after registry attach (mirrors pre-extract inline closure). */
export function installSceneRuntimeBuilderPickGizmo(ctx: SceneRuntimeBuilderPickGizmoContext): void {
  const { handles, loadedScene, cam, rend } = ctx
  if (!ctx.isActiveGeneration()) return
  if (handles.playModeRef.current) return
  if (!handles.onSelectEntityRef.current || !handles.onEntityPoseCommitRef.current) return
  if (!cam || !rend) return
  if (!handles.registryRef.current) return
  handles.disposePickGizmoRef.current?.()
  const { dispose, syncAttach } = installBuilderPickAndGizmo({
    scene: loadedScene,
    camera: cam,
    domElement: rend.domElement,
    getRegistry: () => handles.registryRef.current,
    getEntity: (id) => handles.worldRef.current.entities.find((e) => e.id === id),
    getSelectedIds: () => handles.selectedEntityIdsRef.current,
    getGizmoMode: () => handles.gizmoModeRef.current,
    onSelectEntity: (id, opts) => handles.onSelectEntityRef.current?.(id, opts),
    onPoseCommit: (commits) => handles.onEntityPoseCommitRef.current?.(commits),
    setGizmoDragging: (d) => {
      handles.gizmoDraggingRef.current = d
    },
    texturePaint: {
      getAssets: () => handles.assetsRef.current,
      getBrushRgba: () => {
        const c = handles.textureBrushRgbRef.current
        const a = handles.textureBrushAlphaRef.current
        const ac = a < 0 ? 0 : a > 1 ? 1 : a
        return [c[0], c[1], c[2], ac] as const
      },
      getBrushRadiusPx: () => handles.textureBrushRadiusPxRef.current,
      getPaintTargetAssetId: (entityId: string) =>
        handles.getPaintTargetAssetIdRef.current?.(entityId) ?? null,
      prepareWorldPaintStroke: (entityId: string) =>
        handles.prepareWorldPaintStrokeRef.current?.(entityId) ?? Promise.resolve(null),
      pushUndoBeforePaintStroke: () => handles.pushUndoBeforePaintStrokeRef.current?.(),
      onStrokeEnd: (payload) => handles.onTexturePaintStrokeEndRef.current?.(payload),
    },
  })
  handles.disposePickGizmoRef.current = dispose
  handles.syncGizmoAttachRef.current = syncAttach
  syncAttach()
}

export interface SceneRuntimeFrameLoopContext {
  isCancelled: () => boolean
  handles: SceneRuntimeHandleBag
  host: SceneRuntimeHostCallbacks
  requestAnimationFrame: SceneRuntimeRuntimeDeps['requestAnimationFrame']
  cam: THREE.PerspectiveCamera | null
  rend: SceneRenderer | null
  loadedScene: THREE.Scene
}

/**
 * When the fixed timestep changes, carry only the fractional phase into the
 * new timestep. Whole ticks belong to the old timestep and are discarded.
 * A stable timestep retains the accumulator, including any pending backlog.
 */
export function rebaseSceneFrameAccumulator(accumulator: number, previousFixedDt: number, fixedDt: number): number {
  if (!Number.isFinite(accumulator) || accumulator < 0 ||
    !Number.isFinite(previousFixedDt) || previousFixedDt <= 0 ||
    !Number.isFinite(fixedDt) || fixedDt <= 0) return 0
  if (previousFixedDt === fixedDt) return accumulator
  const phase = (accumulator % previousFixedDt) / previousFixedDt
  const rebased = phase * fixedDt
  // Rounding can produce exactly one tick at the upper boundary.
  if (rebased < fixedDt) return rebased
  const upper = fixedDt * (1 - Number.EPSILON)
  return upper < fixedDt ? upper : 0
}

/** Schedules the semi-fixed rAF loop (orchestration only; `runSceneFrame` unchanged). */
export function scheduleSceneRuntimeFrameLoop(ctx: SceneRuntimeFrameLoopContext): () => void {
  const { handles, host, loadedScene } = ctx
  let lastRafTime: number | null = null
  let simAccumulator = 0
  let previousFixedDt: number | null = null
  let nextTransformerFrameIndex = handles.gameTesterNextTransformerFrameRef?.current ?? 1

  // World-owned effects live for as long as this loop: created here because this is the first
  // point where the scene, registry and physics refs are all reachable.
  const effects = createRocketLaunchRuntime({
    scene: loadedScene,
    getRegistry: () => handles.registryRef.current,
    getPhysics: () => handles.physicsRef.current,
    getPlayerId: () =>
      handles.avatarSessionRef.current?.getCurrentAvatarId() ??
      handles.cameraCtrlRef.current?.getConfig().target ??
      null,
    getEntities: () => handles.worldRef.current.entities,
    audio: createRocketLaunchAudio(),
  })
  let disposed = false

  const animate = (rafTime: number): void => {
    if (ctx.isCancelled()) return
    handles.frameRef.current = ctx.requestAnimationFrame(animate)

    const sim = resolveSimulationSettings(handles.worldRef.current.world.simulation)
    const { fixedDt, maxStepsPerFrame, timeScale } = sim
    if (previousFixedDt !== null && previousFixedDt !== fixedDt) {
      simAccumulator = rebaseSceneFrameAccumulator(simAccumulator, previousFixedDt, fixedDt)
    }
    previousFixedDt = fixedDt
    const recordStats = handles.recordFrameStatsOverlayRef.current

    const rawElapsed = lastRafTime == null ? 0 : Math.max(0, (rafTime - lastRafTime) / 1000)
    lastRafTime = rafTime
    handles.gameTesterFrameMetrics?.recordInterval(rawElapsed * 1000)
    if (handles.playModeRef && !handles.playModeRef.current &&
      (!handles.runPhysicsRef.current || !handles.physicsRef.current || handles.editNavigationModeRef.current)) {
      handles.registryRef.current?.advanceCharacterPreviews(Math.min(rawElapsed, 0.1))
    }
    const paused = handles.gameTesterPausedRef?.current || handles.gameTesterRestoringRef?.current
    // Game tester **Schritt** runs one queued tick while preserving the accumulator remainder.
    // The frame after it is paused again, so the simulation stays put.
    // A running restore keeps the request queued instead of stepping a half-applied snapshot.
    const stepRequested =
      Boolean(paused) &&
      !handles.gameTesterRestoringRef?.current &&
      (handles.gameTesterStepRequestRef?.current ?? 0) > 0
    // Paused display frames do not consume the saved scheduling phase. A
    // running RAF or a queued step consumes one index, shared by catch-up ticks.
    const transformerFrameIndex = handles.gameTesterNextTransformerFrameRef?.current ?? nextTransformerFrameIndex
    if (!paused || stepRequested) {
      nextTransformerFrameIndex = transformerFrameIndex + 1
      if (handles.gameTesterNextTransformerFrameRef) handles.gameTesterNextTransformerFrameRef.current = nextTransformerFrameIndex
    }
    const pausedFrame = Boolean(paused) && !stepRequested
    const elapsedSec = paused
      ? stepRequested
        ? fixedDt
        : 0
      : scaleGameTesterElapsed(rawElapsed * timeScale, handles.gameTesterSpeedRef?.current)

    // A queued step replaces the wall-clock advance; every other frame keeps the plain accumulator.
    const { accumulator: nextAcc, stepsToRun } = stepRequested
      ? advanceGameTesterSingleStep({ accumulator: simAccumulator, fixedDt, maxStepsPerFrame })
      : advanceSemiFixedAccumulator({
        accumulator: simAccumulator,
        elapsedSec,
        fixedDt,
        maxStepsPerFrame,
      })
    simAccumulator = nextAcc
    const clampedElapsed = Math.min(Math.max(0, elapsedSec), maxStepsPerFrame * fixedDt)

    const tickStart = recordStats ? performance.now() : 0
    const frameTiming = recordStats ? emptySceneFrameTiming() : null
    if (frameTiming) frameTiming.rafDeltaMs = rawElapsed * 1000

    const pushFrame = (opts: {
      fixedDt: number
      skipSimulation: boolean
      variableFrameDt: number
      skipRender: boolean
      renderInterpolationAlpha: number
    }): void => {
      runSceneFrame({
        transformerFrameIndex,
        isCancelled: ctx.isCancelled,
        fixedDt: opts.fixedDt,
        skipSimulation: opts.skipSimulation || pausedFrame,
        simulationTickRef: handles.gameTesterTickRef,
        preserveCamera: Boolean(paused),
        gameTesterPaused: pausedFrame,
        variableFrameDt: opts.variableFrameDt,
        skipRender: opts.skipRender,
        renderInterpolationAlpha: opts.renderInterpolationAlpha,
        timeRef: handles.timeRef,
        rawWheelRef: handles.rawWheelRef,
        orbitWheelRef: handles.orbitWheelRef,
        editNavigationModeRef: handles.editNavigationModeRef,
        cameraCtrlRef: handles.cameraCtrlRef,
        physicsRef: handles.physicsRef,
        runPhysics: handles.runPhysicsRef.current,
        activeDebugForcesRef: handles.activeDebugForcesRef,
        registryRef: handles.registryRef,
        rawKeyboardRef: handles.rawKeyboardRef,
        touchDriveRef: handles.touchDriveRef,
        worldRef: handles.worldRef,
        scriptRunnerRef: handles.scriptRunnerRef,
        runScripts: handles.runScriptsRef.current,
        freeFlyKeysRef: handles.freeFlyKeysRef,
        rawMouseDragRef: handles.rawMouseDragRef,
        gizmoDraggingRef: handles.gizmoDraggingRef,
        selectedEntityIdsRef: handles.selectedEntityIdsRef,
        editorFreePoseRef: handles.editorFreePoseRef,
        cam: ctx.cam,
        lastEditorPoseWriteTimeRef: handles.lastEditorPoseWriteTimeRef,
        showGameHud: handles.showGameHudRef.current,
        showRearViewMirror: handles.showRearViewMirrorRef?.current,
        mobilePerformance: handles.mobilePerformanceRef?.current,
        rearViewCameraRef: handles.rearViewCameraRef,
        lastHudDriveRef: handles.lastHudDriveRef,
        setHudDrive: host.setHudDrive,
        skyDomeRef: handles.skyDomeRef,
        rend: ctx.rend,
        loadedScene,
        recordFrameTiming: recordStats,
        frameTimingRef: handles.frameTimingRef,
        onFrameStart: () => {
          const mode = handles.gizmoModeRef.current
          const ids = handles.selectedEntityIdsRef.current
          const debugLineId = handles.worldRef.current.world.debugTargetLineEntityId
          const vid =
            mode === 'visualize' && ids.length === 1
              ? ids[0]!
              : typeof debugLineId === 'string' && debugLineId.length > 0
                ? debugLineId
                : null
          setVariableOverlayDisplayEntityId(mode === 'visualize' && ids.length === 1 ? ids[0]! : null)
          setCoordinateOverlayDisplayEntityId(vid)
          if (vid !== handles.coordinateOverlayDisplayVidRef.current) {
            clearCoordinateEntries()
            handles.coordinateOverlayDisplayVidRef.current = vid
          }
        },
        onRuntimeError: handles.gameTesterFrameMetrics
          ? system => handles.gameTesterFrameMetrics?.recordError(system, handles.gameTesterTickRef?.current ?? 0)
          : undefined,
        afterCanvasRender: handles.gameTesterCaptureQueue?.hasPending
          ? (canvas, camera) => handles.gameTesterCaptureQueue?.capture(canvas, camera)
          : undefined,
        beforeWebGlRender: () => {
          const overlay = handles.variableOverlayControllerRef.current
          const coordOverlay = handles.coordinateOverlayControllerRef.current
          const mode = handles.gizmoModeRef.current
          const ids = handles.selectedEntityIdsRef.current
          const debugLineId = handles.worldRef.current.world.debugTargetLineEntityId
          const visualizeId = mode === 'visualize' && ids.length === 1 ? ids[0]! : null
          const lineId =
            visualizeId ??
            (typeof debugLineId === 'string' && debugLineId.length > 0 ? debugLineId : null)

          if (!lineId) {
            overlay?.sync(null, null, [])
            coordOverlay?.sync([])
            return
          }

          const pos = handles.registryRef.current?.getPosition(lineId)
          if (!pos) {
            overlay?.sync(null, null, [])
            coordOverlay?.sync([])
            return
          }

          if (visualizeId && overlay) {
            overlay.sync(visualizeId, pos, getVariableOverlaySlots(), ctx.cam)
          } else {
            overlay?.sync(null, null, [])
          }
          coordOverlay?.sync(getCoordinateOverlayEntries())
        },
        css2dRenderer: handles.css2dRendererRef.current,
        effects,
      })
    }

    for (const plan of planSemiFixedPushFrames({
      stepsToRun,
      fixedDt,
      simAccumulator,
      clampedElapsed,
    })) {
      pushFrame(plan)
      const stepTiming = handles.frameTimingRef.current
      if (frameTiming && stepTiming) {
        addSceneFrameTiming(frameTiming, stepTiming, !plan.skipRender)
      }
    }

    if (stepRequested && handles.gameTesterStepRequestRef) {
      // One rAF frame consumed the queued tick; the next frame renders without advancing again.
      handles.gameTesterStepRequestRef.current = Math.max(0, handles.gameTesterStepRequestRef.current - 1)
    }

    if (frameTiming) {
      frameTiming.frameMs = performance.now() - tickStart
      handles.frameTimingRef.current = frameTiming
    }
  }

  handles.frameRef.current = ctx.requestAnimationFrame(animate)

  return () => {
    if (disposed) return
    disposed = true
    handles.gameTesterCaptureQueue?.cancelPending()
    effects.dispose()
  }
}

export interface SceneRuntimeResizeContext {
  container: HTMLElement
  handles: SceneRuntimeHandleBag
  getCam: () => THREE.PerspectiveCamera | null
  getRend: () => SceneRenderer | null
}

/** Window resize listener + ResizeObserver; stores handler on `resizeHandlerRef`. */
export function installSceneRuntimeResizeHandling(ctx: SceneRuntimeResizeContext): ResizeObserver {
  const onResize = (): void => {
    const cam = ctx.getCam()
    const rend = ctx.getRend()
    if (!ctx.container || !cam || !rend) return
    const w = Math.max(ctx.container.clientWidth || 1, 1)
    const h = Math.max(ctx.container.clientHeight || 1, 1)
    cam.aspect = w / h
    cam.updateProjectionMatrix()
    rend.setSize(w, h)
    ctx.handles.css2dRendererRef.current?.setSize(w, h)
  }
  ctx.handles.resizeHandlerRef.current = onResize
  window.addEventListener('resize', onResize)
  const ro = new ResizeObserver(onResize)
  ro.observe(ctx.container)
  return ro
}

/** Handle character wake-up, interaction and avatar cycling keys. */
export function installSceneRuntimeAvatarCycleKeydown(
  avatarSession: AvatarSession | null,
  handles: SceneRuntimeHandleBag,
): () => void {
  const onAvatarKeyDown = (e: KeyboardEvent): void => {
    const registry = handles.registryRef?.current
    if (registry && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey &&
      !isKeyboardEventInEditableContext(e)) {
      if (handles.playModeRef.current) {
        const avatarId = avatarSession?.getCurrentAvatarId()
        if (avatarId) registry.requestCharacterGetUp(avatarId)
      } else {
        const selected = handles.selectedEntityIdsRef.current
        const selectedId = selected.length === 1 ? selected[0] : null
        const fallbackId = avatarSession?.getCurrentAvatarId() ?? handles.worldRef.current.world.camera?.target
        const targetId = selectedId && registry.get(selectedId)?.characterAnimation ? selectedId : fallbackId
        if (targetId) registry.requestCharacterGetUp(targetId, true)
      }
    }
    if (!avatarSession) return
    if (e.code === 'KeyE' && !isKeyboardEventInEditableContext(e)) {
      avatarSession.setInteractionDown(true)
    }
    if (!handles.showGameHudRef.current) return
    if (avatarSession.getRosterEntityIds().length < 2) return
    if (isKeyboardEventInEditableContext(e)) return
    if (e.code === 'Equal' || e.code === 'NumpadAdd') {
      e.preventDefault()
      avatarSession.cycleAvatar(1)
    } else if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
      e.preventDefault()
      avatarSession.cycleAvatar(-1)
    }
  }
  const releaseInteraction = (): void => avatarSession?.setInteractionDown(false)
  const onAvatarKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'KeyE') releaseInteraction()
  }
  window.addEventListener('keydown', onAvatarKeyDown)
  window.addEventListener('keyup', onAvatarKeyUp)
  window.addEventListener('blur', releaseInteraction)
  const removeFocusRelease = installGameInputFocusRelease(releaseInteraction)
  return () => {
    window.removeEventListener('keydown', onAvatarKeyDown)
    window.removeEventListener('keyup', onAvatarKeyUp)
    window.removeEventListener('blur', releaseInteraction)
    removeFocusRelease()
    releaseInteraction()
  }
}
