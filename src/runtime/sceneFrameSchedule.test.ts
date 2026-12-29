import { describe, expect, it } from 'vitest'
import { scheduleSceneFrame } from './sceneFrameSchedule'

const initial = { accumulator: 0, previousFixedDt: null, nextTransformerFrameIndex: 1 }
const settings = {
  fixedDt: 0.02,
  maxStepsPerFrame: 4,
  timeScale: 1,
  rawElapsed: 0,
  paused: false,
  restoring: false,
  stepRequests: 0,
  speed: undefined,
}

describe('scene frame scheduling', () => {
  it('counts running animation frames even when no physics tick is due', () => {
    const first = scheduleSceneFrame(initial, settings)
    expect(first.transformerFrameIndex).toBe(1)
    expect(first.writeNextTransformerFrameIndex).toBe(2)
    expect(first.plans).toEqual([{
      fixedDt: 0, skipSimulation: true, variableFrameDt: 0,
      skipRender: false, renderInterpolationAlpha: 0,
    }])
    const second = scheduleSceneFrame(first.state, { ...settings, rawElapsed: 0.005 })
    expect(second.transformerFrameIndex).toBe(2)
    expect(second.writeNextTransformerFrameIndex).toBe(3)
    expect(second.plans[0]).toMatchObject({
      skipSimulation: true, skipRender: false, variableFrameDt: 0.005,
      renderInterpolationAlpha: 0.25,
    })
  })

  it('shares one frame index across catch-up ticks and renders only the final tick', () => {
    const result = scheduleSceneFrame(initial, { ...settings, rawElapsed: 0.07 })
    expect(result.transformerFrameIndex).toBe(1)
    expect(result.writeNextTransformerFrameIndex).toBe(2)
    expect(result.plans).toHaveLength(3)
    expect(result.plans.map(plan => plan.skipRender)).toEqual([true, true, false])
    expect(result.plans.map(plan => plan.skipSimulation)).toEqual([false, false, false])
    expect(result.plans.map(plan => plan.fixedDt)).toEqual([0.02, 0.02, 0.02])
    expect(result.plans[2]?.renderInterpolationAlpha).toBeCloseTo(0.5)
    expect(result.state.accumulator).toBeCloseTo(0.01)
  })

  it('holds the frame index and queued step during restore, then consumes one step per frame', () => {
    const state = { accumulator: 0.005, previousFixedDt: 0.02, nextTransformerFrameIndex: 7 }
    const restored = scheduleSceneFrame(state, {
      ...settings, paused: true, restoring: true, stepRequests: 2, rawElapsed: 1,
      transformerFrameIndex: 57,
    })
    expect(restored).toMatchObject({
      transformerFrameIndex: 57, writeNextTransformerFrameIndex: null,
      paused: true, pausedFrame: true, consumeStepRequest: false,
    })
    expect(restored.plans).toHaveLength(1)
    expect(restored.plans[0]).toMatchObject({ skipSimulation: true, skipRender: false })
    expect(restored.state.accumulator).toBe(0.005)
    const stepped = scheduleSceneFrame(restored.state, {
      ...settings, paused: true, stepRequests: 2, rawElapsed: 1, transformerFrameIndex: 57,
    })
    expect(stepped).toMatchObject({
      transformerFrameIndex: 57, writeNextTransformerFrameIndex: 58,
      paused: true, pausedFrame: false, consumeStepRequest: true,
    })
    expect(stepped.plans).toHaveLength(1)
    expect(stepped.plans[0]).toMatchObject({ fixedDt: 0.02, skipSimulation: false, skipRender: false })
    expect(stepped.state.accumulator).toBe(0.005)
  })

  it('ignores queued steps during normal running and scales elapsed time without changing fixed dt', () => {
    const result = scheduleSceneFrame(initial, {
      ...settings, rawElapsed: 0.08, timeScale: 2, speed: 0.5, stepRequests: 3,
    })
    expect(result.consumeStepRequest).toBe(false)
    expect(result.plans).toHaveLength(4)
    expect(result.plans.every(plan => plan.fixedDt === 0.02)).toBe(true)
  })

  it('rebases the fractional phase before planning a frame at a new timestep', () => {
    const state = { accumulator: 0.015, previousFixedDt: 0.02, nextTransformerFrameIndex: 3 }
    const result = scheduleSceneFrame(state, { ...settings, fixedDt: 0.01 })
    expect(result.state.accumulator).toBeCloseTo(0.0075)
    expect(result.plans).toHaveLength(1)
    expect(result.plans[0]).toMatchObject({ skipSimulation: true })
    expect(result.plans[0]?.renderInterpolationAlpha).toBeCloseTo(0.75)
  })
})
