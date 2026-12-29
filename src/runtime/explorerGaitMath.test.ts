import { describe, expect, it } from 'vitest'
import { advanceGaitPhase, wrapGaitPhase } from './explorerGaitMath'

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
