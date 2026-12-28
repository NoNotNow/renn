import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { ExplorerBodyMotion } from './explorerBodyMotion'

function makeExplorer(enabled = true) {
  const root = new THREE.Group()
  root.userData.characterRig = { explorerGait: enabled, forwardAxis: '+Z' }
  const hips = new THREE.Bone()
  hips.name = 'Explorer_Hips'
  root.add(hips)
  const role = (parent: THREE.Object3D, name: string) => {
    const node = new THREE.Bone()
    node.userData.characterRole = name
    parent.add(node)
    return node
  }
  const spine = role(hips, 'spine')
  const chest = role(spine, 'chest')
  const left = role(chest, 'leftUpperArm')
  const right = role(chest, 'rightUpperArm')
  return { hips, spine, chest, left, right, motion: ExplorerBodyMotion.create(root) }
}

describe('explorer steering pose', () => {
  it.each([
    [7.2, 2.4, 1], [7.2, -2.4, -1], [-3, 2.4, -1], [-3, -2.4, 1],
  ])('leans toward centripetal acceleration at speed %s and yaw rate %s', (speed, yawRate, side) => {
    const { chest, motion } = makeExplorer()
    for (let i = 0; i < 120; i++) {
      motion!.restoreBase()
      motion!.captureBase()
      motion!.advance({ lateralSpeed: 0, forwardSpeed: speed, yawRate }, 1 / 60)
    }
    // Measure the actual torso direction in world space, independently of Euler signs.
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(chest.getWorldQuaternion(new THREE.Quaternion()))
    expect(up.x * side).toBeGreaterThan(0.1)
    expect(up.x * side).toBeLessThan(0.2)
  })

  it('applies the bounded capture-derived steering pose without accumulating offsets', () => {
    const { spine, chest, left, right, motion } = makeExplorer()
    const base = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.08, 0.04, 0.02))
    spine.quaternion.copy(base)
    for (let i = 0; i < 120; i++) {
      motion!.restoreBase()
      motion!.captureBase()
      motion!.advance({ lateralSpeed: 3, forwardSpeed: 2, yawRate: 2.8 }, 1 / 60)
    }
    expect(spine.quaternion.angleTo(base)).toBeGreaterThan(0.07)
    expect(chest.quaternion.y).toBeLessThan(-0.04)
    expect(left.quaternion.angleTo(right.quaternion)).toBeGreaterThan(0.05)
    motion!.restoreBase()
    expect(spine.quaternion.angleTo(base)).toBeLessThan(1e-7)
    expect(chest.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-7)
  })

  it('reverses steering, settles to the authored pose and leaves straight gait unchanged', () => {
    const { spine, chest, motion } = makeExplorer()
    for (let i = 0; i < 120; i++) {
      motion!.restoreBase(); motion!.captureBase()
      motion!.advance({ lateralSpeed: -3, forwardSpeed: 0, yawRate: -2.8 }, 1 / 60)
    }
    expect(spine.quaternion.z).toBeGreaterThan(0)
    expect(chest.quaternion.y).toBeLessThan(0)
    motion!.reset()
    motion!.captureBase()
    motion!.advance({ lateralSpeed: 0, forwardSpeed: 7.2, yawRate: 0 }, 1 / 60)
    expect(spine.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-7)
    expect(chest.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-7)
  })

  it('requires an opted-in explorer rig', () => {
    expect(makeExplorer(false).motion).toBeNull()
    expect(ExplorerBodyMotion.create(new THREE.Group())).toBeNull()
  })
})
