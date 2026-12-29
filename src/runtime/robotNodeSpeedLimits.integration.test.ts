import { readFileSync } from 'node:fs'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { ModelMotion } from './modelMotion'

describe('robot node speed limits', () => {
  it.each([
    ['foundry-sentinel', ['Waist', 'R_Shoulder', 'R_Elbow']],
    ['tracked-hauler', ['Turret', 'Arm', 'Wheel_1_0', 'Tread_1_0']],
    ['maintenance-drone', ['Rotor_1_0', 'Rotor_-1_0']],
  ])('limits local motion on %s', async (asset, names) => {
    const bytes = readFileSync('public/global/characters/' + asset + '.glb')
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    const nodes = names.map(name => {
      const node = scene.getObjectByName(name)
      expect(node, name).toBeDefined()
      return node!
    })
    const motion = new ModelMotion(scene)
    let previous = nodes.map(node => ({ q: node.quaternion.clone(), p: node.position.clone() }))
    let moved = false
    for (let frame = 0; frame < 180; frame++) {
      scene.position.z -= .1
      motion.setJoints({ nodeName: names[0]!, pitch: 2, yaw: 2 })
      motion.advance(scene.position, 1 / 60)
      nodes.forEach((node, i) => {
        const angle = node.quaternion.angleTo(previous[i]!.q)
        expect(angle).toBeLessThanOrEqual(6 / 60 + 1e-5)
        expect(node.position.distanceTo(previous[i]!.p)).toBeLessThanOrEqual(3 / 60 + 1e-6)
        if (angle > .001) moved = true
      })
      previous = nodes.map(node => ({ q: node.quaternion.clone(), p: node.position.clone() }))
    }
    expect(moved).toBe(true)
  })
})
