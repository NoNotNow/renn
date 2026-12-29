import { describe, expect, it, vi } from 'vitest'
import type { CollisionImpact } from './scriptCtx'
import { dispatchScriptCollisions } from './dispatchScriptCollisions'

describe('script collision dispatch', () => {
  it('dispatches each contact in both directions in order with the same impact and sleep set', () => {
    const runOnCollision = vi.fn()
    const impact: CollisionImpact = {
      totalForce: [1, 2, 3], totalForceMagnitude: 4, maxForceMagnitude: 3, maxForceDirection: [0, 1, 0],
    }
    const sleeping = new Set(['sleeping'])
    dispatchScriptCollisions(() => ({ runOnCollision }), [
      { entityIdA: 'a', entityIdB: 'b', impact },
      { entityIdA: 'sleeping', entityIdB: 'c' },
    ], sleeping)
    expect(runOnCollision.mock.calls).toEqual([
      ['a', 'b', impact, sleeping], ['b', 'a', impact, sleeping],
      ['sleeping', 'c', undefined, sleeping], ['c', 'sleeping', undefined, sleeping],
    ])
    expect(runOnCollision.mock.calls[0]?.[2]).toBe(impact)
    expect(runOnCollision.mock.calls[0]?.[3]).toBe(sleeping)
  })

  it('uses the current runner for each direction when a callback replaces it', () => {
    const second = { runOnCollision: vi.fn() }
    let current = second
    const first = { runOnCollision: vi.fn(() => { current = second }) }
    current = first
    dispatchScriptCollisions(() => current, [{ entityIdA: 'a', entityIdB: 'b' }])
    expect(first.runOnCollision).toHaveBeenCalledExactlyOnceWith('a', 'b', undefined, undefined)
    expect(second.runOnCollision).toHaveBeenCalledExactlyOnceWith('b', 'a', undefined, undefined)
  })

  it('does not dispatch anything for an empty contact list', () => {
    const runOnCollision = vi.fn()
    dispatchScriptCollisions(() => ({ runOnCollision }), [])
    expect(runOnCollision).not.toHaveBeenCalled()
  })
})
