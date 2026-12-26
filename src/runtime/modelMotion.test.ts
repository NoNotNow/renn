import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { ModelMotion } from './modelMotion'

describe('model look direction', () => {
  function makeModel() {
    const root = new THREE.Group()
    root.position.set(10, 0, 0)
    root.rotation.y = Math.PI / 2
    const head = new THREE.Group()
    head.name = 'Head'
    head.userData.rennMotion = { axis: [0, 1, 0], amplitude: 0.1, idleAmplitude: 0.05, idleHz: 1 }
    root.add(head)
    return { root, head, motion: new ModelMotion(root) }
  }

  it('immediately aims at a world target independently of the body and gait', () => {
    const { root, head, motion } = makeModel()
    const target = new THREE.Vector3(20, 5, -10)
    motion.setLookAt({ nodeName: 'Head', position: [target.x, target.y, target.z] })
    motion.advance(root.position, 1 / 60)
    const actual = head.getWorldDirection(new THREE.Vector3())
    const expected = target.clone().sub(head.getWorldPosition(new THREE.Vector3())).normalize()
    expect(actual.dot(expected)).toBeGreaterThan(0.99999)
    expect(root.rotation.y).toBeCloseTo(Math.PI / 2)
  })

  it('tracks a target behind the body and eases back after losing sight', () => {
    const { root, head, motion } = makeModel()
    const target = new THREE.Vector3(0, 0, 0)
    motion.setLookAt({ nodeName: 'Head', position: [target.x, target.y, target.z] })
    motion.advance(root.position, 1 / 60)
    expect(head.getWorldDirection(new THREE.Vector3()).dot(target.clone().sub(root.position).normalize())).toBeGreaterThan(0.99999)
    motion.setLookAt(undefined)
    for (let i = 0; i < 120; i++) motion.advance(root.position, 1 / 60)
    expect(head.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.06)
  })
})
