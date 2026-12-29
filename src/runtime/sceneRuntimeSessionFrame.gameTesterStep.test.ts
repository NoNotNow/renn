import { afterEach, describe, expect, it } from 'vitest'
import { rebaseSceneFrameAccumulator, scheduleSceneRuntimeFrameLoop, type SceneRuntimeFrameLoopContext } from './sceneRuntimeSessionFrame'
import { advanceSemiFixedAccumulator } from './sceneFrameLoop'

/**
 * These tests drive the real `scheduleSceneRuntimeFrameLoop` with the real `runSceneFrame` (no mocks):
 * with no physics world, no registry and no camera the frame only advances the simulation clock and the
 * tick counter, which is exactly what the tester's **Schritt** and **Zeitlupe** must control.
 */

const FIXED_DT = 0.02

function createLoop(options: {
  paused: boolean
  speed?: number
  fixedDt?: number
}): {
  handles: Record<string, unknown>
  stepRequestRef: { current: number }
  timeRef: { current: number }
  tickRef: { current: number }
  frame: (rafTimeMs: number) => void
  dispose: () => void
} {
  let callback: FrameRequestCallback = () => {}
  const timeRef = { current: 0 }
  const tickRef = { current: 0 }
  const stepRequestRef = { current: 0 }
  const handles: Record<string, unknown> = {
    worldRef: { current: { entities: [], world: { simulation: { fixedDt: options.fixedDt ?? FIXED_DT, maxStepsPerFrame: 4, timeScale: 1 } } } },
    recordFrameStatsOverlayRef: { current: false },
    frameTimingRef: { current: null },
    frameRef: { current: 0 },
    runPhysicsRef: { current: true },
    runScriptsRef: { current: true },
    showGameHudRef: { current: false },
    playModeRef: { current: true },
    editNavigationModeRef: { current: false },
    timeRef,
    gameTesterTickRef: tickRef,
    gameTesterPausedRef: { current: options.paused },
    gameTesterRestoringRef: { current: false },
    gameTesterStepRequestRef: stepRequestRef,
    gameTesterNextTransformerFrameRef: { current: 1 },
    rawWheelRef: { current: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 } },
    rawKeyboardRef: { current: {} },
    freeFlyKeysRef: { current: null },
    rawMouseDragRef: { current: null },
    touchDriveRef: { current: null },
    orbitWheelRef: { current: { deltaX: 0, deltaY: 0, zoomLog: 0 } },
    gizmoDraggingRef: { current: false },
    gizmoModeRef: { current: 'translate' },
    selectedEntityIdsRef: { current: [] },
    editorFreePoseRef: { current: null },
    lastEditorPoseWriteTimeRef: { current: 0 },
    activeDebugForcesRef: { current: [] },
    lastHudDriveRef: { current: null },
    skyDomeRef: { current: null },
    physicsRef: { current: null },
    registryRef: { current: null },
    scriptRunnerRef: { current: null },
    cameraCtrlRef: { current: null },
    css2dRendererRef: { current: null },
    variableOverlayControllerRef: { current: null },
    coordinateOverlayControllerRef: { current: null },
    coordinateOverlayDisplayVidRef: { current: null },
  }
  if (options.speed !== undefined) handles.gameTesterSpeedRef = { current: options.speed }
  const ctx = {
    handles,
    requestAnimationFrame: (next: FrameRequestCallback) => {
      callback = next
      return 1
    },
    host: { setHudDrive: () => {} },
    isCancelled: () => false,
    cam: null,
    rend: null,
    loadedScene: null,
  } as unknown as SceneRuntimeFrameLoopContext
  const dispose = scheduleSceneRuntimeFrameLoop(ctx)
  let now = 0
  return {
    handles,
    stepRequestRef,
    timeRef,
    tickRef,
    frame: (rafTimeMs: number) => {
      now = rafTimeMs
      callback(now)
    },
    dispose,
  }
}

const disposers: Array<() => void> = []
afterEach(() => {
  while (disposers.length) disposers.pop()?.()
})

function loop(options: { paused: boolean; speed?: number; fixedDt?: number }) {
  const created = createLoop(options)
  disposers.push(created.dispose)
  return created
}

function setFixedDt(scene: ReturnType<typeof loop>, fixedDt: number): void {
  const worldRef = scene.handles.worldRef as { current: { world: { simulation: { fixedDt: number } } } }
  worldRef.current.world.simulation.fixedDt = fixedDt
}

describe('game tester Schritt and Zeitlupe in the frame loop', () => {
  it('keeps the transformer frame clock through pause and restore and advances it for queued steps', () => {
    const scene = loop({ paused: false })
    const next = scene.handles.gameTesterNextTransformerFrameRef as { current: number }
    const paused = scene.handles.gameTesterPausedRef as { current: boolean }
    const restoring = scene.handles.gameTesterRestoringRef as { current: boolean }
    scene.frame(0)
    scene.frame(1) // Running render frames count even without a physics step.
    expect(next.current).toBe(3)
    expect(scene.tickRef.current).toBe(0)
    paused.current = true
    for (let frame = 2; frame <= 10; frame++) scene.frame(frame)
    expect(next.current).toBe(3)
    next.current = 57 // A restored checkpoint owns the next frame index.
    scene.stepRequestRef.current = 2
    restoring.current = true
    scene.frame(11)
    expect(next.current).toBe(57)
    expect(scene.stepRequestRef.current).toBe(2)
    restoring.current = false
    scene.frame(12)
    expect(next.current).toBe(58)
    expect(scene.tickRef.current).toBe(1)
    scene.frame(13)
    expect(next.current).toBe(59)
    expect(scene.tickRef.current).toBe(2)
    scene.frame(14)
    expect(next.current).toBe(59)
    paused.current = false
    scene.frame(15)
    expect(next.current).toBe(60)
  })

  it('drops whole stale ticks while preserving fractional phase on a timestep change', () => {
    for (const [oldDt, newDt] of [[1 / 15, 1 / 240], [1 / 240, 1 / 15]]) {
      expect(rebaseSceneFrameAccumulator(oldDt! * 3.75, oldDt!, newDt!)).toBeCloseTo(newDt! * .75, 14)
      const unchanged = oldDt! * .37
      expect(rebaseSceneFrameAccumulator(unchanged, oldDt!, oldDt!)).toBe(unchanged)
    }
  })

  it('clears invalid timing values when rebasing', () => {
    for (const [accumulator, oldDt, newDt] of [
      [NaN, 1 / 60, 1 / 125], [Infinity, 1 / 60, 1 / 125], [-1, 1 / 60, 1 / 125],
      [.01, 0, 1 / 125], [.01, NaN, 1 / 125], [.01, 1 / 60, 0], [.01, 1 / 60, Infinity],
    ]) expect(rebaseSceneFrameAccumulator(accumulator!, oldDt!, newDt!)).toBe(0)
  })

  it('does not advance the tick or the clock while paused', () => {
    const scene = loop({ paused: true })
    scene.frame(0)
    for (let i = 1; i <= 30; i++) scene.frame(i * 20)
    expect(scene.tickRef.current).toBe(0)
    expect(scene.timeRef.current).toBe(0)
  })

  it('advances exactly three ticks and 3 x fixedDt for three clicks', () => {
    const scene = loop({ paused: true })
    scene.frame(0)
    let raf = 0
    for (let click = 0; click < 3; click++) {
      scene.stepRequestRef.current = 1
      raf += 20
      scene.frame(raf)
      // One queued step is consumed by the frame that runs it.
      expect(scene.stepRequestRef.current).toBe(0)
      // Paused frames between clicks must not move the simulation.
      raf += 20
      scene.frame(raf)
      expect(scene.tickRef.current).toBe(click + 1)
      expect(scene.timeRef.current).toBeCloseTo((click + 1) * FIXED_DT, 12)
    }
    expect(scene.tickRef.current).toBe(3)
    expect(scene.timeRef.current).toBeCloseTo(3 * FIXED_DT, 12)
    expect(3 * FIXED_DT).toBeCloseTo(0.06, 12)
  })

  it.each([1 / 15, 1 / 60, 1 / 125, 1 / 240])('consumes one queued click per frame at fixedDt=%s', (fixedDt) => {
    const scene = loop({ paused: true, speed: .1, fixedDt })
    scene.frame(0)
    scene.stepRequestRef.current = 12
    for (let frame = 1; frame <= 12; frame++) {
      scene.frame(frame * 16)
      expect(scene.tickRef.current).toBe(frame)
      expect(scene.stepRequestRef.current).toBe(12 - frame)
      expect(scene.timeRef.current).toBeCloseTo(frame * fixedDt, 12)
    }
    for (let frame = 13; frame <= 30; frame++) scene.frame(frame * 16)
    expect(scene.tickRef.current).toBe(12)
    expect(scene.timeRef.current).toBeCloseTo(12 * fixedDt, 12)
  })

  it('does not turn a stale accumulator into extra ticks after a timestep change', () => {
    const scene = loop({ paused: false, fixedDt: 1 / 15 })
    scene.frame(0)
    scene.frame(50) // A partial old tick remains in the accumulator.
    expect(scene.tickRef.current).toBe(0)
    setFixedDt(scene, 1 / 125)
    ;(scene.handles.gameTesterPausedRef as { current: boolean }).current = true
    scene.stepRequestRef.current = 3
    for (let frame = 1; frame <= 3; frame++) {
      scene.frame(50 + frame * 10)
      expect(scene.tickRef.current).toBe(frame)
      expect(scene.timeRef.current).toBeCloseTo(frame / 125, 12)
    }
    for (let frame = 4; frame <= 15; frame++) scene.frame(50 + frame * 10)
    expect(scene.tickRef.current).toBe(3)
    expect(scene.stepRequestRef.current).toBe(0)
    expect(scene.timeRef.current).toBeCloseTo(3 / 125, 12)
  })

  it.each([[1 / 15, 1 / 240], [1 / 240, 1 / 15]])(
    'preserves fractional phase when changing fixedDt from %s to %s', (oldDt, newDt) => {
      const scene = loop({ paused: false, fixedDt: oldDt })
      scene.frame(0)
      const initialMs = oldDt * .75 * 1000
      scene.frame(initialMs)
      expect(scene.tickRef.current).toBe(0)
      setFixedDt(scene, newDt)
      scene.frame(initialMs)
      // Old seconds cannot become a backlog of ticks at the new rate.
      expect(scene.tickRef.current).toBe(0)
      scene.frame(initialMs + newDt * 240)
      expect(scene.tickRef.current).toBe(0)
      scene.frame(initialMs + newDt * 260)
      expect(scene.tickRef.current).toBe(1)
      expect(scene.timeRef.current).toBeCloseTo(newDt, 12)
    },
  )

  it.each([[1 / 15, 1 / 240], [1 / 240, 1 / 15]])(
    'rebases while paused and steps once at the new rate from %s to %s', (oldDt, newDt) => {
      const scene = loop({ paused: false, fixedDt: oldDt })
      scene.frame(0)
      const initialMs = oldDt * .75 * 1000
      scene.frame(initialMs)
      ;(scene.handles.gameTesterPausedRef as { current: boolean }).current = true
      setFixedDt(scene, newDt)
      scene.frame(initialMs + 10)
      expect(scene.tickRef.current).toBe(0)
      scene.stepRequestRef.current = 2
      scene.frame(initialMs + 20)
      expect(scene.tickRef.current).toBe(1)
      scene.frame(initialMs + 30)
      expect(scene.tickRef.current).toBe(2)
      expect(scene.timeRef.current).toBeCloseTo(2 * newDt, 12)
      ;(scene.handles.gameTesterPausedRef as { current: boolean }).current = false
      scene.frame(initialMs + 30 + newDt * 240)
      expect(scene.tickRef.current).toBe(2)
      scene.frame(initialMs + 30 + newDt * 260)
      expect(scene.tickRef.current).toBe(3)
      expect(scene.timeRef.current).toBeCloseTo(3 * newDt, 12)
    },
  )

  it('keeps stable timestep behavior identical to the ordinary accumulator', () => {
    const fixedDt = 1 / 125
    const scene = loop({ paused: false, fixedDt })
    let accumulator = 0
    let ticks = 0
    let previousMs = 0
    scene.frame(0)
    for (let frame = 1; frame <= 200; frame++) {
      const ms = frame * 7
      const next = advanceSemiFixedAccumulator({ accumulator, elapsedSec: (ms - previousMs) / 1000, fixedDt, maxStepsPerFrame: 4 })
      accumulator = next.accumulator
      ticks += next.stepsToRun
      previousMs = ms
      scene.frame(ms)
      expect(scene.tickRef.current).toBe(ticks)
      expect(scene.timeRef.current).toBeCloseTo(ticks * fixedDt, 11)
    }
  })

  it('recovers after an invalid timestep without carrying a poisoned accumulator', () => {
    const scene = loop({ paused: false, fixedDt: 1 / 60 })
    scene.frame(0)
    scene.frame(4)
    setFixedDt(scene, NaN)
    scene.frame(8)
    expect(scene.tickRef.current).toBe(0)
    setFixedDt(scene, 1 / 125)
    scene.frame(8)
    expect(scene.tickRef.current).toBe(0)
    scene.frame(16.1)
    expect(scene.tickRef.current).toBe(1)
    expect(scene.timeRef.current).toBeCloseTo(1 / 125, 12)
  })

  it('keeps a queued step back while a snapshot restore owns the simulation', () => {
    const scene = loop({ paused: true })
    ;(scene.handles.gameTesterRestoringRef as { current: boolean }).current = true
    scene.frame(0)
    scene.stepRequestRef.current = 1
    scene.frame(20)
    expect(scene.tickRef.current).toBe(0)
    expect(scene.timeRef.current).toBe(0)
    // Once the restore finished, the queued tick runs and is consumed.
    ;(scene.handles.gameTesterRestoringRef as { current: boolean }).current = false
    scene.frame(40)
    expect(scene.tickRef.current).toBe(1)
    expect(scene.stepRequestRef.current).toBe(0)
  })

  it('ignores a queued step while the simulation is running', () => {
    const scene = loop({ paused: false, speed: 1 })
    scene.frame(0)
    scene.stepRequestRef.current = 1
    scene.frame(20)
    // One wall-clock step of 20 ms — the request must not add a second tick on top.
    expect(scene.tickRef.current).toBe(1)
    expect(scene.timeRef.current).toBeCloseTo(FIXED_DT, 12)
    expect(scene.stepRequestRef.current).toBe(1)
  })

  it('halves the simulated time at 0,5x for the same real time and leaves 1x untouched', () => {
    const run = (speed?: number): { ticks: number; seconds: number } => {
      const scene = loop({ paused: false, speed })
      scene.frame(0)
      for (let i = 1; i <= 100; i++) scene.frame(i * 20)
      return { ticks: scene.tickRef.current, seconds: scene.timeRef.current }
    }
    const at1x = run(1)
    const withoutRef = run(undefined)
    const atHalf = run(0.5)
    const atQuarter = run(0.25)

    // 100 real frames x 20 ms = 2 s of real time.
    expect(at1x.ticks).toBe(100)
    expect(at1x.seconds).toBeCloseTo(2, 10)
    // No speed ref at all (Builder, closed tester) must behave like 1x — byte for byte.
    expect(withoutRef).toEqual(at1x)
    // 0,5x = half the simulated time for the same real time, with the same fixedDt per tick.
    expect(atHalf.ticks).toBe(50)
    expect(atHalf.seconds).toBeCloseTo(1, 10)
    expect(atHalf.seconds).toBeCloseTo(at1x.seconds / 2, 10)
    expect(atQuarter.ticks).toBe(25)
    expect(atQuarter.seconds).toBeCloseTo(0.5, 10)
  })

  it('keeps the simulation frozen while paused even at 0,5x', () => {
    const scene = loop({ paused: true, speed: 0.5 })
    scene.frame(0)
    for (let i = 1; i <= 60; i++) scene.frame(i * 20)
    expect(scene.tickRef.current).toBe(0)
    expect(scene.timeRef.current).toBe(0)
  })
})
