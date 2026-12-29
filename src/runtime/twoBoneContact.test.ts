import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { solveTwoBoneContact } from './twoBoneContact'

describe('two bone contact', () => {
  it('reaches the ankle with the knee facing the pole', () => {
    const hip = new Vector3(0, 1, 0), ankle = new Vector3(0, 0.2, 0)
    const result = solveTwoBoneContact(hip, ankle, new Vector3(0, 0, 1), 0.5, 0.5)!
    expect(result.reachable).toBe(true)
    expect(result.joint.distanceTo(hip)).toBeCloseTo(0.5)
    expect(result.joint.distanceTo(ankle)).toBeCloseTo(0.5)
    expect(result.joint.z).toBeCloseTo(0.3)
    expect(result.end.distanceTo(ankle)).toBeCloseTo(0)
  })
  it('clamps unreachable targets and handles parallel poles', () => {
    const hip = new Vector3(), ankle = new Vector3(0, -3, 0)
    const result = solveTwoBoneContact(hip, ankle, new Vector3(0, -1, 0), 0.4, 0.4)!
    expect(result.reachable).toBe(false)
    expect(result.end.length()).toBeCloseTo(0.8, 5)
    expect(result.joint.length()).toBeCloseTo(0.4)
    expect(result.joint.distanceTo(result.end)).toBeCloseTo(0.4)
  })
  it('rejects invalid lengths', () => {
    expect(solveTwoBoneContact(new Vector3(), new Vector3(), new Vector3(), 0, 1)).toBeNull()
  })
})
