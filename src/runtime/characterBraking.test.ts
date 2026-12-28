import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { CharacterBraking } from './characterBraking'

function createRig(axis = '+Z') {
  const root = new THREE.Group()
  root.userData.characterRig = { forwardAxis: axis, brakingLean: true }
  const spine = new THREE.Bone()
  const chest = new THREE.Bone()
  spine.userData.characterRole = 'spine'
  chest.userData.characterRole = 'chest'
  root.add(spine)
  spine.add(chest)
  const arm = new THREE.Bone()
  arm.userData.characterRole = 'leftUpperArm'
  chest.add(arm)
  return { root, spine, chest, arm, braking: CharacterBraking.create(root)! }
}

describe('character braking lean', () => {
  it('leans briefly after an abrupt running stop and recovers without drift', () => {
    const { spine, chest, arm, braking } = createRig()
    const base = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.08, 0.1, 0))
    spine.quaternion.copy(base)
    braking.captureBase()
    braking.reset(12)
    for (let i = 0; i < 12; i++) {
      braking.restoreBase()
      braking.captureBase()
      braking.advance(0, 1 / 60)
    }
    expect(spine.quaternion.angleTo(base)).toBeGreaterThan(0.07)
    expect(chest.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.03)
    expect(arm.quaternion.x).toBeLessThan(0)
    for (let i = 0; i < 180; i++) {
      braking.restoreBase()
      braking.captureBase()
      braking.advance(0, 1 / 60)
    }
    expect(spine.quaternion.angleTo(base)).toBeLessThan(0.0001)
    expect(chest.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.0001)
    expect(arm.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.0001)
  })

  it('does not stumble at walking speed and respects the forward axis', () => {
    const walk = createRig()
    walk.braking.reset(2)
    walk.braking.advance(0, 1 / 60)
    expect(walk.spine.quaternion.angleTo(new THREE.Quaternion())).toBe(0)
    const reverse = createRig('-Z')
    reverse.braking.reset(12)
    reverse.braking.advance(0, 0.1)
    expect(reverse.spine.quaternion.x).toBeLessThan(0)
  })

  it('leaves untagged rigs alone', () => {
    expect(CharacterBraking.create(new THREE.Group())).toBeNull()
  })
})
