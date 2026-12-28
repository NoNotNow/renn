import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { advanceGaitPhase, solveTwoBoneKnee, wrapGaitPhase } from './explorerGaitMath'

describe('explorer gait phase', () => {
  it('reverses and wraps across cycle boundaries', () => {
    const forward = advanceGaitPhase(0.9, 0.6, 2)
    expect(wrapGaitPhase(forward)).toBeCloseTo(0.2)
    const reverse = advanceGaitPhase(forward, -0.6, 2)
    expect(reverse).toBeCloseTo(0.9)
    expect(wrapGaitPhase(-0.2)).toBeCloseTo(0.8)
  })
  it('holds phase when blocked or stride is invalid', () => {
    expect(advanceGaitPhase(0.3, 0, 2)).toBe(0.3)
    expect(advanceGaitPhase(0.3, 1, 0)).toBe(0.3)
  })
})

describe('two bone knee', () => {
  it('reaches the ankle with the knee facing the pole', () => {
    const hip = new Vector3(0, 1, 0), ankle = new Vector3(0, 0.2, 0)
    const result = solveTwoBoneKnee(hip, ankle, new Vector3(0, 0, 1), 0.5, 0.5)!
    expect(result.reachable).toBe(true)
    expect(result.knee.distanceTo(hip)).toBeCloseTo(0.5)
    expect(result.knee.distanceTo(ankle)).toBeCloseTo(0.5)
    expect(result.knee.z).toBeCloseTo(0.3)
    expect(result.ankle.distanceTo(ankle)).toBeCloseTo(0)
  })
  it('clamps unreachable targets and handles parallel poles', () => {
    const hip = new Vector3(), ankle = new Vector3(0, -3, 0)
    const result = solveTwoBoneKnee(hip, ankle, new Vector3(0, -1, 0), 0.4, 0.4)!
    expect(result.reachable).toBe(false)
    expect(result.ankle.length()).toBeCloseTo(0.8, 5)
    expect(result.knee.length()).toBeCloseTo(0.4)
    expect(result.knee.distanceTo(result.ankle)).toBeCloseTo(0.4)
  })
  it('rejects invalid lengths', () => {
    expect(solveTwoBoneKnee(new Vector3(), new Vector3(), new Vector3(), 0, 1)).toBeNull()
  })
})
