/**
 * Unit tests for `runSceneFrame` covering the per-frame branches that the
 * accumulator test does not exercise: time advance, wheel orbit gating,
 * debug force lifecycle, distance culling, HUD diff threshold, sky dome
 * follow, editor pose throttling, frame timing recording, and physics-error
 * recovery.
 *
 * Mocks are kept minimal — only the methods actually invoked from the rAF
 * body are stubbed. The integration test
 * `src/test/scenarios/shadow-follow-camera.integration.test.ts` covers the
 * real end-to-end wiring with a loaded world; this file focuses on isolated
 * branch behaviour.
 */

import { wheelZoomLog } from '@/input/wheelZoom'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as THREE from 'three'
import {
  runSceneFrame,
  SCENE_FIXED_DT,
  sceneCameraCancelPressed,
  type SceneFrameLoopInputs,
} from '@/runtime/sceneFrameLoop'
import type { RennWorld, Vec3, EditorFreePose, Entity } from '@/types/world'
import { resolveDistanceCullingSettings } from '@/types/world'
import { minPixelsForLegacyRatio } from '@/utils/screenSpaceCulling'
import type { RawWheelState, RawKeyboardState } from '@/types/transformer'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { ScriptRunner } from '@/scripts/scriptRunner'
import type { CameraController } from '@/camera/cameraController'
import { DEFAULT_FREE_FLY_KEYS } from '@/types/camera'
import { resolveRearViewPaneRect } from '@/runtime/rearViewMirror'

function makeWorld(distanceCulling?: false | { maxDistance?: number }): RennWorld {
  return {
    version: '1.0',
    world: {
      gravity: [0, -9.81, 0],
      camera: { control: 'free', mode: 'follow', target: '', distance: 10, height: 2 },
      ...(distanceCulling !== undefined ? { distanceCulling: distanceCulling as never } : {}),
    },
    entities: [],
  }
}

function makeWheel(over?: Partial<RawWheelState>): RawWheelState {
  return { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0, ...over }
}

function makeKeyboard(): RawKeyboardState {
  return { w: false, a: false, s: false, d: false, space: false, shift: false, arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false }
}

function makeRenderer(): THREE.WebGLRenderer {
  return {
    shadowMap: { enabled: false },
    render: vi.fn(),
    info: { render: { calls: 7, triangles: 1234 }, memory: { geometries: 9 } },
  } as unknown as THREE.WebGLRenderer
}

type BaseOverrides = Partial<SceneFrameLoopInputs>

function makeBaseInput(over: BaseOverrides = {}): SceneFrameLoopInputs {
  return {
    isCancelled: () => false,
    fixedDt: SCENE_FIXED_DT,
    timeRef: { current: 0 },
    rawWheelRef: { current: makeWheel() },
    orbitWheelRef: { current: { deltaX: 0, deltaY: 0, zoomLog: 0 } },
    editNavigationModeRef: { current: false },
    cameraCtrlRef: { current: null },
    physicsRef: { current: null },
    runPhysics: false,
    activeDebugForcesRef: { current: [] },
    registryRef: { current: null },
    rawKeyboardRef: { current: makeKeyboard() },
    worldRef: { current: makeWorld(false) },
    scriptRunnerRef: { current: null },
    runScripts: false,
    freeFlyKeysRef: { current: null },
    rawMouseDragRef: { current: null },
    gizmoDraggingRef: { current: false },
    selectedEntityIdsRef: { current: [] },
    editorFreePoseRef: undefined,
    cam: null,
    lastEditorPoseWriteTimeRef: { current: 0 },
    showGameHud: false,
    lastHudDriveRef: { current: null },
    setHudDrive: () => {},
    skyDomeRef: { current: null },
    rend: null,
    loadedScene: null,
    recordFrameTiming: false,
    frameTimingRef: { current: null },
    ...over,
  }
}

describe('captured character look', () => {
  it('routes horizontal trackpad scroll to one simulation step and keeps vertical orbit', () => {
    const setOrbitDelta = vi.fn()
    const ctrl = {
      getConfig: () => ({ control: 'follow', mode: 'thirdPerson' }),
      setForceFreeFlyNavigation: () => {},
      setOrbitDelta,
      zoomByLog: () => {},
      setEditNavigationOrbitPivot: () => {},
      update: () => {},
    } as unknown as CameraController
    let readRaw: (() => import('@/types/transformer').RawInput | null) | undefined
    const lookRates: Array<number | undefined> = []
    const registry = {
      setRawInputGetter: (get: typeof readRaw) => { readRaw = get },
      executeTransformers: () => { lookRates.push(readRaw?.()?.lookYaw) },
      syncFromPhysics: () => {},
      clearDistanceCulling: () => {},
    } as unknown as RenderItemRegistry
    const physics = { step: () => {} } as unknown as PhysicsWorld
    const drag = { deltaX: 0, deltaY: 0, pointerLocked: true, lookYawDelta: -0.03 }
    const wheel = makeWheel({ deltaX: 20, deltaY: 4 })
    const input = makeBaseInput({
      cameraCtrlRef: { current: ctrl },
      physicsRef: { current: physics },
      registryRef: { current: registry },
      runPhysics: true,
      rawMouseDragRef: { current: drag },
      rawWheelRef: { current: wheel },
    })
    runSceneFrame({ ...input, skipSimulation: true })
    expect(setOrbitDelta).toHaveBeenLastCalledWith(0, 4)
    expect(drag.lookYawDelta).toBeCloseTo(-0.09)
    runSceneFrame(input)
    runSceneFrame(input)
    expect(lookRates[0]).toBeCloseTo(-0.09 / SCENE_FIXED_DT)
    expect(lookRates[1]).toBe(0)
    expect(drag.lookYawDelta).toBe(0)
    expect(wheel.deltaX).toBe(0)
  })
})

describe('runSceneFrame — time advance', () => {
  it('does not run scripts while the game tester is paused', () => {
    const runOnUpdate = vi.fn()
    const input = makeBaseInput({
      scriptRunnerRef: { current: { runOnUpdate } as unknown as ScriptRunner },
      runScripts: true,
      skipSimulation: true,
      gameTesterPaused: true,
    })
    runSceneFrame(input)
    expect(runOnUpdate).not.toHaveBeenCalled()
    runSceneFrame({ ...input, gameTesterPaused: false })
    expect(runOnUpdate).toHaveBeenCalledOnce()
  })

  it('advances timeRef by fixedDt when simAdvance', () => {
    const input = makeBaseInput({ timeRef: { current: 1 } })
    runSceneFrame(input)
    expect(input.timeRef.current).toBeCloseTo(1 + SCENE_FIXED_DT)
  })

  it('does not advance timeRef when skipSimulation is true', () => {
    const input = makeBaseInput({
      timeRef: { current: 1 },
      skipSimulation: true,
      variableFrameDt: 0.1,
    })
    runSceneFrame(input)
    expect(input.timeRef.current).toBe(1)
  })

  it('passes variableFrameDt to camera update when skipSimulation', () => {
    const update = vi.fn()
    const ctrl = {
      getConfig: () => ({ control: 'free', mode: 'follow' }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      setOrbitDelta: () => {},
      zoomByLog: () => {},
      setEditNavigationOrbitPivot: () => {},
      update,
    } as unknown as CameraController
    const input = makeBaseInput({
      cameraCtrlRef: { current: ctrl },
      skipSimulation: true,
      variableFrameDt: 0.0123,
    })
    runSceneFrame(input)
    expect(update).toHaveBeenCalledWith(0.0123)
  })

  it('passes fixedDt to camera update when simAdvance', () => {
    const update = vi.fn()
    const ctrl = {
      getConfig: () => ({ control: 'free', mode: 'follow' }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      setOrbitDelta: () => {},
      zoomByLog: () => {},
      setEditNavigationOrbitPivot: () => {},
      update,
    } as unknown as CameraController
    const input = makeBaseInput({ cameraCtrlRef: { current: ctrl } })
    runSceneFrame(input)
    expect(update).toHaveBeenCalledWith(SCENE_FIXED_DT)
  })

  it('applies render interpolation alpha before camera update', () => {
    const applyInterpolatedVisualPoses = vi.fn()
    const update = vi.fn()
    const ctrl = {
      getConfig: () => ({ control: 'free', mode: 'follow' }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      setOrbitDelta: () => {},
      zoomByLog: () => {},
      setEditNavigationOrbitPivot: () => {},
      update,
    } as unknown as CameraController
    const input = makeBaseInput({
      cameraCtrlRef: { current: ctrl },
      registryRef: {
        current: {
          applyInterpolatedVisualPoses,
        } as unknown as RenderItemRegistry,
      },
      renderInterpolationAlpha: 0.375,
    })
    runSceneFrame(input)
    expect(applyInterpolatedVisualPoses).toHaveBeenCalledWith(0.375)
    expect(update).toHaveBeenCalled()
    expect(applyInterpolatedVisualPoses.mock.invocationCallOrder[0]).toBeLessThan(
      update.mock.invocationCallOrder[0],
    )
  })

  it('skips applyInterpolatedVisualPoses in edit-navigation mode (stale buffers would fight gizmo)', () => {
    const applyInterpolatedVisualPoses = vi.fn()
    const ctrl = {
      getConfig: () => ({ control: 'free', mode: 'follow' }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      setOrbitDelta: () => {},
      zoomByLog: () => {},
      setEditNavigationOrbitPivot: () => {},
      update: vi.fn(),
    } as unknown as CameraController
    const input = makeBaseInput({
      editNavigationModeRef: { current: true },
      cameraCtrlRef: { current: ctrl },
      registryRef: {
        current: {
          applyInterpolatedVisualPoses,
        } as unknown as RenderItemRegistry,
      },
      renderInterpolationAlpha: 0.5,
    })
    runSceneFrame(input)
    expect(applyInterpolatedVisualPoses).not.toHaveBeenCalled()
  })
})

describe('mobile camera keyboard input', () => {
  it.each([
    { editNavigation: true, runPhysics: false },
    { editNavigation: true, runPhysics: true },
    { editNavigation: false, runPhysics: false },
    { editNavigation: false, runPhysics: true },
  ])('merges virtual and physical keys for free navigation in $editNavigation / $runPhysics', ({ editNavigation, runPhysics }) => {
    const setFreeFlyInput = vi.fn()
    const ctrl = {
      getConfig: () => ({ control: 'free', mode: 'follow' }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput,
      setOrbitDelta: () => {},
      zoomByLog: () => {},
      setEditNavigationOrbitPivot: () => {},
      update: () => {},
    } as unknown as CameraController
    const physical = { ...DEFAULT_FREE_FLY_KEYS, d: true, alt: true }
    const mobile = makeKeyboard()
    mobile.w = true
    mobile.arrowUp = true
    const input = makeBaseInput({
      cameraCtrlRef: { current: ctrl },
      editNavigationModeRef: { current: editNavigation },
      runPhysics,
      freeFlyKeysRef: { current: physical },
      mobileKeysRef: { current: mobile },
    })
    runSceneFrame(input)
    expect(setFreeFlyInput).toHaveBeenLastCalledWith(expect.objectContaining({ w: true, d: true, arrowUp: true, alt: true }))
    mobile.w = false
    mobile.arrowUp = false
    runSceneFrame(input)
    expect(setFreeFlyInput).toHaveBeenLastCalledWith(expect.objectContaining({ w: false, d: true, arrowUp: false, alt: true }))
  })
})

describe('runSceneFrame — wheel orbit gating', () => {
  it('consumes pinch for a free camera without consuming gameplay wheel input', () => {
    const wheel = makeWheel({ deltaX: 5, mouseWheelDelta: 7, pinchDelta: -12 })
    const zoomByLog = vi.fn()
    const ctrl = {
      getConfig: () => ({ control: 'free', mode: 'follow' }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      zoomByLog,
      setEditNavigationOrbitPivot: () => {},
      update: () => {},
    } as unknown as CameraController
    runSceneFrame(makeBaseInput({ cameraCtrlRef: { current: ctrl }, rawWheelRef: { current: wheel } }))
    expect(zoomByLog).toHaveBeenCalledWith(wheelZoomLog(0, -12))
    expect(wheel.pinchDelta).toBe(0)
    expect(wheel.deltaX).toBe(5)
    expect(wheel.mouseWheelDelta).toBe(7)
  })

  it('zeroes orbitWheelRef when neither edit-nav nor follow-control', () => {
    const wheel = makeWheel({ deltaX: 5, deltaY: 6, mouseWheelDelta: 7 })
    const input = makeBaseInput({
      rawWheelRef: { current: wheel },
      orbitWheelRef: { current: { deltaX: 1, deltaY: 1, zoomLog: 1 } },
    })
    runSceneFrame(input)
    expect(input.orbitWheelRef.current).toEqual({
      deltaX: 0,
      deltaY: 0,
      zoomLog: 0,
    })
    // Raw wheel left untouched in the gated-out path.
    expect(wheel.deltaX).toBe(5)
    expect(wheel.deltaY).toBe(6)
    expect(wheel.mouseWheelDelta).toBe(7)
  })

  it('consumes raw wheel into orbitWheelRef in edit-navigation mode', () => {
    const wheel = makeWheel({ deltaX: 3, deltaY: 4, pinchDelta: 0.5, mouseWheelDelta: 0.25 })
    const input = makeBaseInput({
      rawWheelRef: { current: wheel },
      editNavigationModeRef: { current: true },
    })
    runSceneFrame(input)
    expect(input.orbitWheelRef.current.deltaX).toBe(3)
    expect(input.orbitWheelRef.current.deltaY).toBe(4)
    expect(input.orbitWheelRef.current.zoomLog).toBeCloseTo(wheelZoomLog(0.25, 0.5))
    expect(wheel.deltaX).toBe(0)
    expect(wheel.deltaY).toBe(0)
    expect(wheel.pinchDelta).toBe(0)
    expect(wheel.mouseWheelDelta).toBe(0)
  })

  it('consumes raw wheel when control=follow + mode=follow (and not editNav)', () => {
    const wheel = makeWheel({ deltaX: 2, deltaY: 1, mouseWheelDelta: 0.3 })
    const zoomByLog = vi.fn()
    const ctrl = {
      getConfig: () => ({ control: 'follow', mode: 'follow' }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      setOrbitDelta: () => {},
      zoomByLog,
      setEditNavigationOrbitPivot: () => {},
      update: () => {},
    } as unknown as CameraController
    const input = makeBaseInput({
      rawWheelRef: { current: wheel },
      cameraCtrlRef: { current: ctrl },
    })
    runSceneFrame(input)
    // Raw wheel was consumed (zeroed), orbit deltaX/Y carry the values into camera,
    // and the distance delta is forwarded to the controller (then cleared on the orbit ref).
    expect(wheel.deltaX).toBe(0)
    expect(wheel.mouseWheelDelta).toBe(0)
    expect(input.orbitWheelRef.current.deltaX).toBe(2)
    expect(input.orbitWheelRef.current.deltaY).toBe(1)
    expect(input.orbitWheelRef.current.zoomLog).toBe(0)
    expect(zoomByLog).toHaveBeenCalledWith(wheelZoomLog(0.3, 0))
  })

  it('passes accumulated orbit delta to camera (with mouse drag added)', () => {
    const setOrbitDelta = vi.fn()
    const zoomByLog = vi.fn()
    const ctrl = {
      getConfig: () => ({ control: 'free', mode: 'follow' }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      setOrbitDelta,
      zoomByLog,
      setEditNavigationOrbitPivot: () => {},
      update: () => {},
    } as unknown as CameraController
    const drag = { deltaX: 10, deltaY: 20, button: 0, active: true }
    const input = makeBaseInput({
      cameraCtrlRef: { current: ctrl },
      editNavigationModeRef: { current: true },
      rawWheelRef: { current: makeWheel({ deltaX: 1, deltaY: 2, mouseWheelDelta: 0.4 }) },
      rawMouseDragRef: { current: drag as never },
    })
    runSceneFrame(input)
    expect(setOrbitDelta).toHaveBeenCalledWith(11, 22)
    expect(zoomByLog).toHaveBeenCalledWith(wheelZoomLog(0.4, 0))
    expect(drag.deltaX).toBe(0)
    expect(drag.deltaY).toBe(0)
  })

  it('ignores mouse drag while gizmoDragging, but still consumes orbit wheel delta', () => {
    const setOrbitDelta = vi.fn()
    const ctrl = {
      getConfig: () => ({ control: 'free', mode: 'follow' }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      setOrbitDelta,
      zoomByLog: () => {},
      setEditNavigationOrbitPivot: () => {},
      update: () => {},
    } as unknown as CameraController
    const drag = { deltaX: 10, deltaY: 20, button: 0, active: true }
    const input = makeBaseInput({
      cameraCtrlRef: { current: ctrl },
      editNavigationModeRef: { current: true },
      rawWheelRef: { current: makeWheel({ deltaX: 1, deltaY: 2 }) },
      rawMouseDragRef: { current: drag as never },
      gizmoDraggingRef: { current: true },
    })
    runSceneFrame(input)
    expect(setOrbitDelta).toHaveBeenCalledWith(1, 2)
    // Drag accumulator still cleared even when ignored.
    expect(drag.deltaX).toBe(0)
    expect(drag.deltaY).toBe(0)
  })

  it('consumes touch-fed deltas through the same paths (1-finger orbit + 2-finger pinch)', () => {
    // The touch gesture layer (useTouchCameraGestures) accumulates into the exact
    // refs mouse/trackpad use: rawMouseDragRef deltas and rawWheelRef.pinchDelta.
    const setOrbitDelta = vi.fn()
    const zoomByLog = vi.fn()
    const ctrl = {
      getConfig: () => ({ control: 'free', mode: 'follow' }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      setOrbitDelta,
      zoomByLog,
      setEditNavigationOrbitPivot: () => {},
      update: () => {},
    } as unknown as CameraController
    const drag = { deltaX: 8, deltaY: -6 } as never
    const wheel = makeWheel({ pinchDelta: 25 })
    const input = makeBaseInput({
      cameraCtrlRef: { current: ctrl },
      editNavigationModeRef: { current: true },
      rawWheelRef: { current: wheel },
      rawMouseDragRef: { current: drag },
    })
    runSceneFrame(input)
    expect(setOrbitDelta).toHaveBeenCalledWith(8, -6)
    expect(zoomByLog).toHaveBeenCalledWith(wheelZoomLog(0, 25))
    // Both accumulators are consumed (reset) after the frame.
    expect((drag as { deltaX: number }).deltaX).toBe(0)
    expect(wheel.pinchDelta).toBe(0)
  })
})

describe('runSceneFrame — debug forces', () => {
  it('drops debug forces past their endTime and applies live ones', () => {
    const applyForce = vi.fn()
    const pw = {
      step: () => {},
      applyForce,
      getCollisions: () => [],
    } as unknown as PhysicsWorld
    const dbg = [
      { entityId: 'a', force: [1, 2, 3] as Vec3, endTime: 0.5 }, // expired
      { entityId: 'b', force: [4, 5, 6] as Vec3, endTime: 100 }, // live
    ]
    const input = makeBaseInput({
      timeRef: { current: 1 },
      physicsRef: { current: pw },
      runPhysics: true,
      activeDebugForcesRef: { current: dbg },
      registryRef: { current: null },
    })
    runSceneFrame(input)
    expect(applyForce).toHaveBeenCalledTimes(1)
    expect(applyForce).toHaveBeenCalledWith('b', 4, 5, 6)
    expect(dbg).toHaveLength(1)
    expect(dbg[0]?.entityId).toBe('b')
  })

  it('does not apply debug forces in edit-navigation mode (but still trims expired)', () => {
    const applyForce = vi.fn()
    const pw = {
      step: vi.fn(),
      applyForce,
      getCollisions: () => [],
    } as unknown as PhysicsWorld
    const dbg = [
      { entityId: 'a', force: [1, 2, 3] as Vec3, endTime: 0.5 }, // expired
      { entityId: 'b', force: [4, 5, 6] as Vec3, endTime: 100 }, // live but suppressed
    ]
    const input = makeBaseInput({
      timeRef: { current: 1 },
      physicsRef: { current: pw },
      runPhysics: true,
      activeDebugForcesRef: { current: dbg },
      editNavigationModeRef: { current: true },
    })
    runSceneFrame(input)
    expect(applyForce).not.toHaveBeenCalled()
    expect(dbg).toHaveLength(1)
    expect(dbg[0]?.entityId).toBe('b')
    // Physics step is skipped while in edit-nav (entire transformers/step block gated).
    expect((pw.step as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled()
  })
})

describe('runSceneFrame — screen-space culling', () => {
  const VIEWPORT_HEIGHT_PX = 900
  const TAN_HALF_FOV = Math.tan((55 * Math.PI) / 360)

  /** Camera at `distance` on +X looking at the origin, 55 deg vertical FOV, 900 px viewport. */
  function cullingCamera(distance: number): THREE.PerspectiveCamera {
    const cam = new THREE.PerspectiveCamera(55, VIEWPORT_HEIGHT_PX / 600, 0.1, 20000)
    cam.position.set(distance, 0, 0)
    cam.updateMatrixWorld()
    return cam
  }

  /** Renderer stub with a CSS canvas box; `info` is absent so the frame loop takes its guarded path. */
  function canvasRenderer(): THREE.WebGLRenderer {
    return {
      shadowMap: { enabled: false },
      domElement: { clientWidth: 600, clientHeight: VIEWPORT_HEIGHT_PX },
      render: vi.fn(),
    } as unknown as THREE.WebGLRenderer
  }

  /** Registry stub exposing the descriptor-shaped entry point. */
  function screenSpaceRegistry() {
    const apply = vi.fn()
    const clear = vi.fn()
    const reg = {
      get culledSleepingEntityIds() {
        return new Set<string>()
      },
      applyScreenSpaceCulling: apply,
      applyDistanceCulling: vi.fn(),
      clearDistanceCulling: clear,
    } as unknown as RenderItemRegistry
    return { reg, apply, clear }
  }

  /** Real registry with one 1 m box per entry, positioned on +X (no physics). */
  function realRegistry(positions: number[]): RenderItemRegistry {
    const loaded = positions.map((distance, index) => {
      const entity: Entity = {
        id: `box${index}`,
        bodyType: 'static',
        shape: { type: 'box', width: 1, height: 1, depth: 1 },
        position: [distance, 0, 0],
      }
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
      mesh.position.set(distance, 0, 0)
      return { entity, mesh }
    })
    return RenderItemRegistry.create(loaded, null)
  }

  it('clears culling when world.distanceCulling === false', () => {
    const { reg, apply, clear } = screenSpaceRegistry()
    const cam = cullingCamera(0)
    const input = makeBaseInput({
      registryRef: { current: reg },
      cam,
      rend: canvasRenderer(),
      worldRef: { current: makeWorld(false) },
    })
    runSceneFrame(input)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(apply).not.toHaveBeenCalled()
  })

  it('passes mobile render limits even when the world disables distance culling', () => {
    const { reg, apply, clear } = screenSpaceRegistry()
    const input = makeBaseInput({
      registryRef: { current: reg },
      cam: cullingCamera(0),
      rend: canvasRenderer(),
      worldRef: { current: makeWorld(false) },
      mobilePerformance: true,
    })
    runSceneFrame(input)
    expect(apply).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ maxDistance: Infinity, sleepCulled: false }),
      expect.any(Object),
      undefined,
      true,
    )
    expect(clear).not.toHaveBeenCalled()
    input.mobilePerformance = false
    runSceneFrame(input)
    expect(clear).toHaveBeenCalledTimes(1)
  })

  it('passes the main camera descriptor, the CSS viewport height and the default pixel rule', () => {
    const { reg, apply } = screenSpaceRegistry()
    const cam = cullingCamera(10)
    const input = makeBaseInput({
      registryRef: { current: reg },
      cam,
      rend: canvasRenderer(),
      worldRef: { current: makeWorld() },
    })
    runSceneFrame(input)

    expect(apply).toHaveBeenCalledTimes(1)
    const [cameras, settings, view] = apply.mock.calls[0]!
    expect(cameras).toHaveLength(1)
    expect(cameras[0].positionX).toBeCloseTo(10)
    expect(cameras[0].fovRadians).toBeCloseTo(THREE.MathUtils.degToRad(55))
    // CSS pixels of the element, not the drawing buffer.
    expect(cameras[0].viewportHeightPx).toBe(VIEWPORT_HEIGHT_PX)
    expect(view.viewportHeightPx).toBe(VIEWPORT_HEIGHT_PX)
    expect(view.fovRadians).toBeCloseTo(THREE.MathUtils.degToRad(55))
    // Engine defaults: 2000 m cap, 2 px size rule, 0.2 hysteresis, no legacy ratio.
    expect(settings.maxDistance).toBe(2000)
    expect(settings.minScreenPixels).toBe(2)
    expect(settings.legacyMinSizeDistanceRatio).toBeNull()
    expect(settings.hysteresisFraction).toBeCloseTo(0.2)
  })

  it('adds the rear-view camera descriptor once a mirror camera exists', () => {
    const { reg, apply } = screenSpaceRegistry()
    const cam = cullingCamera(0)
    const rearCam = new THREE.PerspectiveCamera(68, 5.2, 0.1, 20000)
    rearCam.position.set(-3, 0.4, 0)
    const input = makeBaseInput({
      registryRef: { current: reg },
      cam,
      rend: canvasRenderer(),
      showGameHud: true,
      rearViewCameraRef: { current: rearCam },
      worldRef: { current: makeWorld() },
    })
    runSceneFrame(input)

    const cameras = apply.mock.calls[0]![0]
    expect(cameras).toHaveLength(2)
    expect(cameras[1].positionX).toBeCloseTo(-3)
    expect(cameras[1].positionY).toBeCloseTo(0.4)
    expect(cameras[1].fovRadians).toBeCloseTo(THREE.MathUtils.degToRad(68))
    // Pane height in CSS px (32% of width / 5.2 aspect), far smaller than the canvas.
    expect(cameras[1].viewportHeightPx).toBeGreaterThan(0)
    expect(cameras[1].viewportHeightPx).toBeLessThan(VIEWPORT_HEIGHT_PX)
  })

  it('skips the rear-view descriptor on the first frame, without the HUD, or with the mirror off', () => {
    const rearCam = new THREE.PerspectiveCamera(68, 5.2, 0.1, 20000)
    const firstFrame = screenSpaceRegistry()
    runSceneFrame(
      makeBaseInput({
        registryRef: { current: firstFrame.reg },
        cam: cullingCamera(0),
        rend: canvasRenderer(),
        showGameHud: true,
        rearViewCameraRef: { current: null },
        worldRef: { current: makeWorld() },
      }),
    )
    expect(firstFrame.apply.mock.calls[0]![0]).toHaveLength(1)

    const hudOff = screenSpaceRegistry()
    runSceneFrame(
      makeBaseInput({
        registryRef: { current: hudOff.reg },
        cam: cullingCamera(0),
        rend: canvasRenderer(),
        showGameHud: false,
        rearViewCameraRef: { current: rearCam },
        worldRef: { current: makeWorld() },
      }),
    )
    expect(hudOff.apply.mock.calls[0]![0]).toHaveLength(1)

    const mirrorOff = screenSpaceRegistry()
    runSceneFrame({
      ...makeBaseInput({
        registryRef: { current: mirrorOff.reg },
        cam: cullingCamera(0),
        rend: canvasRenderer(),
        showGameHud: true,
        rearViewCameraRef: { current: rearCam },
        worldRef: { current: makeWorld() },
      }),
      showRearViewMirror: false,
    })
    expect(mirrorOff.apply.mock.calls[0]![0]).toHaveLength(1)
  })

  it('keeps a 1 m box at 60 m visible and culls one at 1200 m (end to end)', () => {
    const registry = realRegistry([0, 60, 1200])
    const input = makeBaseInput({
      registryRef: { current: registry },
      cam: cullingCamera(0),
      rend: canvasRenderer(),
      worldRef: { current: makeWorld() },
    })
    runSceneFrame(input)

    expect(registry.get('box0')!.distanceCulled).toBe(false)
    // Regression: the old 0.02 ratio rule hid this one (~25 px tall).
    expect(registry.get('box1')!.distanceCulled).toBe(false)
    expect(registry.get('box1')!.mesh.visible).toBe(true)
    expect(registry.get('box2')!.distanceCulled).toBe(true)
    expect(registry.get('box2')!.mesh.visible).toBe(false)
  })

  it('does not cull against a zero-height viewport', () => {
    const registry = realRegistry([1200])
    const input = makeBaseInput({
      registryRef: { current: registry },
      cam: cullingCamera(0),
      rend: {
        shadowMap: { enabled: false },
        domElement: { clientWidth: 600, clientHeight: 0 },
        render: vi.fn(),
      } as unknown as THREE.WebGLRenderer,
      worldRef: { current: makeWorld() },
    })
    runSceneFrame(input)
    expect(registry.get('box0')!.distanceCulled).toBe(false)
    expect(registry.get('box0')!.mesh.visible).toBe(true)
  })

  it('respects minScreenPixels: 0 (hard cap only) from the world document', () => {
    const registry = realRegistry([1200, 5000])
    const world = makeWorld()
    world.world.distanceCulling = {
      maxDistance: 2000,
      minSizeDistanceRatio: 0.02,
      minScreenPixels: 0,
    }
    runSceneFrame(
      makeBaseInput({
        registryRef: { current: registry },
        cam: cullingCamera(0),
        rend: canvasRenderer(),
        worldRef: { current: world },
      }),
    )
    expect(registry.get('box0')!.distanceCulled).toBe(false)
    expect(registry.get('box1')!.distanceCulled).toBe(true)
  })

  it('converts an authored legacy ratio with the real viewport and FOV', () => {
    const registry = realRegistry([200])
    const world = makeWorld()
    world.world.distanceCulling = { maxDistance: 2000, minSizeDistanceRatio: 0.02 }
    runSceneFrame(
      makeBaseInput({
        registryRef: { current: registry },
        cam: cullingCamera(0),
        rend: canvasRenderer(),
        worldRef: { current: world },
      }),
    )

    const resolved = resolveDistanceCullingSettings(world.world.distanceCulling)!
    expect(resolved.minScreenPixels).toBeNull()
    expect(resolved.legacyMinSizeDistanceRatio).toBeCloseTo(0.02)
    // The authored ratio, converted at this frame's viewport and FOV: 0.02 * 450 / tan(27.5 deg).
    const thresholdPx = minPixelsForLegacyRatio(
      0.02,
      VIEWPORT_HEIGHT_PX,
      THREE.MathUtils.degToRad(55),
    )
    expect(thresholdPx).toBeCloseTo(17.3, 1)
    expect(TAN_HALF_FOV).toBeCloseTo(0.5206, 3)
    // The 1 m box at 200 m covers ~7.5 px (sphere diameter 1.73 m), below the authored cut-off and
    // its 20% hysteresis band; the 2 px engine default would have kept it.
    expect(registry.get('box0')!.distanceCulled).toBe(true)
  })

  it('fills the render diagnostics for one frame and resets them per frame', () => {
    const registry = realRegistry([5, 1200])
    registry.get('box0')!.mesh.castShadow = true
    registry.get('box1')!.mesh.castShadow = true

    const info = {
      render: { calls: 0, triangles: 0 },
      memory: { geometries: 4 },
      autoReset: true,
      reset: vi.fn(() => {
        info.render.calls = 0
        info.render.triangles = 0
      }),
    }
    const rend = {
      shadowMap: { enabled: false },
      domElement: { clientWidth: 600, clientHeight: VIEWPORT_HEIGHT_PX },
      render: vi.fn(() => {
        // A real main pass adds one draw call per visible mesh.
        info.render.calls = 1
        info.render.triangles = 12
      }),
      info,
    } as unknown as THREE.WebGLRenderer

    const input = makeBaseInput({
      registryRef: { current: registry },
      cam: cullingCamera(0),
      rend,
      loadedScene: new THREE.Scene(),
      recordFrameTiming: true,
      worldRef: { current: makeWorld() },
    })
    runSceneFrame(input)

    const stats = input.frameTimingRef.current!.renderStats
    expect(stats.totalEntities).toBe(2)
    expect(stats.visibleEntities).toBe(1)
    expect(stats.culledDistance).toBe(1)
    expect(stats.shadowCasters).toBe(1)
    expect(stats.drawCalls).toBe(1)
    expect(stats.triangles).toBe(12)
    expect(stats.mainRenderMs).toBeGreaterThanOrEqual(0)
    expect(stats.rearViewDrawCalls).toBe(0)
    // Fields that stay 0 until their phases land.
    expect(stats.culledFrustum).toBe(0)
    expect(stats.lodNear).toBe(0)
    // Instancing has landed, but these fixtures build their geometry/material by hand instead of
    // going through the shared-asset cache, so nothing here is batchable: the visible box is a detail
    // mesh and no batch is opened.
    expect(stats.instancedEntities).toBe(0)
    expect(stats.instancedBatches).toBe(0)
    expect(stats.detailMeshes).toBe(1)
    // Counters describe one pass, not an accumulation across frames.
    expect(info.reset).toHaveBeenCalled()
    expect(stats.drawCalls).toBe(1)

    // Second frame: the bundle is reset, then re-filled with the new frame's numbers.
    registry.removeEntity('box1')
    runSceneFrame(input)
    const second = input.frameTimingRef.current!.renderStats
    expect(second.totalEntities).toBe(1)
    expect(second.culledDistance).toBe(0)
    expect(second.visibleEntities).toBe(1)
  })
})

describe('runSceneFrame — sky dome follow', () => {
  it('copies camera position into the sky dome each frame', () => {
    const cam = new THREE.PerspectiveCamera()
    cam.position.set(5, 10, -3)
    const dome = new THREE.Mesh()
    const input = makeBaseInput({
      cam,
      skyDomeRef: { current: dome },
    })
    runSceneFrame(input)
    expect(dome.position.x).toBe(5)
    expect(dome.position.y).toBe(10)
    expect(dome.position.z).toBe(-3)
  })

  it('does nothing when there is no sky dome', () => {
    const cam = new THREE.PerspectiveCamera()
    cam.position.set(5, 10, -3)
    const input = makeBaseInput({ cam, skyDomeRef: { current: null } })
    expect(() => runSceneFrame(input)).not.toThrow()
  })
})

describe('runSceneFrame — HUD diff threshold', () => {
  function hudCtrl(targetId: string): CameraController {
    return {
      getConfig: () => ({ control: 'free', mode: 'follow', target: targetId }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      setOrbitDelta: () => {},
      zoomByLog: () => {},
      setEditNavigationOrbitPivot: () => {},
      update: () => {},
    } as unknown as CameraController
  }

  function hudPhysics(speedMs: number): PhysicsWorld {
    return {
      step: () => {},
      getCollisions: () => [],
      getLinearVelocityInto: (_id: string, out: Vec3) => {
        out[0] = speedMs
        out[1] = 0
        out[2] = 0
        return true
      },
    } as unknown as PhysicsWorld
  }

  function hudReg(forwardX: number, wheelAngle: number): RenderItemRegistry {
    return {
      get culledSleepingEntityIds() {
        return new Set<string>()
      },
      applyDistanceCulling: () => {},
      clearDistanceCulling: () => {},
      getForwardVectorInto: (_id: string, out: Vec3) => {
        out[0] = forwardX
        out[1] = 0
        out[2] = 0
        return true
      },
      getCar2WheelAngle: () => wheelAngle,
    } as unknown as RenderItemRegistry
  }

  it('emits initial HUD value on the first frame', () => {
    const setHudDrive = vi.fn()
    const input = makeBaseInput({
      showGameHud: true,
      cameraCtrlRef: { current: hudCtrl('car-1') },
      physicsRef: { current: hudPhysics(12) },
      registryRef: { current: hudReg(1, 0.3) },
      lastHudDriveRef: { current: null },
      setHudDrive,
    })
    runSceneFrame(input)
    expect(setHudDrive).toHaveBeenCalledWith({ speedMs: 12, wheelAngle: 0.3 })
    expect(input.lastHudDriveRef.current).toEqual({ speedMs: 12, wheelAngle: 0.3 })
  })

  it('suppresses HUD update when speed and wheel changes are below epsilon', () => {
    const setHudDrive = vi.fn()
    const input = makeBaseInput({
      showGameHud: true,
      cameraCtrlRef: { current: hudCtrl('car-1') },
      physicsRef: { current: hudPhysics(12.01) }, // < 0.05 eps
      registryRef: { current: hudReg(1, 0.3001) }, // < 0.012 eps
      lastHudDriveRef: { current: { speedMs: 12, wheelAngle: 0.3 } },
      setHudDrive,
    })
    runSceneFrame(input)
    expect(setHudDrive).not.toHaveBeenCalled()
  })

  it('emits HUD update when speed change exceeds epsilon', () => {
    const setHudDrive = vi.fn()
    const input = makeBaseInput({
      showGameHud: true,
      cameraCtrlRef: { current: hudCtrl('car-1') },
      physicsRef: { current: hudPhysics(12.5) }, // 0.5 > 0.05 eps
      registryRef: { current: hudReg(1, 0.3) },
      lastHudDriveRef: { current: { speedMs: 12, wheelAngle: 0.3 } },
      setHudDrive,
    })
    runSceneFrame(input)
    expect(setHudDrive).toHaveBeenCalledWith({ speedMs: 12.5, wheelAngle: 0.3 })
  })
})

describe('runSceneFrame — editor pose throttling', () => {
  function navCtrl(): CameraController {
    return {
      getConfig: () => ({ control: 'free', mode: 'follow', target: '' }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      setOrbitDelta: () => {},
      zoomByLog: () => {},
      setEditNavigationOrbitPivot: () => {},
      update: () => {},
    } as unknown as CameraController
  }

  it('skips writing pose when interval since last write is below 0.35s', () => {
    const cam = new THREE.PerspectiveCamera()
    cam.position.set(1, 2, 3)
    const poseRef: { current: EditorFreePose | null } = { current: null }
    const input = makeBaseInput({
      cam,
      cameraCtrlRef: { current: navCtrl() },
      editorFreePoseRef: poseRef,
      timeRef: { current: 1.0 },
      lastEditorPoseWriteTimeRef: { current: 0.8 }, // delta = 0.2 + dt
    })
    runSceneFrame(input)
    expect(poseRef.current).toBeNull()
  })

  it('writes pose when interval reaches 0.35s', () => {
    const cam = new THREE.PerspectiveCamera()
    cam.position.set(7, 8, 9)
    const poseRef: { current: EditorFreePose | null } = { current: null }
    const input = makeBaseInput({
      cam,
      cameraCtrlRef: { current: navCtrl() },
      editorFreePoseRef: poseRef,
      timeRef: { current: 1.0 },
      lastEditorPoseWriteTimeRef: { current: 0.6 }, // delta = 0.4 + dt > 0.35
    })
    runSceneFrame(input)
    expect(poseRef.current).not.toBeNull()
    expect(poseRef.current!.position).toEqual([7, 8, 9])
    expect(input.lastEditorPoseWriteTimeRef.current).toBeCloseTo(1.0 + SCENE_FIXED_DT)
  })
})

describe('runSceneFrame — frame timing recording', () => {
  it('populates SceneFrameTiming when recordFrameTiming is true (with renderer info)', () => {
    const cam = new THREE.PerspectiveCamera()
    cam.position.set(0, 0, 0)
    const scene = new THREE.Scene()
    const rend = makeRenderer()
    const input = makeBaseInput({
      cam,
      rend,
      loadedScene: scene,
      recordFrameTiming: true,
    })
    runSceneFrame(input)
    const t = input.frameTimingRef.current
    expect(t).not.toBeNull()
    expect(t!.frameMs).toBeGreaterThanOrEqual(0)
    expect(t!.simulationSteps).toBe(1)
    expect(t!.renderCalls).toBe(7)
    expect(t!.renderTriangles).toBe(1234)
    expect(t!.geometries).toBe(9)
  })

  it('records renderMs as 0 when skipRender is true', () => {
    const cam = new THREE.PerspectiveCamera()
    const rend = makeRenderer()
    const input = makeBaseInput({
      cam,
      rend,
      loadedScene: new THREE.Scene(),
      recordFrameTiming: true,
      skipRender: true,
    })
    runSceneFrame(input)
    expect(input.frameTimingRef.current!.renderMs).toBe(0)
    expect(rend.render).not.toHaveBeenCalled()
  })

  it('does not count a render-only push as a simulation step', () => {
    const input = makeBaseInput({ recordFrameTiming: true, skipSimulation: true })
    runSceneFrame(input)
    expect(input.frameTimingRef.current!.simulationSteps).toBe(0)
  })

  it('does not allocate a SceneFrameTiming when recording is disabled', () => {
    const input = makeBaseInput({ frameTimingRef: { current: null } })
    runSceneFrame(input)
    expect(input.frameTimingRef.current).toBeNull()
  })
})

describe('runSceneFrame — physics error recovery', () => {
  let errSpy: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    errSpy.mockRestore()
  })

  it('catches physics step errors, logs once, and finishes timing without rethrowing', () => {
    const pw = {
      step: () => {
        throw new Error('boom')
      },
      applyForce: () => {},
      getCollisions: () => [],
    } as unknown as PhysicsWorld
    const reg = {
      get culledSleepingEntityIds() {
        return new Set<string>()
      },
      applyDistanceCulling: () => {},
      clearDistanceCulling: () => {},
      executeTransformers: () => {},
      setRawInputGetter: () => {},
      syncFromPhysics: () => {},
    } as unknown as RenderItemRegistry
    const input = makeBaseInput({
      physicsRef: { current: pw },
      runPhysics: true,
      registryRef: { current: reg },
      recordFrameTiming: true,
    })
    expect(() => runSceneFrame(input)).not.toThrow()
    expect(errSpy).toHaveBeenCalledTimes(1)
    expect(errSpy.mock.calls[0]![0]).toBe('Physics step error:')
    // Early-return path still runs `finishTiming` — frameMs populated.
    expect(input.frameTimingRef.current).not.toBeNull()
    expect(input.frameTimingRef.current!.frameMs).toBeGreaterThanOrEqual(0)
  })

  it('suppresses the physics error log when isCancelled (e.g. unmount)', () => {
    const pw = {
      step: () => {
        throw new Error('boom')
      },
      applyForce: () => {},
      getCollisions: () => [],
    } as unknown as PhysicsWorld
    const reg = {
      get culledSleepingEntityIds() {
        return new Set<string>()
      },
      applyDistanceCulling: () => {},
      clearDistanceCulling: () => {},
      executeTransformers: () => {},
      setRawInputGetter: () => {},
      syncFromPhysics: () => {},
    } as unknown as RenderItemRegistry
    let cancelled = false
    const input = makeBaseInput({
      physicsRef: { current: pw },
      runPhysics: true,
      registryRef: { current: reg },
      isCancelled: () => cancelled,
    })
    cancelled = true // simulate cancellation racing with the throw
    runSceneFrame(input)
    expect(errSpy).not.toHaveBeenCalled()
  })
})

describe('runSceneFrame — script collision and update gating', () => {
  it('times shadow sync, culling and instance sync separately from empty collisions', () => {
    let clock = 0
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock)
    try {
      const registry = {
        setRawInputGetter: () => {}, executeTransformers: () => {}, syncFromPhysics: () => {},
        syncShadowCasters: () => { clock += 2 },
        applyScreenSpaceCulling: () => { clock += 3 },
        syncInstanceBatches: () => { clock += 4 },
      } as unknown as RenderItemRegistry
      const physics = { step: () => {}, getCollisions: () => [] } as unknown as PhysicsWorld
      const runner = { runOnCollision: vi.fn(), runOnUpdate: () => { clock += 5 } } as unknown as ScriptRunner
      const input = makeBaseInput({
        recordFrameTiming: true, cam: new THREE.PerspectiveCamera(), loadedScene: new THREE.Scene(),
        registryRef: { current: registry }, physicsRef: { current: physics }, runPhysics: true,
        scriptRunnerRef: { current: runner }, runScripts: true,
        worldRef: { current: makeWorld({ maxDistance: 100 }) },
      })
      runSceneFrame(input)
      expect(input.frameTimingRef.current).toMatchObject({
        shadowSyncMs: 2, cullingMs: 3, instanceSyncMs: 4, scriptCollisionsMs: 0, scriptsOnUpdateMs: 5,
      })
    } finally {
      now.mockRestore()
    }
  })

  it('runs scripts.runOnUpdate but not collisions when there is no physics world', () => {
    const runOnUpdate = vi.fn()
    const runOnCollision = vi.fn()
    const runner = {
      runOnUpdate,
      runOnCollision,
    } as unknown as ScriptRunner
    const input = makeBaseInput({
      scriptRunnerRef: { current: runner },
      runScripts: true,
    })
    runSceneFrame(input)
    expect(runOnCollision).not.toHaveBeenCalled()
    expect(runOnUpdate).toHaveBeenCalledWith(SCENE_FIXED_DT, undefined)
  })

  it('skips runOnUpdate while in edit-navigation mode', () => {
    const runOnUpdate = vi.fn()
    const runner = { runOnUpdate, runOnCollision: () => {} } as unknown as ScriptRunner
    const input = makeBaseInput({
      scriptRunnerRef: { current: runner },
      runScripts: true,
      editNavigationModeRef: { current: true },
    })
    runSceneFrame(input)
    expect(runOnUpdate).not.toHaveBeenCalled()
  })

  it.each([
    { runPhysics: false },
    { skipSimulation: true },
    { editNavigationModeRef: { current: true } },
    { runScripts: false },
    { gameTesterPaused: true, skipSimulation: true },
  ])('does not fetch collisions when the browser gate is closed: %o', (gate) => {
    const getCollisions = vi.fn(() => [{ entityIdA: 'a', entityIdB: 'b' }])
    const runOnCollision = vi.fn()
    const physics = { step: () => {}, getCollisions } as unknown as PhysicsWorld
    const runner = { runOnCollision, runOnUpdate: vi.fn() } as unknown as ScriptRunner
    runSceneFrame(makeBaseInput({
      physicsRef: { current: physics }, runPhysics: true,
      scriptRunnerRef: { current: runner }, runScripts: true, ...gate,
    }))
    expect(getCollisions).not.toHaveBeenCalled()
    expect(runOnCollision).not.toHaveBeenCalled()
  })

  it('runs collisions both directions for each pair, with culledSleepingEntityIds passed through', () => {
    const runOnCollision = vi.fn()
    const runner = {
      runOnUpdate: () => {},
      runOnCollision,
    } as unknown as ScriptRunner
    const culled = new Set(['x'])
    const reg = {
      get culledSleepingEntityIds() {
        return culled
      },
      applyDistanceCulling: () => {},
      clearDistanceCulling: () => {},
      executeTransformers: () => {},
      setRawInputGetter: () => {},
      syncFromPhysics: () => {},
    } as unknown as RenderItemRegistry
    const pw = {
      step: () => {},
      applyForce: () => {},
      getCollisions: () => [{ entityIdA: 'a', entityIdB: 'b', impact: 0.42 }],
    } as unknown as PhysicsWorld
    const input = makeBaseInput({
      physicsRef: { current: pw },
      runPhysics: true,
      registryRef: { current: reg },
      scriptRunnerRef: { current: runner },
      runScripts: true,
    })
    runSceneFrame(input)
    expect(runOnCollision).toHaveBeenCalledTimes(2)
    expect(runOnCollision).toHaveBeenNthCalledWith(1, 'a', 'b', 0.42, culled)
    expect(runOnCollision).toHaveBeenNthCalledWith(2, 'b', 'a', 0.42, culled)
  })
})

describe('runSceneFrame — HUD rear-view mirror', () => {
  const W = 1000
  const H = 600

  function mirrorRenderer() {
    const render = vi.fn()
    const viewports: number[][] = []
    const renderer = {
      domElement: { clientWidth: W, clientHeight: H },
      shadowMap: { enabled: true, autoUpdate: true },
      render,
      setScissorTest: vi.fn(),
      setViewport: vi.fn((x: number, y: number, w: number, h: number) => viewports.push([x, y, w, h])),
      setScissor: vi.fn(),
    } as unknown as THREE.WebGLRenderer
    return { renderer, render, viewports }
  }

  function mirrorCtrl(targetId: string): CameraController {
    return {
      getConfig: () => ({ control: 'free', mode: 'follow', target: targetId }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      setOrbitDelta: () => {},
      zoomByLog: () => {},
      setEditNavigationOrbitPivot: () => {},
      update: () => {},
    } as unknown as CameraController
  }

  /** Car at the origin facing −Z with a 4 m long body. */
  function mirrorReg(): RenderItemRegistry {
    return {
      get culledSleepingEntityIds() {
        return new Set<string>()
      },
      applyDistanceCulling: () => {},
      clearDistanceCulling: () => {},
      getPosition: () => [0, 0, 0],
      getForwardVectorInto: (_id: string, out: Vec3) => {
        out[0] = 0
        out[1] = 0
        out[2] = -1
        return true
      },
      getCar2WheelAngle: () => 0,
      getWorldSize: () => 4,
    } as unknown as RenderItemRegistry
  }

  function mirrorInput() {
    const { renderer, render, viewports } = mirrorRenderer()
    const cam = new THREE.PerspectiveCamera(60, W / H, 0.1, 1000)
    cam.position.set(0, 4, -9)
    cam.lookAt(0, 1, 0)
    const scene = new THREE.Scene()
    const rearViewCameraRef = { current: null as THREE.PerspectiveCamera | null }
    const input = makeBaseInput({
      showGameHud: true,
      cam,
      rend: renderer,
      loadedScene: scene,
      cameraCtrlRef: { current: mirrorCtrl('car-1') },
      registryRef: { current: mirrorReg() },
      rearViewCameraRef,
    })
    return { input, render, viewports, scene, cam, rearViewCameraRef }
  }

  it('renders a second pass from behind the car into the HUD pane', () => {
    const { input, render, viewports, scene, cam, rearViewCameraRef } = mirrorInput()
    runSceneFrame(input)

    expect(render).toHaveBeenCalledTimes(2)
    expect(render).toHaveBeenNthCalledWith(1, scene, cam)
    const rearCam = rearViewCameraRef.current
    expect(rearCam).not.toBeNull()
    expect(render).toHaveBeenNthCalledWith(2, scene, rearCam)
    // Behind the 4 m body: 4/2 + 0.5 m clearance along −forward (+Z), lifted above the body centre.
    expect(rearCam!.position.z).toBeCloseTo(2.5)
    expect(rearCam!.position.y).toBeCloseTo(0.4)
    expect(rearCam!.position.x).toBeCloseTo(0)
    // Looks further away from the car, slightly down.
    const dir = rearCam!.getWorldDirection(new THREE.Vector3())
    expect(dir.z).toBeGreaterThan(0.9)
    expect(dir.y).toBeLessThan(0)
    // Viewport is the top-centre pane, in GL (bottom-left origin) coordinates.
    const pane = resolveRearViewPaneRect(W, H)
    expect(viewports[0]).toEqual([pane.x, H - pane.y - pane.height, pane.width, pane.height])
    // Restored to the full canvas for the next main pass.
    expect(viewports[1]).toEqual([0, 0, W, H])
  })

  it('reuses one mirror camera across frames', () => {
    const { input, rearViewCameraRef } = mirrorInput()
    runSceneFrame(input)
    const first = rearViewCameraRef.current
    runSceneFrame(input)
    expect(rearViewCameraRef.current).toBe(first)
  })

  it('draws nothing extra without the HUD or without a camera slot', () => {
    const hudOff = mirrorInput()
    runSceneFrame(makeBaseInput({ ...hudOff.input, showGameHud: false }))
    expect(hudOff.render).toHaveBeenCalledTimes(1)

    const mirrorOff = mirrorInput()
    runSceneFrame({ ...mirrorOff.input, showRearViewMirror: false })
    expect(mirrorOff.render).toHaveBeenCalledTimes(1)
    expect(mirrorOff.rearViewCameraRef.current).toBeNull()

    const noSlot = mirrorInput()
    runSceneFrame({ ...noSlot.input, rearViewCameraRef: undefined })
    expect(noSlot.render).toHaveBeenCalledTimes(1)
  })

  it('mirrors the drive camera when no body is followed', () => {
    const { input, render, cam, scene } = mirrorInput()
    input.cameraCtrlRef = { current: mirrorCtrl('') }
    cam.position.set(3, 5, 7)
    cam.lookAt(3, 5, 0)
    // The mock renderer does not refresh matrices the way `WebGLRenderer.render` does.
    cam.updateMatrixWorld()
    runSceneFrame(input)

    expect(render).toHaveBeenCalledTimes(2)
    const rearCam = (render.mock.calls[1]?.[1] ?? null) as THREE.PerspectiveCamera | null
    expect(rearCam).not.toBeNull()
    expect(rearCam!.position.toArray()).toEqual([3, 5, 7])
    const dir = rearCam!.getWorldDirection(new THREE.Vector3())
    // Drive camera looks −Z, so the mirror looks +Z.
    expect(dir.z).toBeGreaterThan(0.9)
    expect(render).toHaveBeenNthCalledWith(1, scene, cam)
  })
})

// -------------------------------------------------------------------------------------------------
// Instanced batching: the frame loop drives the registry's batch sync
// -------------------------------------------------------------------------------------------------

describe('runSceneFrame — instanced batching', () => {
  /** Registry stub with the optional instancing entry point, recording the call order. */
  function instancingRegistry(order: string[], sync = vi.fn()) {
    const reg = {
      get culledSleepingEntityIds() {
        return new Set<string>()
      },
      applyScreenSpaceCulling: () => order.push('cull'),
      applyDistanceCulling: vi.fn(),
      clearDistanceCulling: vi.fn(),
      syncInstanceBatches: (stats?: unknown) => {
        order.push('instancing')
        sync(stats)
      },
    } as unknown as RenderItemRegistry
    return { reg, sync }
  }

  it('calls syncInstanceBatches once per frame, after culling and before render', () => {
    const order: string[] = []
    const render = vi.fn(() => order.push('render'))
    const rend = {
      shadowMap: { enabled: false },
      domElement: { clientWidth: 600, clientHeight: 900 },
      render,
      info: { render: { calls: 0, triangles: 0 }, memory: { geometries: 0 }, reset: vi.fn() },
    } as unknown as THREE.WebGLRenderer
    const cam = new THREE.PerspectiveCamera(55, 1, 0.1, 20000)
    const { reg, sync } = instancingRegistry(order)

    runSceneFrame(
      makeBaseInput({
        registryRef: { current: reg },
        cam,
        rend,
        loadedScene: new THREE.Scene(),
        worldRef: { current: makeWorld({ maxDistance: 2000 }) },
      }),
    )

    expect(sync).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['cull', 'instancing', 'render'])
  })

  it('passes the frame of the stats bundle and leaves it undefined when timing is off', () => {
    const order: string[] = []
    const { reg, sync } = instancingRegistry(order)

    runSceneFrame(
      makeBaseInput({
        registryRef: { current: reg },
        cam: new THREE.PerspectiveCamera(),
        rend: null,
      }),
    )
    expect(sync).toHaveBeenCalledWith(undefined)
  })

  it('reports the instanced/detail split into the frame stats bundle', () => {
    const order: string[] = []
    const { reg } = instancingRegistry(order)
    const info = {
      render: { calls: 0, triangles: 0 },
      memory: { geometries: 0 },
      reset: vi.fn(),
    }
    const rend = {
      shadowMap: { enabled: false },
      domElement: { clientWidth: 600, clientHeight: 900 },
      render: vi.fn(),
      info,
    } as unknown as THREE.WebGLRenderer
    const input = makeBaseInput({
      registryRef: { current: reg },
      cam: new THREE.PerspectiveCamera(),
      rend,
      loadedScene: new THREE.Scene(),
      recordFrameTiming: true,
    })

    runSceneFrame(input)
    const first = input.frameTimingRef.current!.renderStats
    expect(order).toContain('instancing')
    // The stub never writes counters; the bundle is owned by the frame loop, so they stay zeroed.
    expect(first.instancedEntities).toBe(0)
    expect(first.detailMeshes).toBe(0)
  })

  it('runs the shadow-caster pass before culling and the batch sync', () => {
    const order: string[] = []
    const reg = {
      get culledSleepingEntityIds() {
        return new Set<string>()
      },
      applyScreenSpaceCulling: () => order.push('cull'),
      applyDistanceCulling: vi.fn(),
      clearDistanceCulling: vi.fn(),
      syncShadowCasters: () => order.push('shadow'),
      syncInstanceBatches: () => order.push('instancing'),
    } as unknown as RenderItemRegistry
    const render = vi.fn(() => order.push('render'))
    const rend = {
      shadowMap: { enabled: true },
      domElement: { clientWidth: 600, clientHeight: 900 },
      render,
      info: { render: { calls: 0, triangles: 0 }, memory: { geometries: 0 }, reset: vi.fn() },
    } as unknown as THREE.WebGLRenderer

    runSceneFrame(
      makeBaseInput({
        registryRef: { current: reg },
        cam: new THREE.PerspectiveCamera(55, 1, 0.1, 20000),
        rend,
        loadedScene: new THREE.Scene(),
        worldRef: { current: makeWorld({ maxDistance: 2000 }) },
      }),
    )

    // Caster flags first, so the culling pass counts `shadowCasters` for the frame it is drawing.
    expect(order).toEqual(['shadow', 'cull', 'instancing', 'render'])
  })

  it('keeps working for a registry without the instancing entry point', () => {
    const reg = {
      get culledSleepingEntityIds() {
        return new Set<string>()
      },
      applyDistanceCulling: vi.fn(),
      clearDistanceCulling: vi.fn(),
    } as unknown as RenderItemRegistry
    expect(() =>
      runSceneFrame(
        makeBaseInput({ registryRef: { current: reg }, worldRef: { current: makeWorld(false) } }),
      ),
    ).not.toThrow()
  })
})

describe('runSceneFrame — effect layer', () => {
  function makeEffects(order: string[] = []) {
    return {
      update: vi.fn((dt: number) => order.push(`update:${dt}`)),
      applyCamera: vi.fn(() => order.push('applyCamera')),
      beginRender: vi.fn(() => order.push('begin')),
      endRender: vi.fn(() => order.push('end')),
    }
  }

  it('advances the effect layer with the simulation step', () => {
    const effects = makeEffects()
    runSceneFrame(makeBaseInput({ effects }))
    expect(effects.update).toHaveBeenCalledTimes(1)
    expect(effects.update).toHaveBeenCalledWith(SCENE_FIXED_DT)
  })

  it('advances the effect layer with the variable dt on a render-only tick', () => {
    const effects = makeEffects()
    runSceneFrame(makeBaseInput({ effects, skipSimulation: true, variableFrameDt: 0.05 }))
    expect(effects.update).toHaveBeenCalledWith(0.05)
  })

  it('does not advance the effect layer once the session is cancelled', () => {
    const effects = makeEffects()
    runSceneFrame(makeBaseInput({ effects, isCancelled: () => true }))
    expect(effects.update).not.toHaveBeenCalled()
  })

  it('offers the camera after the controller has placed it and before the render', () => {
    const order: string[] = []
    const effects = makeEffects(order)
    const rend = makeRenderer()
    vi.mocked(rend.render).mockImplementation(() => {
      order.push('render')
    })
    const cam = new THREE.PerspectiveCamera()
    const ctrl = {
      getConfig: () => ({ control: 'free', mode: 'follow' }),
      setForceFreeFlyNavigation: () => {},
      setFreeFlyInput: () => {},
      setOrbitDelta: () => {},
      zoomByLog: () => {},
      setEditNavigationOrbitPivot: () => {},
      update: () => order.push('controller'),
    } as unknown as CameraController
    runSceneFrame(
      makeBaseInput({ effects, rend, cam, cameraCtrlRef: { current: ctrl }, loadedScene: new THREE.Scene() }),
    )
    expect(order).toEqual(['update:0.016666666666666666', 'controller', 'applyCamera', 'begin', 'render', 'end'])
  })

  it('reports a held drive key as a camera cancel request', () => {
    const effects = makeEffects()
    const cam = new THREE.PerspectiveCamera()
    runSceneFrame(
      makeBaseInput({
        effects,
        cam,
        rawKeyboardRef: { current: { ...makeKeyboard(), w: true } },
      }),
    )
    expect(effects.applyCamera).toHaveBeenCalledWith(cam, { cancelPressed: true })
  })

  it('reports no cancel request while the player is idle', () => {
    const effects = makeEffects()
    const cam = new THREE.PerspectiveCamera()
    runSceneFrame(makeBaseInput({ effects, cam }))
    expect(effects.applyCamera).toHaveBeenCalledWith(cam, { cancelPressed: false })
  })

  it('reports a HUD touch drive input as a camera cancel request', () => {
    const effects = makeEffects()
    const cam = new THREE.PerspectiveCamera()
    runSceneFrame(
      makeBaseInput({ effects, cam, touchDriveRef: { current: { drive: 1, steer: 0 } } }),
    )
    expect(sceneCameraCancelPressed, 'helper is exported for reuse').toBeTypeOf('function')
    expect(effects.applyCamera).toHaveBeenCalledWith(cam, { cancelPressed: true })
  })

  it('does not offer a camera when there is none to offer', () => {
    const effects = makeEffects()
    runSceneFrame(makeBaseInput({ effects, cam: null }))
    expect(effects.applyCamera).not.toHaveBeenCalled()
  })

  it('brackets the main render pass with the shake hooks', () => {
    const order: string[] = []
    const effects = makeEffects(order)
    const rend = makeRenderer()
    vi.mocked(rend.render).mockImplementation(() => {
      order.push('render')
    })
    const cam = new THREE.PerspectiveCamera()
    runSceneFrame(
      makeBaseInput({
        effects,
        rend,
        cam,
        loadedScene: new THREE.Scene(),
        beforeWebGlRender: () => order.push('before'),
      }),
    )
    expect(order).toEqual([
      'update:0.016666666666666666',
      'applyCamera',
      'before',
      'begin',
      'render',
      'end',
    ])
  })

  it('leaves the shake hooks alone when nothing renders', () => {
    const effects = makeEffects()
    runSceneFrame(
      makeBaseInput({ effects, rend: makeRenderer(), cam: new THREE.PerspectiveCamera() }),
    )
    expect(effects.beginRender).not.toHaveBeenCalled()
    expect(effects.endRender).not.toHaveBeenCalled()
  })
})

describe('game tester canvas capture hook', () => {
  it('runs after the rendered canvas, preserves the actual camera including temporary shake, and works while paused', () => {
    const events: string[] = []
    const canvas = document.createElement('canvas')
    const camera = new THREE.PerspectiveCamera()
    camera.position.x = 2
    const renderer = makeRenderer()
    Object.defineProperty(renderer, 'domElement', { value: canvas })
    vi.mocked(renderer.render).mockImplementation((_scene, renderedCamera) => {
      events.push('render')
      expect(renderedCamera.position.x).toBe(5)
    })
    const afterCanvasRender = vi.fn((renderedCanvas: HTMLCanvasElement, renderedCamera: THREE.PerspectiveCamera) => {
      events.push('capture')
      expect(renderedCanvas).toBe(canvas)
      expect(renderedCamera).not.toBe(camera)
      expect(renderedCamera.position.x).toBe(5)
      expect(camera.position.x).toBe(2)
    })
    const input = makeBaseInput({
      cam: camera, loadedScene: new THREE.Scene(), rend: renderer,
      skipSimulation: true, gameTesterPaused: true, preserveCamera: true,
      afterCanvasRender,
      effects: {
        update: () => {}, applyCamera: () => {},
        beginRender: cam => { cam.position.x = 5 },
        endRender: cam => { cam.position.x = 2 },
      },
      css2dRenderer: { render: () => { events.push('css-labels') } },
    })
    runSceneFrame(input)
    expect(events).toEqual(['render', 'capture', 'css-labels'])
    expect(afterCanvasRender).toHaveBeenCalledOnce()
    runSceneFrame({ ...input, skipRender: true })
    expect(afterCanvasRender).toHaveBeenCalledOnce()
  })
})

describe('runSceneFrame — render failure', () => {
  it.each(['render', 'camera clone'] as const)('restores the camera and stops later passes when %s fails', failure => {
    const error = new Error(failure)
    const camera = new THREE.PerspectiveCamera()
    camera.position.x = 2
    const renderer = makeRenderer()
    const afterCanvasRender = vi.fn()
    const labels = vi.fn()
    const rearViewCameraRef = { current: null as THREE.PerspectiveCamera | null }
    const endRender = vi.fn((cam: THREE.PerspectiveCamera) => { cam.position.x = 2 })
    if (failure === 'render') {
      vi.mocked(renderer.render).mockImplementation(() => { throw error })
    } else {
      vi.spyOn(camera, 'clone').mockImplementation(() => { throw error })
    }
    const input = makeBaseInput({
      cam: camera,
      rend: renderer,
      loadedScene: new THREE.Scene(),
      showGameHud: true,
      rearViewCameraRef,
      afterCanvasRender,
      css2dRenderer: { render: labels },
      effects: {
        update: () => {},
        applyCamera: () => {},
        beginRender: cam => { cam.position.x = 5 },
        endRender,
      },
    })

    expect(() => runSceneFrame(input)).toThrow(error)
    expect(endRender).toHaveBeenCalledOnce()
    expect(endRender).toHaveBeenCalledWith(camera)
    expect(camera.position.x).toBe(2)
    expect(rearViewCameraRef.current).toBeNull()
    expect(afterCanvasRender).not.toHaveBeenCalled()
    expect(labels).not.toHaveBeenCalled()
  })

  it('propagates a failed begin without ending or rendering the pass', () => {
    const error = new Error('begin')
    const renderer = makeRenderer()
    const endRender = vi.fn()
    const afterCanvasRender = vi.fn()
    const rearViewCameraRef = { current: null as THREE.PerspectiveCamera | null }
    const input = makeBaseInput({
      cam: new THREE.PerspectiveCamera(),
      rend: renderer,
      loadedScene: new THREE.Scene(),
      showGameHud: true,
      rearViewCameraRef,
      afterCanvasRender,
      effects: {
        update: () => {},
        applyCamera: () => {},
        beginRender: () => { throw error },
        endRender,
      },
    })

    expect(() => runSceneFrame(input)).toThrow(error)
    expect(endRender).not.toHaveBeenCalled()
    expect(renderer.render).not.toHaveBeenCalled()
    expect(rearViewCameraRef.current).toBeNull()
    expect(afterCanvasRender).not.toHaveBeenCalled()
  })
})
