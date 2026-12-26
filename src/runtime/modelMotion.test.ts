import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { ModelMotion } from './modelMotion'

describe('model look direction', () => {
  it('aims a named pivot in world space and eases back to its gait pose', () => {
    const root = new THREE.Group()
    root.position.set(10, 0, 0)
    root.rotation.y = Math.PI / 2
    const head = new THREE.Group()
    head.name = 'Head'
    head.userData.rennMotion = { axis: [0, 1, 0], amplitude: 0 }
    root.add(head)
    const motion = new ModelMotion(root)
    motion.setLookAt({ nodeName: 'Head', position: [20, 0, -10] })
    for (let i = 0; i < 60; i++) motion.advance(root.position, 1 / 60)
    const direction = new THREE.Vector3(0, 0, 1).applyQuaternion(head.quaternion)
    expect(direction.x).toBeGreaterThan(0.7)
    motion.setLookAt(undefined)
    for (let i = 0; i < 120; i++) motion.advance(root.position, 1 / 60)
    expect(head.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.001)
  })

  it('limits the pivot angle when the target is behind it', () => {
    const root = new THREE.Group()
    const head = new THREE.Group()
    head.name = 'Head'
    head.userData.rennMotion = { axis: [0, 1, 0], amplitude: 0 }
    root.add(head)
    const motion = new ModelMotion(root)
    motion.setLookAt({ nodeName: 'Head', position: [0, 0, -10] })
    for (let i = 0; i < 60; i++) motion.advance(root.position, 1 / 60)
    expect(head.quaternion.angleTo(new THREE.Quaternion())).toBeLessThanOrEqual(1.151)
  })
})
