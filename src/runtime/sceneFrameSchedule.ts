import {
  advanceSemiFixedAccumulator,
  advanceGameTesterSingleStep,
  planSemiFixedPushFrames,
  scaleGameTesterElapsed,
} from '@/runtime/sceneFrameLoop'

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

export interface SceneFrameScheduleState {
  accumulator: number
  previousFixedDt: number | null
  nextTransformerFrameIndex: number
}

export interface SceneFrameScheduleInput {
  fixedDt: number
  maxStepsPerFrame: number
  timeScale: number
  rawElapsed: number
  paused: boolean
  restoring: boolean
  stepRequests: number
  speed: number | null | undefined
  transformerFrameIndex?: number
}

/** Plan one RAF without mutating refs. Consume the queued request after executing the plans. */
export function scheduleSceneFrame(state: SceneFrameScheduleState, input: SceneFrameScheduleInput) {
  const { fixedDt, maxStepsPerFrame, timeScale, rawElapsed } = input
  const accumulator = state.previousFixedDt !== null && state.previousFixedDt !== fixedDt
    ? rebaseSceneFrameAccumulator(state.accumulator, state.previousFixedDt, fixedDt)
    : state.accumulator
  const paused = input.paused || input.restoring
  const stepRequested = paused && !input.restoring && input.stepRequests > 0
  const transformerFrameIndex = input.transformerFrameIndex ?? state.nextTransformerFrameIndex
  const advanceIndex = !paused || stepRequested
  const nextTransformerFrameIndex = advanceIndex ? transformerFrameIndex + 1 : state.nextTransformerFrameIndex
  const elapsedSec = paused
    ? stepRequested ? fixedDt : 0
    : scaleGameTesterElapsed(rawElapsed * timeScale, input.speed)
  const { accumulator: nextAccumulator, stepsToRun } = stepRequested
    ? advanceGameTesterSingleStep({ accumulator, fixedDt, maxStepsPerFrame })
    : advanceSemiFixedAccumulator({ accumulator, elapsedSec, fixedDt, maxStepsPerFrame })
  const clampedElapsed = Math.min(Math.max(0, elapsedSec), maxStepsPerFrame * fixedDt)
  return {
    state: { accumulator: nextAccumulator, previousFixedDt: fixedDt, nextTransformerFrameIndex },
    transformerFrameIndex,
    writeNextTransformerFrameIndex: advanceIndex ? nextTransformerFrameIndex : null,
    paused,
    pausedFrame: paused && !stepRequested,
    consumeStepRequest: stepRequested,
    plans: planSemiFixedPushFrames({ stepsToRun, fixedDt, simAccumulator: nextAccumulator, clampedElapsed }),
  }
}
