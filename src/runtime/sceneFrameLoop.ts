/**
 * Single-frame work for SceneView: physics, transformers, scripts, camera, HUD, render.
 * Keeps the hot path in one module for easier testing and LLM edits.
 */

import * as THREE from 'three'
import type { RefObject, MutableRefObject } from 'react'
import type {
  RennWorld,
  Vec3,
  EditorFreePose,
  DistanceCullingSettings,
  ResolvedDistanceCullingSettings,
} from '@/types/world'
import { DEFAULT_DISTANCE_CULLING, resolveDistanceCullingSettings } from '@/types/world'
import type { RawDriveTouchState, RawInput, RawKeyboardState, RawWheelState } from '@/types/transformer'
import { wheelZoomLog } from '@/input/wheelZoom'
import type { FreeFlyKeys } from '@/types/camera'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { SimulationFramePort } from '@/runtime/renderItemRegistryPorts'
import type { ScriptRunner } from '@/scripts/scriptRunner'
import type { CameraController } from '@/camera/cameraController'
import { applyCameraFov } from '@/camera/fov'
import { getRawInputSnapshot } from '@/input/rawInput'
import type { RawMouseDragState } from '@/input/rawMouseDrag'
import { addCharacterLook, type CharacterPointerState } from '@/input/characterPointerInput'
import { averageUnlockedSelectionWorldPosition } from '@/editor/transformGizmoController'
import { getForwardSpeed } from '@/utils/vec3'
import { syncDirectionalLightShadowFocusToCamera } from '@/utils/shadowBounds'
import { isLogicVerificationExclusiveStepping } from '@/agent/logicVerificationExclusiveStepping'
import { emptySceneFrameTiming, type SceneFrameTiming } from '@/runtime/frameTiming'
import { processActiveDebugForcesInPlace, type ActiveDebugForce } from '@/runtime/debugForces'
import {
  REAR_VIEW_MAX_DISTANCE_M,
  aimRearViewCamera,
  ensureRearViewCamera,
  renderRearViewMirror,
  resolveRearViewEyeInto,
  resolveRearViewPaneRect,
} from '@/runtime/rearViewMirror'
import {
  rendererDrawCalls,
  rendererGeometryCount,
  rendererTriangles,
  resetRendererInfo,
  type SceneRenderer,
} from '@/runtime/sceneRenderer'
import { tdLoop } from '@/input/touchDiagnostics'
import type { CullingCamera } from '@/utils/screenSpaceCulling'
import type { CullingViewContext } from '@/runtime/renderItemRegistryDistanceCulling'
import { resetRenderStats, type RenderStats } from '@/runtime/renderStats'

export type { ActiveDebugForce }

export const SCENE_FIXED_DT = 1 / 60

/**
 * One semi-fixed-timestep tick: add elapsed wall time (clamped), return how many fixed steps to run
 * and the remaining accumulator (seconds).
 */
export function advanceSemiFixedAccumulator(input: {
  accumulator: number
  elapsedSec: number
  fixedDt: number
  maxStepsPerFrame: number
}): { accumulator: number; stepsToRun: number } {
  const maxElapsed = input.maxStepsPerFrame * input.fixedDt
  const clampedElapsed = Math.min(Math.max(0, input.elapsedSec), maxElapsed)
  let acc = input.accumulator + clampedElapsed
  const stepsToRun = Math.min(Math.floor(acc / input.fixedDt), input.maxStepsPerFrame)
  acc -= stepsToRun * input.fixedDt
  return { accumulator: acc, stepsToRun }
}

export type SemiFixedFramePlan = {
  fixedDt: number
  skipSimulation: boolean
  variableFrameDt: number
  skipRender: boolean
  renderInterpolationAlpha: number
}

/** Pure plan for semi-fixed rAF ticks (one entry per `pushFrame` call). */
export function planSemiFixedPushFrames(input: {
  stepsToRun: number
  fixedDt: number
  simAccumulator: number
  clampedElapsed: number
}): SemiFixedFramePlan[] {
  const { stepsToRun, fixedDt, simAccumulator, clampedElapsed } = input
  if (stepsToRun === 0) {
    return [
      {
        fixedDt: 0,
        skipSimulation: true,
        variableFrameDt: clampedElapsed,
        skipRender: false,
        renderInterpolationAlpha: fixedDt > 0 ? simAccumulator / fixedDt : 1,
      },
    ]
  }
  const plans: SemiFixedFramePlan[] = []
  for (let i = 0; i < stepsToRun; i++) {
    plans.push({
      fixedDt,
      skipSimulation: false,
      variableFrameDt: 0,
      skipRender: i < stepsToRun - 1,
      renderInterpolationAlpha: i < stepsToRun - 1 ? 1 : simAccumulator / fixedDt,
    })
  }
  return plans
}

/**
 * Game tester **Zeitlupe**: simulated seconds per real second, offered in the tester panel.
 * `1` is the default and is inert. The factor only ever scales the wall time that feeds the
 * fixed-step accumulator — never `fixedDt` — so physics keeps the world's own step size.
 */
export const GAME_TESTER_SPEED_FACTORS = [1, 0.5, 0.25, 0.1] as const
export type GameTesterSpeedFactor = (typeof GAME_TESTER_SPEED_FACTORS)[number]
export const GAME_TESTER_SPEED_DEFAULT: GameTesterSpeedFactor = 1

/** Offered tester speed matching `value`; anything unknown falls back to 1x (gameplay untouched). */
export function resolveGameTesterSpeedFactor(value: number | null | undefined): GameTesterSpeedFactor {
  if (typeof value !== 'number' || !Number.isFinite(value)) return GAME_TESTER_SPEED_DEFAULT
  for (const factor of GAME_TESTER_SPEED_FACTORS) {
    if (Math.abs(factor - value) <= 1e-9) return factor
  }
  return GAME_TESTER_SPEED_DEFAULT
}

/**
 * Real elapsed seconds → simulated seconds for the tester speed. At 1x the input is returned as is,
 * so a tester that is closed (or left at 1x) feeds the accumulator exactly what it did before.
 */
export function scaleGameTesterElapsed(elapsedSec: number, speed: number | null | undefined): number {
  const factor = resolveGameTesterSpeedFactor(speed)
  return factor === GAME_TESTER_SPEED_DEFAULT ? elapsedSec : elapsedSec * factor
}

/**
 * Game tester **Schritt**: ask the fixed-step accumulator for exactly **one** tick.
 *
 * While the tester pauses the simulation, the loop feeds `elapsedSec = 0`. Feeding exactly `fixedDt`
 * instead is one step: the accumulator only ever holds a remainder below one tick, so the accumulator
 * reports `stepsToRun === 1` and hands back the untouched remainder. Nothing is stepped outside the
 * accumulator, and repeated clicks cannot drift it.
 */
export function advanceGameTesterSingleStep(input: {
  accumulator: number
  fixedDt: number
  maxStepsPerFrame: number
}): { accumulator: number; stepsToRun: number } {
  const { fixedDt, maxStepsPerFrame } = input
  if (!(fixedDt > 0) || !(maxStepsPerFrame >= 1)) {
    return { accumulator: input.accumulator, stepsToRun: 0 }
  }
  const finite = Number.isFinite(input.accumulator) ? Math.max(0, input.accumulator) : 0
  // Clamp a stale value back below one tick so one click is always one tick, never zero or two.
  const remainder = Math.min(finite, fixedDt * (1 - Number.EPSILON))
  return advanceSemiFixedAccumulator({ accumulator: remainder, elapsedSec: fixedDt, fixedDt, maxStepsPerFrame })
}

/**
 * True while the player is asking to drive, which is the signal a camera takeover listens to:
 * holding a drive key or steering on the HUD touch strip hands the camera straight back.
 */
export function sceneCameraCancelPressed(
  keyboard: RefObject<RawKeyboardState> | undefined,
  touchDrive?: RefObject<RawDriveTouchState | null>,
): boolean {
  const keys = keyboard?.current
  if (keys && (keys.w || keys.a || keys.s || keys.d || keys.space || keys.shift)) return true
  const touch = touchDrive?.current
  return Boolean(touch && (touch.drive !== 0 || touch.steer !== 0))
}

const hudVelScratch: Vec3 = [0, 0, 0]
const hudFwdScratch: Vec3 = [0, 0, 0]
const rearViewEyeScratch: Vec3 = [0, 0, 0]
const rearViewFwdScratch: Vec3 = [0, 0, 0]

/**
 * Culling entry point the frame loop needs from the registry. It is not part of
 * `SimulationFramePort` (adding it there would touch a port other consumers implement), so it is
 * declared structurally here and probed at run time; registries that only implement the view-less
 * `applyDistanceCulling` still work through the fallback below.
 */
interface ScreenSpaceCullingPort {
  applyScreenSpaceCulling(
    cameras: readonly CullingCamera[],
    settings: ResolvedDistanceCullingSettings,
    view: CullingViewContext,
    stats?: RenderStats,
    mobilePerformance?: boolean,
  ): void
}

/**
 * Instancing entry point the frame loop needs from the registry: one batch sync per frame. Declared
 * structurally for the same reason as {@link ScreenSpaceCullingPort} - `SimulationFramePort` is
 * implemented by other consumers and must not grow a method only the real registry has. Registries
 * without it (test doubles, benchmark fixtures) simply keep drawing every entity as its own mesh.
 */
interface InstanceBatchingPort {
  syncInstanceBatches(stats?: RenderStats, mobilePerformance?: boolean): void
}

/**
 * Shadow-caster entry point the frame loop needs from the registry: the per-frame distance cut-off for
 * casters. Structural for the same reason as the ports above.
 */
interface ShadowCasterPort {
  syncShadowCasters(scene: THREE.Scene, camera: THREE.Camera): void
}

/**
 * Dynamic effect layer the frame loop drives: world-owned simulation that is not an entity and
 * not a registry item (rocket launches, particles, camera shake).
 *
 * Declared structurally, like the registry ports above, so test doubles and registries without
 * effects keep working. `beginRender`/`endRender` bracket the main pass only, so a shake offset
 * can never leak into the next frame's camera update or into the rear-view mirror pass.
 */
export interface SceneFrameEffects {
  /** Advance the effect layer for one step (fixed step, or the variable dt of a render-only tick). */
  update(dt: number): void
  /**
   * Replace this frame's camera pose, after the controller has placed it and before culling
   * runs. The effect must leave the pose in place until {@link SceneFrameEffects.endRender},
   * which restores the controller's own pose so the takeover cannot leak into the next frame.
   */
  applyCamera(camera: THREE.PerspectiveCamera, input: SceneFrameCameraInput): void
  beginRender(camera: THREE.PerspectiveCamera): void
  endRender(camera: THREE.PerspectiveCamera): void
}

/** Player intent a camera takeover reacts to. */
export interface SceneFrameCameraInput {
  /** True while a drive key is held: the player wants the camera back. */
  cancelPressed: boolean
}

/** Mutable camera descriptor so the two descriptors are re-filled instead of re-allocated. */
type MutableCullingCamera = { -readonly [K in keyof CullingCamera]: CullingCamera[K] }

const _mainCullingCamera: MutableCullingCamera = {
  positionX: 0,
  positionY: 0,
  positionZ: 0,
  fovRadians: 0,
  viewportHeightPx: 0,
}
const _rearCullingCamera: MutableCullingCamera = {
  positionX: 0,
  positionY: 0,
  positionZ: 0,
  fovRadians: 0,
  viewportHeightPx: 0,
  maxDistance: REAR_VIEW_MAX_DISTANCE_M,
}
/**
 * Active-camera scratch for the culling pass: two fixed-length arrays that are re-filled once per
 * frame (one camera, or main + rear-view mirror). Fixed lengths keep the arrays dense, so nothing is
 * allocated and no hole is left behind when the mirror appears or disappears.
 *
 * No orthographic shadow camera is added here: the pixel rule assumes a perspective projection, so an
 * orthographic descriptor would produce meaningless pixel sizes. Directional shadow coverage follows
 * the main camera (`syncDirectionalLightShadowFocusToCamera`), so anything that can cast a visible
 * shadow is already inside the main camera's distance range.
 */
const _frameCullingCamerasMainOnly: MutableCullingCamera[] = [_mainCullingCamera]
const _frameCullingCamerasWithRear: MutableCullingCamera[] = [_mainCullingCamera, _rearCullingCamera]
const _frameCullingView: CullingViewContext = { viewportHeightPx: 0, fovRadians: 0 }
const _frameCullingSettings: ResolvedDistanceCullingSettings = {
  maxDistance: 0,
  sleepCulled: false,
  minScreenPixels: null,
  legacyMinSizeDistanceRatio: null,
  hysteresisFraction: 0,
}
/** Mobile rendering can be limited even when the world opts out of simulation culling. */
const _mobileNeutralCulling: ResolvedDistanceCullingSettings = {
  maxDistance: Infinity,
  sleepCulled: false,
  minScreenPixels: 0,
  legacyMinSizeDistanceRatio: null,
  hysteresisFraction: 0,
}
/** View-less fallback settings for a registry that only exposes `applyDistanceCulling`. */
const _fallbackCullingSettings: DistanceCullingSettings = {
  maxDistance: 0,
  minSizeDistanceRatio: 0,
}
const _viewportSizeScratch = new THREE.Vector2()

/**
 * Canvas height in **CSS** pixels (`domElement.clientHeight`, else `getSize`, which three.js also
 * keeps in CSS units). The drawing buffer would double-count the device pixel ratio and cull objects
 * that are still large on screen, so `getDrawingBufferSize` is deliberately never used.
 */
function resolveViewportHeightPx(rend: SceneRenderer): number {
  const cssHeight = rend.domElement?.clientHeight ?? 0
  if (cssHeight > 0) return cssHeight
  if (typeof rend.getSize === 'function') {
    rend.getSize(_viewportSizeScratch)
    const bufferHeight = _viewportSizeScratch.y
    if (bufferHeight > 0) return bufferHeight
  }
  return 0
}

/** What the HUD rear-view mirror looks at: a world position plus the heading it belongs to. */
interface RearViewPose {
  eye: Vec3
  forward: Vec3
}

/**
 * Mirror target: the followed body (the HUD camera `target`, i.e. the player car) — the camera goes
 * *behind* it (see `resolveRearViewEyeInto`) so the pane shows the road instead of the inside of the car.
 * Without a target the drive camera itself is mirrored, so a free/orbit play camera still gets a view of
 * what is behind it.
 */
function resolveRearViewPose(input: {
  cameraCtrlRef: MutableRefObject<CameraController | null>
  registryRef: MutableRefObject<SimulationFramePort | null>
  camera: THREE.PerspectiveCamera
}): RearViewPose | null {
  const targetId = (input.cameraCtrlRef.current?.getConfig().target ?? '').trim()
  const registry = input.registryRef.current
  if (targetId && registry) {
    const bodyCentre = registry.getPosition(targetId)
    if (
      bodyCentre &&
      registry.getForwardVectorInto(targetId, rearViewFwdScratch) &&
      resolveRearViewEyeInto(
        { bodyCentre, forward: rearViewFwdScratch, bodySize: registry.getWorldSize(targetId) },
        rearViewEyeScratch,
      )
    ) {
      return { eye: rearViewEyeScratch, forward: rearViewFwdScratch }
    }
  }
  // Camera looks down its local −Z; the third column of the world matrix is that axis.
  const m = input.camera.matrixWorld.elements
  const fx = -m[8]
  const fy = -m[9]
  const fz = -m[10]
  if (!(fx !== 0 || fy !== 0 || fz !== 0)) return null
  rearViewFwdScratch[0] = fx
  rearViewFwdScratch[1] = fy
  rearViewFwdScratch[2] = fz
  const p = input.camera.position
  rearViewEyeScratch[0] = p.x
  rearViewEyeScratch[1] = p.y
  rearViewEyeScratch[2] = p.z
  return { eye: rearViewEyeScratch, forward: rearViewFwdScratch }
}

export interface SceneFrameLoopInputs {
  isCancelled: () => boolean
  fixedDt: number
  timeRef: MutableRefObject<number>
  simulationTickRef?: MutableRefObject<number>
  preserveCamera?: boolean
  /** Freeze script updates as well as simulation while the tester is paused. */
  gameTesterPaused?: boolean
  rawWheelRef: RefObject<RawWheelState>
  orbitWheelRef: MutableRefObject<{ deltaX: number; deltaY: number; zoomLog: number }>
  editNavigationModeRef: MutableRefObject<boolean>
  cameraCtrlRef: MutableRefObject<CameraController | null>
  physicsRef: MutableRefObject<PhysicsWorld | null>
  runPhysics: boolean
  activeDebugForcesRef: MutableRefObject<ActiveDebugForce[]>
  registryRef: MutableRefObject<SimulationFramePort | null>
  rawKeyboardRef: RefObject<RawKeyboardState>
  /** Optional: held HUD steering-wheel touch axes; null/absent = no touch drive. */
  touchDriveRef?: RefObject<RawDriveTouchState | null>
  worldRef: MutableRefObject<RennWorld>
  scriptRunnerRef: MutableRefObject<ScriptRunner | null>
  runScripts: boolean
  freeFlyKeysRef: RefObject<FreeFlyKeys | null>
  rawMouseDragRef: RefObject<RawMouseDragState | null>
  gizmoDraggingRef: MutableRefObject<boolean>
  selectedEntityIdsRef: MutableRefObject<string[]>
  editorFreePoseRef: MutableRefObject<EditorFreePose | null> | undefined
  cam: THREE.PerspectiveCamera | null
  lastEditorPoseWriteTimeRef: MutableRefObject<number>
  showGameHud: boolean
  showRearViewMirror?: boolean
  mobilePerformance?: boolean
  /** Optional: HUD rear-view mirror camera slot (created on first HUD frame); absent = no mirror pass. */
  rearViewCameraRef?: MutableRefObject<THREE.PerspectiveCamera | null>
  lastHudDriveRef: MutableRefObject<{ speedMs: number; wheelAngle: number } | null>
  setHudDrive: (v: { speedMs: number; wheelAngle: number }) => void
  skyDomeRef: MutableRefObject<THREE.Mesh | null>
  rend: SceneRenderer | null
  loadedScene: THREE.Scene | null
  /**
   * When true, fills `frameTimingRef` with last-section ms (adds `performance.now()` sampling).
   */
  recordFrameTiming: boolean
  frameTimingRef: MutableRefObject<SceneFrameTiming | null>
  /** Shared by all simulation steps in one animation frame. */
  transformerFrameIndex?: number
  /** Optional: run at the very start of each frame (before physics / transformers). */
  onFrameStart?: () => void
  /** Optional: non-entity effect layer (rocket launches, particles, camera shake). */
  effects?: SceneFrameEffects | null
  /** Optional: run after simulation advances, immediately before the WebGL `render` call. */
  beforeWebGlRender?: () => void
  /** Optional capture after the final canvas render, with the actual main-pass camera. */
  afterCanvasRender?: (canvas: HTMLCanvasElement, camera: THREE.PerspectiveCamera) => void
  /** Optional structured diagnostics signal; deliberately excludes caught exception text. */
  onRuntimeError?: (system: 'physics' | 'script') => void
  /** Optional: second pass after WebGL for CSS2D labels (same scene + camera). */
  css2dRenderer?: { render: (scene: THREE.Scene, camera: THREE.Camera) => void } | null
  /**
   * When true, skip simulation time advance, physics, transformers, and script collision handling.
   * Used when the semi-fixed accumulator has no full step this rAF (render-only tick).
   */
  skipSimulation?: boolean
  /** Seconds for `CameraController.update` and `runOnUpdate` when `skipSimulation` is true. */
  variableFrameDt?: number
  /** When true, skip the final WebGL `render` (multi-step accumulator intermediates). */
  skipRender?: boolean
  /** Remainder/fixedDt alpha used for display-only interpolation before camera/render. */
  renderInterpolationAlpha?: number
}

/**
 * Runs one simulation/render frame (called from requestAnimationFrame).
 */
export function runSceneFrame(input: SceneFrameLoopInputs): void {
  const {
    isCancelled,
    fixedDt: dt,
    timeRef,
    rawWheelRef,
    orbitWheelRef,
    editNavigationModeRef,
    cameraCtrlRef,
    physicsRef,
    runPhysics,
    activeDebugForcesRef,
    registryRef,
    rawKeyboardRef,
    touchDriveRef,
    worldRef,
    scriptRunnerRef,
    runScripts,
    freeFlyKeysRef,
    rawMouseDragRef,
    gizmoDraggingRef,
    selectedEntityIdsRef,
    editorFreePoseRef,
    cam,
    lastEditorPoseWriteTimeRef,
    showGameHud,
    lastHudDriveRef,
    setHudDrive,
    skyDomeRef,
    rend,
    loadedScene,
    recordFrameTiming,
    frameTimingRef,
    skipSimulation = false,
    variableFrameDt = 0,
    skipRender = false,
    renderInterpolationAlpha = 1,
  } = input

  input.onFrameStart?.()

  const simAdvance = !skipSimulation && !isLogicVerificationExclusiveStepping()
  const logicDt = simAdvance ? dt : variableFrameDt

  const record = recordFrameTiming
  const timing = record ? emptySceneFrameTiming() : null
  if (timing) timing.simulationSteps = simAdvance ? 1 : 0
  /**
   * Render diagnostics describe exactly one frame: zero the bundle at the start of every animation
   * callback that renders, then let each phase fill its own counters.
   *
   * Left at 0 here on purpose:
   * - `culledFrustum` — Three.js frustum-culls per mesh at draw time, this path does not duplicate it;
   * - `culledOcclusion` — no occlusion queries yet;
   * - `lod*` — that pass has not landed (`instanced*` / `detailMeshes` are written by the registry's
   *   `syncInstanceBatches` below);
   * - `shadowDrawCalls`, `shadowRenderMs` — the shadow map is drawn inside `renderer.render()`, so it is
   *   part of `drawCalls` / `mainRenderMs`.
   */
  const renderStats = timing?.renderStats ?? null
  if (renderStats) resetRenderStats(renderStats)
  let prev = record ? performance.now() : 0
  const frameStart = prev

  const finishTiming = (): void => {
    if (!timing || !record) return
    const n = performance.now()
    timing.frameMs = n - frameStart
    frameTimingRef.current = timing
  }

  if (simAdvance) {
    timeRef.current += dt
    if (input.simulationTickRef) input.simulationTickRef.current++
  }

  const orbitCtrl = cameraCtrlRef.current
  const orbitCfg = orbitCtrl?.getConfig()
  const orbitFollowModes =
    orbitCfg?.mode === 'follow' ||
    orbitCfg?.mode === 'thirdPerson' ||
    orbitCfg?.mode === 'tracking' ||
    orbitCfg?.mode === 'fluid' ||
    orbitCfg?.mode === 'firstPerson'
  const editNav = editNavigationModeRef.current
  const followCameraWheelOrbit = !editNav && orbitCfg?.control === 'follow' && orbitFollowModes
  const consumeWheelForCameraOrbit = followCameraWheelOrbit || editNav
  const characterPointer: CharacterPointerState | null = rawMouseDragRef.current
  // Captured horizontal trackpad scroll turns the character. Vertical scroll still orbits.
  if (characterPointer?.pointerLocked && rawWheelRef.current?.deltaX) {
    addCharacterLook(characterPointer, rawWheelRef.current.deltaX)
    rawWheelRef.current.deltaX = 0
  }
  if (rawWheelRef.current && consumeWheelForCameraOrbit) {
    const rw = rawWheelRef.current
    orbitWheelRef.current.deltaX = rw.deltaX
    orbitWheelRef.current.deltaY = rw.deltaY
    orbitWheelRef.current.zoomLog = wheelZoomLog(rw.mouseWheelDelta ?? 0, rw.pinchDelta ?? 0)
    rw.deltaX = 0
    rw.deltaY = 0
    rw.pinchDelta = 0
    rw.mouseWheelDelta = 0
  } else {
    orbitWheelRef.current.deltaX = 0
    orbitWheelRef.current.deltaY = 0
    orbitWheelRef.current.zoomLog = 0
  }

  const pw = physicsRef.current
  if (simAdvance && pw && runPhysics && !isCancelled()) {
    try {
      processActiveDebugForcesInPlace({
        forces: activeDebugForcesRef.current,
        currentTime: timeRef.current,
        editNavigationMode: editNav,
        applyForce: (entityId, fx, fy, fz) => pw.applyForce(entityId, fx, fy, fz),
      })

      if (!editNav) {
        if (registryRef.current) {
          const rawInput: RawInput = getRawInputSnapshot(rawKeyboardRef, rawWheelRef, touchDriveRef?.current ?? null)
          if (characterPointer?.pointerLocked && dt > 0) {
            // Consume once even when several fixed steps run in one render frame.
            rawInput.lookYaw = (characterPointer.lookYawDelta ?? 0) / dt
            characterPointer.lookYawDelta = 0
          }
          registryRef.current.setRawInputGetter(() => rawInput)
          const wind = worldRef.current.world.wind
          registryRef.current.executeTransformers(dt, wind, input.transformerFrameIndex)
        }
        if (timing) {
          const n = performance.now()
          timing.transformersMs = n - prev
          prev = n
        }

        pw.step(dt)
        registryRef.current?.syncFromPhysics(dt)
        if (timing) {
          const n = performance.now()
          timing.physicsMs = n - prev
          prev = n
        }
      }
    } catch (e) {
      if (!isCancelled()) {
        console.error('Physics step error:', e)
        input.onRuntimeError?.('physics')
      }
      finishTiming()
      return
    }
  }

  const interpolationRegistry = registryRef.current
  if (
    !editNav &&
    interpolationRegistry &&
    typeof interpolationRegistry.applyInterpolatedVisualPoses === 'function'
  ) {
    interpolationRegistry.applyInterpolatedVisualPoses(renderInterpolationAlpha)
  }

  // Effects run after the physics poses are final and before the camera update, so the shake
  // they request is measured against the launch geometry this frame actually drew.
  const effects = input.effects ?? null
  if (effects && !isCancelled() && !input.preserveCamera) effects.update(logicDt)
  if (timing && effects) {
    const n = performance.now()
    timing.effectsMs = n - prev
    prev = n
  }

  const ctrl = cameraCtrlRef.current
  if (ctrl && !input.preserveCamera) {
    ctrl.setForceFreeFlyNavigation(editNavigationModeRef.current)
    const useFreeFlyKeys =
      (ctrl.getConfig().control ?? 'free') === 'free' || editNavigationModeRef.current
    if (useFreeFlyKeys && freeFlyKeysRef.current) {
      ctrl.setFreeFlyInput(freeFlyKeysRef.current)
    }
    const drag = rawMouseDragRef.current
    const orbitWheel = orbitWheelRef.current
    const gizmoDrag = gizmoDraggingRef.current
    const orbitDx = (gizmoDrag ? 0 : (drag?.deltaX ?? 0)) + orbitWheel.deltaX
    const orbitDy = (gizmoDrag ? 0 : (drag?.deltaY ?? 0)) + orbitWheel.deltaY
    if (orbitDx !== 0 || orbitDy !== 0) {
      ctrl.setOrbitDelta(orbitDx, orbitDy)
    }
    if (drag) {
      drag.deltaX = 0
      drag.deltaY = 0
    }
    const orbitZoomApplied = orbitWheel.zoomLog
    if (orbitWheel.zoomLog !== 0) {
      ctrl.zoomByLog(orbitWheel.zoomLog)
      orbitWheel.zoomLog = 0
    }
    // [touch] diagnostics — what the loop consumed this frame (see touchDiagnostics.ts);
    // compares applied values against the pixels the recognizer wrote since the last log.
    tdLoop({
      editNav: editNavigationModeRef.current,
      control: String(orbitCfg?.control ?? '?'),
      mode: String(orbitCfg?.mode ?? '?'),
      followWheelOrbit: followCameraWheelOrbit,
      gizmoDrag,
      appliedOrbitDx: orbitDx,
      appliedOrbitDy: orbitDy,
      appliedZoomLog: orbitZoomApplied,
    })
    if (editNavigationModeRef.current) {
      const selPivot = averageUnlockedSelectionWorldPosition(
        registryRef.current,
        selectedEntityIdsRef.current,
        (id) => worldRef.current.entities.find((e) => e.id === id),
      )
      ctrl.setEditNavigationOrbitPivot(
        selPivot ? { x: selPivot[0], y: selPivot[1], z: selPivot[2] } : null,
      )
    } else {
      ctrl.setEditNavigationOrbitPivot(null)
    }
    if (cam) applyCameraFov(cam, worldRef.current.world.fovDegrees)
    ctrl.update(logicDt)


    const poseSink = editorFreePoseRef
    if (poseSink && cam && !isCancelled()) {
      const cfg = ctrl.getConfig()
      const navigating = (cfg.control ?? 'free') === 'free' || editNavigationModeRef.current
      if (navigating) {
        const t = timeRef.current
        if (t - lastEditorPoseWriteTimeRef.current >= 0.35) {
          lastEditorPoseWriteTimeRef.current = t
          poseSink.current = {
            position: [cam.position.x, cam.position.y, cam.position.z],
            quaternion: [cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w],
          }
        }
      }
    }
  }
  // A camera takeover runs once the controller has placed the camera and before the culling
  // pass, so the cinematic view drives what gets drawn. It has to sit outside the controller
  // block: a scene without a camera controller still has a camera to hand over.
  if (effects && cam && !isCancelled() && !input.preserveCamera) {
    effects.applyCamera(cam, { cancelPressed: sceneCameraCancelPressed(rawKeyboardRef, touchDriveRef) })
  }
  if (cam && !isCancelled()) registryRef.current?.updateCharacterAttention?.(cam)
  if (timing) {
    const n = performance.now()
    timing.cameraMs = n - prev
    prev = n
  }

  // Directional-shadow caster cut-off, before the culling pass so `shadowCasters` and the draw set
  // agree: casters outside `world.directionalLight.shadowDistance` stop entering the shadow pass. The
  // scene supplies the settings (read once inside the pass), the camera is the shadow focus.
  const shadowCasterPort = registryRef.current as Partial<ShadowCasterPort> | null
  if (
    shadowCasterPort &&
    typeof shadowCasterPort.syncShadowCasters === 'function' &&
    loadedScene &&
    cam &&
    !isCancelled()
  ) {
    shadowCasterPort.syncShadowCasters(loadedScene, cam)
  }
  if (timing) {
    const n = performance.now()
    timing.shadowSyncMs = n - prev
    prev = n
  }

  // Screen-space culling after the camera update (and before physics/scripts) so visibility, the
  // physics freeze and the script-skip set all describe the current view. The camera descriptors are
  // built once per frame into the module scratch array: no per-item, per-frame allocation.
  const registry = registryRef.current
  const resolvedCulling = resolveDistanceCullingSettings(
    worldRef.current.world.distanceCulling,
    _frameCullingSettings,
  ) ?? (input.mobilePerformance ? _mobileNeutralCulling : null)
  if (registry && cam && !isCancelled()) {
    if (resolvedCulling) {
      const viewportHeightPx = rend ? resolveViewportHeightPx(rend) : 0
      const fovRadians = THREE.MathUtils.degToRad(cam.fov)

      _mainCullingCamera.positionX = cam.position.x
      _mainCullingCamera.positionY = cam.position.y
      _mainCullingCamera.positionZ = cam.position.z
      _mainCullingCamera.fovRadians = fovRadians
      _mainCullingCamera.viewportHeightPx = viewportHeightPx
      let withRearView = false

      // Rear-view mirror: a real extra rendering camera while the HUD pane is drawn. Its aimed eye is
      // one frame behind (it is re-aimed after the main pass), which is conservative: last frame's
      // position is used, and on the very first frame there is none, so the descriptor is skipped.
      const rearCam = input.rearViewCameraRef?.current ?? null
      if (showGameHud && input.showRearViewMirror !== false && rearCam && rend) {
        const paneHeightPx = resolveRearViewPaneRect(
          rend.domElement?.clientWidth ?? 0,
          rend.domElement?.clientHeight ?? 0,
        ).height
        if (paneHeightPx > 0) {
          _rearCullingCamera.positionX = rearCam.position.x
          _rearCullingCamera.positionY = rearCam.position.y
          _rearCullingCamera.positionZ = rearCam.position.z
          _rearCullingCamera.fovRadians = THREE.MathUtils.degToRad(rearCam.fov)
          _rearCullingCamera.viewportHeightPx = paneHeightPx
          withRearView = true
        }
      }
      _frameCullingView.viewportHeightPx = viewportHeightPx
      _frameCullingView.fovRadians = fovRadians

      const screenSpacePort = registry as Partial<ScreenSpaceCullingPort>
      if (typeof screenSpacePort.applyScreenSpaceCulling === 'function') {
        screenSpacePort.applyScreenSpaceCulling(
          withRearView ? _frameCullingCamerasWithRear : _frameCullingCamerasMainOnly,
          resolvedCulling,
          _frameCullingView,
          timing?.renderStats,
          input.mobilePerformance === true,
        )
      } else {
        // Registry mock / third-party port without the descriptor-shaped entry point: keep the
        // view-less path working (hard cap + sleep bookkeeping; see `RenderItemRegistry`).
        _fallbackCullingSettings.maxDistance = resolvedCulling.maxDistance
        _fallbackCullingSettings.minSizeDistanceRatio =
          resolvedCulling.legacyMinSizeDistanceRatio ?? DEFAULT_DISTANCE_CULLING.minSizeDistanceRatio
        _fallbackCullingSettings.sleepCulled = resolvedCulling.sleepCulled
        _fallbackCullingSettings.hysteresisFraction = resolvedCulling.hysteresisFraction
        registry.applyDistanceCulling(cam.position, _fallbackCullingSettings)
      }
    } else {
      registry.clearDistanceCulling()
    }
  }

  if (timing) {
    const n = performance.now()
    timing.cullingMs = n - prev
    prev = n
  }

  // Instanced batching, once per frame: join the entities that share geometry + material into their
  // batches, write the poses that changed, hand back the ones that stopped being eligible, and fill
  // the instanced/detail split for the frame stats. It runs *after* the culling pass so per-instance
  // visibility is already decided for this frame, and before `render()` so the draw set is final.
  const instancingPort = registry as Partial<InstanceBatchingPort> | null
  if (instancingPort && typeof instancingPort.syncInstanceBatches === 'function') {
    instancingPort.syncInstanceBatches(timing?.renderStats, input.mobilePerformance === true)
  }
  if (timing) {
    const n = performance.now()
    timing.instanceSyncMs = n - prev
    prev = n
  }

  const scriptSkipIds = registry?.culledSleepingEntityIds

  if (simAdvance && pw && runPhysics && !isCancelled() && !editNav) {
    try {
      if (scriptRunnerRef.current && runScripts) {
        const collisions = pw.getCollisions()
        for (const { entityIdA, entityIdB, impact } of collisions) {
          scriptRunnerRef.current.runOnCollision(entityIdA, entityIdB, impact, scriptSkipIds)
          scriptRunnerRef.current.runOnCollision(entityIdB, entityIdA, impact, scriptSkipIds)
        }
      }
      if (timing) {
        const n = performance.now()
        timing.scriptCollisionsMs = n - prev
        prev = n
      }
    } catch (e) {
      if (!isCancelled()) {
        console.error('Script collision error:', e)
        input.onRuntimeError?.('script')
      }
      finishTiming()
      return
    }
  }

  if (scriptRunnerRef.current && runScripts && !editNavigationModeRef.current && !input.gameTesterPaused) {
    scriptRunnerRef.current.runOnUpdate(logicDt, scriptSkipIds)
  }
  if (timing) {
    const n = performance.now()
    timing.scriptsOnUpdateMs = n - prev
    prev = n
  }

  if (showGameHud) {
    const camCtrl = cameraCtrlRef.current
    const targetId = (camCtrl?.getConfig().target ?? '').trim()
    let speedMs = 0
    let wheelAngle = 0
    const pwLoop = physicsRef.current
    const reg = registryRef.current
    if (targetId && pwLoop && reg) {
      if (
        pwLoop.getLinearVelocityInto(targetId, hudVelScratch) &&
        reg.getForwardVectorInto(targetId, hudFwdScratch)
      ) {
        speedMs = getForwardSpeed(hudVelScratch, hudFwdScratch)
      }
      wheelAngle = reg.getCar2WheelAngle(targetId) ?? 0
    }
    const last = lastHudDriveRef.current
    const epsS = 0.05
    const epsW = 0.012
    if (
      last === null ||
      Math.abs(last.speedMs - speedMs) > epsS ||
      Math.abs(last.wheelAngle - wheelAngle) > epsW
    ) {
      lastHudDriveRef.current = { speedMs, wheelAngle }
      setHudDrive({ speedMs, wheelAngle })
    }
  }
  if (timing) {
    const n = performance.now()
    timing.hudMs = n - prev
    prev = n
  }

  const dome = skyDomeRef.current
  if (dome && cam && !isCancelled()) {
    dome.position.copy(cam.position)
  }

  if (!skipRender && rend && loadedScene && cam && !isCancelled()) {
    input.beforeWebGlRender?.()
    syncDirectionalLightShadowFocusToCamera(loadedScene, cam)
    // `info.autoReset` is off (see `SceneView`), so each pass is read as a delta: reset, render, read.
    // `resetRendererInfo` and the two counter reads go through `sceneRenderer.ts`, which knows the
    // WebGL/WebGPU `info` field differences. No allocation and no extra per-frame work here.
    resetRendererInfo(rend)
    // Wall clock of the main pass *including* the shadow map, which three.js draws inside `render()`.
    const mainStart = record ? performance.now() : 0
    // `MeshletDrawingPipeline` eligibility, as this call is the only place the main pass is issued:
    // - no renderer clipping planes and no `localClippingEnabled` (Renn sets neither anywhere),
    // - no custom render-object function (`setRenderObjectFunction` is never called),
    // - `cam` is the scene's `PerspectiveCamera` (meshlet drawing needs a perspective camera),
    // - no cube/3D render targets and no `ArrayCamera` (the frame path renders to the canvas only).
    // The rear-view mirror below is a second perspective pass into a scissored canvas region, which
    // is eligible but not free — see the benchmark plan in `agent-context/plan-webgpu-meshlet.md`.
    // Effects may displace the camera for this pass only; `endRender` restores it immediately so the
    // shake never leaks into the mirror pass, the CSS2D labels or the next frame's camera update.
    if (effects) effects.beginRender(cam)
    rend.render(loadedScene, cam)
    const renderedCamera = input.afterCanvasRender ? cam.clone() : null
    if (effects) effects.endRender(cam)
    if (timing) {
      // Read straight after the main pass, before the mirror pass resets `info.render`, so
      // `renderCalls` / `renderTriangles` keep meaning "main pass" for existing consumers.
      timing.renderCalls = rendererDrawCalls(rend)
      timing.renderTriangles = rendererTriangles(rend)
    }
    if (renderStats) {
      renderStats.mainRenderMs = record ? performance.now() - mainStart : 0
      renderStats.drawCalls = rendererDrawCalls(rend)
      renderStats.triangles = rendererTriangles(rend)
    }

    // HUD rear-view mirror: second pass into the pane rect, after the main pass filled the canvas.
    // `resolveRearViewPose` reads the camera world matrix, which the render above just refreshed.
    if (showGameHud && input.showRearViewMirror !== false) {
      const rearCam = ensureRearViewCamera(input.rearViewCameraRef, cam)
      const pane = resolveRearViewPaneRect(
        rend.domElement?.clientWidth ?? 0,
        rend.domElement?.clientHeight ?? 0,
      )
      const pose = rearCam && pane.width > 0 ? resolveRearViewPose({ cameraCtrlRef, registryRef, camera: cam }) : null
      if (
        rearCam &&
        pose &&
        aimRearViewCamera({
          camera: rearCam,
          eye: pose.eye,
          forward: pose.forward,
          aspect: pane.width / pane.height,
        })
      ) {
        resetRendererInfo(rend)
        const rearStart = record ? performance.now() : 0
        const drew = renderRearViewMirror({ renderer: rend, scene: loadedScene, camera: rearCam, pane })
        if (renderStats) {
          renderStats.rearViewDrawCalls = drew ? rendererDrawCalls(rend) : 0
          renderStats.rearViewRenderMs = drew && record ? performance.now() - rearStart : 0
        }
      }
    }

    if (renderedCamera) input.afterCanvasRender?.(rend.domElement, renderedCamera)
    input.css2dRenderer?.render(loadedScene, cam)
    if (timing) {
      timing.geometries = rendererGeometryCount(rend)
    }
  }
  if (timing) {
    const n = performance.now()
    timing.renderMs = skipRender ? 0 : n - prev
  }

  finishTiming()
}
