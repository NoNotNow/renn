/**
 * Single-frame work for SceneView: physics, transformers, scripts, camera, HUD, render.
 * Keeps the hot path in one module for easier testing and LLM edits.
 */

import type * as THREE from 'three'
import type { RefObject, MutableRefObject } from 'react'
import type { RennWorld, Vec3, EditorFreePose } from '@/types/world'
import { resolveDistanceCullingSettings } from '@/types/world'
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
import { averageUnlockedSelectionWorldPosition } from '@/editor/transformGizmoController'
import { getForwardSpeed } from '@/utils/vec3'
import { syncDirectionalLightShadowFocusToCamera } from '@/utils/shadowBounds'
import { isLogicVerificationExclusiveStepping } from '@/agent/logicVerificationExclusiveStepping'
import { emptySceneFrameTiming, type SceneFrameTiming } from '@/runtime/frameTiming'
import { processActiveDebugForcesInPlace, type ActiveDebugForce } from '@/runtime/debugForces'
import {
  aimRearViewCamera,
  ensureRearViewCamera,
  renderRearViewMirror,
  resolveRearViewEyeInto,
  resolveRearViewPaneRect,
} from '@/runtime/rearViewMirror'
import { tdLoop } from '@/input/touchDiagnostics'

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

const hudVelScratch: Vec3 = [0, 0, 0]
const hudFwdScratch: Vec3 = [0, 0, 0]
const rearViewEyeScratch: Vec3 = [0, 0, 0]
const rearViewFwdScratch: Vec3 = [0, 0, 0]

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
  /** Optional: HUD rear-view mirror camera slot (created on first HUD frame); absent = no mirror pass. */
  rearViewCameraRef?: MutableRefObject<THREE.PerspectiveCamera | null>
  lastHudDriveRef: MutableRefObject<{ speedMs: number; wheelAngle: number } | null>
  setHudDrive: (v: { speedMs: number; wheelAngle: number }) => void
  skyDomeRef: MutableRefObject<THREE.Mesh | null>
  rend: THREE.WebGLRenderer | null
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
  /** Optional: run after simulation advances, immediately before the WebGL `render` call. */
  beforeWebGlRender?: () => void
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
        registryRef.current?.syncFromPhysics()
        if (timing) {
          const n = performance.now()
          timing.physicsMs = n - prev
          prev = n
        }
      }
    } catch (e) {
      if (!isCancelled()) {
        console.error('Physics step error:', e)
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

  const ctrl = cameraCtrlRef.current
  if (ctrl) {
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
  if (timing) {
    const n = performance.now()
    timing.cameraMs = n - prev
    prev = n
  }

  // Distance culling after camera update so visibility + script/physics sleep match current view.
  const registry = registryRef.current
  const resolvedCulling = resolveDistanceCullingSettings(worldRef.current.world.distanceCulling)
  if (registry && cam && !isCancelled()) {
    if (resolvedCulling) {
      registry.applyDistanceCulling(cam.position, resolvedCulling)
    } else {
      registry.clearDistanceCulling()
    }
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
      }
      finishTiming()
      return
    }
  }

  if (scriptRunnerRef.current && runScripts && !editNavigationModeRef.current) {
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
    rend.render(loadedScene, cam)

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
        renderRearViewMirror({ renderer: rend, scene: loadedScene, camera: rearCam, pane })
      }
    }

    input.css2dRenderer?.render(loadedScene, cam)
    if (timing) {
      timing.renderCalls = rend.info.render.calls
      timing.renderTriangles = rend.info.render.triangles
      timing.geometries = rend.info.memory.geometries
    }
  }
  if (timing) {
    const n = performance.now()
    timing.renderMs = skipRender ? 0 : n - prev
  }

  finishTiming()
}
