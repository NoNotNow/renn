import { describe, expect, it } from 'vitest'
import {
  GAME_TESTER_SPEED_DEFAULT,
  GAME_TESTER_SPEED_FACTORS,
  advanceGameTesterSingleStep,
  advanceSemiFixedAccumulator,
  resolveGameTesterSpeedFactor,
  scaleGameTesterElapsed,
} from '@/runtime/sceneFrameLoop'
import { SIMULATION_FIXED_DT_MAX, SIMULATION_FIXED_DT_MIN } from '@/types/world'

const FIXED_DT = 1 / 60

/** The loop's own arithmetic, used as the reference for both features. */
function runFrames(input: {
  frames: number
  secondsPerFrame: number
  fixedDt?: number
  speed?: number
}): { steps: number; accumulator: number; simulatedSeconds: number } {
  const fixedDt = input.fixedDt ?? FIXED_DT
  let accumulator = 0
  let steps = 0
  for (let i = 0; i < input.frames; i++) {
    const elapsedSec = scaleGameTesterElapsed(input.secondsPerFrame, input.speed)
    const next = advanceSemiFixedAccumulator({ accumulator, elapsedSec, fixedDt, maxStepsPerFrame: 4 })
    accumulator = next.accumulator
    steps += next.stepsToRun
  }
  return { steps, accumulator, simulatedSeconds: steps * fixedDt }
}

describe('tester Zeitlupe factors', () => {
  it('offers 1x, 0,5x, 0,25x and 0,1x with 1x as the default', () => {
    expect(GAME_TESTER_SPEED_FACTORS).toEqual([1, 0.5, 0.25, 0.1])
    expect(GAME_TESTER_SPEED_DEFAULT).toBe(1)
  })

  it('never invents a speed: unknown or missing values fall back to 1x', () => {
    expect(resolveGameTesterSpeedFactor(undefined)).toBe(1)
    expect(resolveGameTesterSpeedFactor(null)).toBe(1)
    expect(resolveGameTesterSpeedFactor(Number.NaN)).toBe(1)
    expect(resolveGameTesterSpeedFactor(0)).toBe(1)
    expect(resolveGameTesterSpeedFactor(2)).toBe(1)
    expect(resolveGameTesterSpeedFactor(0.3)).toBe(1)
    expect(resolveGameTesterSpeedFactor(0.5)).toBe(0.5)
    expect(resolveGameTesterSpeedFactor(0.1)).toBe(0.1)
  })

  it('returns the elapsed time unchanged at 1x (also when the tester never set a speed)', () => {
    const elapsed = 0.0173
    expect(scaleGameTesterElapsed(elapsed, 1)).toBe(elapsed)
    expect(scaleGameTesterElapsed(elapsed, undefined)).toBe(elapsed)
    expect(scaleGameTesterElapsed(0, 0.25)).toBe(0)
  })

  it('scales simulated time per real second without touching fixedDt', () => {
    const realSeconds = 1
    const frames = 60
    const secondsPerFrame = realSeconds / frames
    const at1x = runFrames({ frames, secondsPerFrame, speed: 1 })
    const atHalf = runFrames({ frames, secondsPerFrame, speed: 0.5 })
    const atQuarter = runFrames({ frames, secondsPerFrame, speed: 0.25 })
    const atTenth = runFrames({ frames, secondsPerFrame, speed: 0.1 })

    expect(at1x.steps).toBe(60)
    expect(atHalf.steps).toBe(30)
    expect(atQuarter.steps).toBe(15)
    expect(atTenth.steps).toBe(6)
    // 0,5x = half the simulated time for the same real time; 1x = exactly one second.
    expect(at1x.simulatedSeconds).toBeCloseTo(1, 10)
    expect(atHalf.simulatedSeconds).toBeCloseTo(0.5, 10)
    expect(atQuarter.simulatedSeconds).toBeCloseTo(0.25, 10)
    // The step size itself is untouched, so physics sees the world's fixedDt at every speed.
    expect(atHalf.simulatedSeconds).toBeCloseTo(atHalf.steps * FIXED_DT, 12)
  })
})

describe('tester Schritt', () => {
  it('asks the accumulator for exactly one tick and keeps its remainder', () => {
    const first = advanceGameTesterSingleStep({ accumulator: 0, fixedDt: FIXED_DT, maxStepsPerFrame: 4 })
    expect(first.stepsToRun).toBe(1)
    expect(first.accumulator).toBe(0)

    const remainder = FIXED_DT * 0.4
    const fromRemainder = advanceGameTesterSingleStep({ accumulator: remainder, fixedDt: FIXED_DT, maxStepsPerFrame: 4 })
    expect(fromRemainder.stepsToRun).toBe(1)
    expect(fromRemainder.accumulator).toBeCloseTo(remainder, 15)
  })

  it('advances exactly three ticks for three clicks and never drifts the accumulator', () => {
    let accumulator = FIXED_DT * 0.7
    const start = accumulator
    let ticks = 0
    let simulatedSeconds = 0
    for (let click = 0; click < 3; click++) {
      const step = advanceGameTesterSingleStep({ accumulator, fixedDt: FIXED_DT, maxStepsPerFrame: 4 })
      accumulator = step.accumulator
      ticks += step.stepsToRun
      simulatedSeconds += step.stepsToRun * FIXED_DT
    }
    expect(ticks).toBe(3)
    expect(simulatedSeconds).toBeCloseTo(3 * FIXED_DT, 12)
    expect(accumulator).toBeCloseTo(start, 15)
  })

  it('clamps a stale remainder so one click is always exactly one tick', () => {
    const step = advanceGameTesterSingleStep({ accumulator: FIXED_DT * 3, fixedDt: FIXED_DT, maxStepsPerFrame: 4 })
    expect(step.stepsToRun).toBe(1)
  })

  it('reports no tick for unusable settings', () => {
    expect(advanceGameTesterSingleStep({ accumulator: 0, fixedDt: 0, maxStepsPerFrame: 4 }).stepsToRun).toBe(0)
    expect(advanceGameTesterSingleStep({ accumulator: 0, fixedDt: FIXED_DT, maxStepsPerFrame: 0 }).stepsToRun).toBe(0)
  })

  it('preserves the remainder exactly without floating-point accumulation', () => {
    const accumulator = FIXED_DT * 0.15
    expect(advanceGameTesterSingleStep({ accumulator, fixedDt: FIXED_DT, maxStepsPerFrame: 4 }))
      .toEqual({ accumulator, stepsToRun: 1 })
  })

  it.each([SIMULATION_FIXED_DT_MAX, 1 / 24, 1 / 30, 1 / 60, 1 / 120, 1 / 125, 1 / 144, SIMULATION_FIXED_DT_MIN])(
    'keeps one tick per click without remainder drift at fixedDt=%s', (fixedDt) => {
      for (const fraction of [0, .15, .7, .99999]) {
        const start = fixedDt * fraction
        let accumulator = start
        for (let click = 0; click < 1000; click++) {
          const step = advanceGameTesterSingleStep({ accumulator, fixedDt, maxStepsPerFrame: 4 })
          expect(step.stepsToRun).toBe(1)
          accumulator = step.accumulator
        }
        expect(accumulator).toBe(start)
      }
    },
  )

  it('bounds stale or invalid remainders without creating extra ticks', () => {
    const fixedDt = 1 / 125
    for (const accumulator of [fixedDt, fixedDt * 3, 10, -1, NaN, Infinity]) {
      const step = advanceGameTesterSingleStep({ accumulator, fixedDt, maxStepsPerFrame: 1 })
      expect(step.stepsToRun).toBe(1)
      expect(step.accumulator).toBeGreaterThanOrEqual(0)
      expect(step.accumulator).toBeLessThan(fixedDt)
      expect(advanceGameTesterSingleStep({ accumulator: step.accumulator, fixedDt, maxStepsPerFrame: 1 }))
        .toEqual({ accumulator: step.accumulator, stepsToRun: 1 })
    }
  })

  it('handles the full supported integer frequency range at the tick boundary', () => {
    for (let hz = 15; hz <= 240; hz++) {
      const fixedDt = 1 / hz
      for (const accumulator of [0, fixedDt * .9999999999999998, fixedDt, fixedDt * 3]) {
        const step = advanceGameTesterSingleStep({ accumulator, fixedDt, maxStepsPerFrame: 1 })
        expect(step.stepsToRun).toBe(1)
        expect(step.accumulator).toBeGreaterThanOrEqual(0)
        expect(step.accumulator).toBeLessThan(fixedDt)
        const paused = advanceSemiFixedAccumulator({ accumulator: step.accumulator, elapsedSec: 0, fixedDt, maxStepsPerFrame: 1 })
        expect(paused.stepsToRun).toBe(0)
      }
    }
  })

  it.each([
    [0, 4], [-1, 4], [NaN, 4], [Infinity, 4],
    [FIXED_DT, 0], [FIXED_DT, -1], [FIXED_DT, NaN], [FIXED_DT, Infinity],
  ])('does not step with invalid fixedDt=%s or maxSteps=%s', (fixedDt, maxStepsPerFrame) => {
    const accumulator = .001
    expect(advanceGameTesterSingleStep({ accumulator, fixedDt, maxStepsPerFrame }))
      .toEqual({ accumulator, stepsToRun: 0 })
  })
})
