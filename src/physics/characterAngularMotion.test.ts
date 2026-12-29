import { describe, expect, it } from 'vitest'
import { Euler, Quaternion, Vector3 } from 'three'
import { characterAngularVelocity, integrateCharacterRotation } from './characterAngularMotion'

describe('character angular motion', () => {
  it('recovers and integrates world-space rotation for tilted poses and equivalent quaternion signs', () => {
    const from = new Quaternion().setFromEuler(new Euler(0.3, -0.5, 0.2))
    const to = new Quaternion().setFromAxisAngle(new Vector3(1, 2, -1).normalize(), 0.08).multiply(from)
    const dt = 1 / 60
    const negative = { x: -to.x, y: -to.y, z: -to.z, w: -to.w }
    const velocity = characterAngularVelocity(from, to, dt)
    expect(characterAngularVelocity(from, negative, dt)).toEqual(velocity)
    const next = integrateCharacterRotation(from, velocity, dt)
    expect(new Quaternion(next.x, next.y, next.z, next.w).angleTo(to)).toBeLessThan(1e-7)
    const twice = integrateCharacterRotation(next, velocity, dt)
    expect(new Quaternion(next.x, next.y, next.z, next.w).angleTo(new Quaternion(twice.x, twice.y, twice.z, twice.w))).toBeCloseTo(0.08, 7)
  })

  it('does not spin for identical orientations or invalid time steps', () => {
    const q = new Quaternion()
    expect(characterAngularVelocity(q, q, 1 / 60)).toEqual({ x: 0, y: 0, z: 0 })
    expect(characterAngularVelocity(q, q, 0)).toEqual({ x: 0, y: 0, z: 0 })
  })
})
