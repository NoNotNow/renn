import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { ModelMotion } from './modelMotion'
import { readFile } from 'node:fs/promises'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

describe('model spin motion', () => {
  it('uses the animated model on moving maintenance guards', async () => {
    const world = JSON.parse(await readFile('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as {
      entities: { id: string; model?: string; bodyType?: string }[]
    }
    for (const id of ['foundry-maintenance-drone-west', 'foundry-maintenance-drone-east']) {
      expect(world.entities.find(entity => entity.id === id)).toMatchObject({
        model: 'global-maintenance-drone', bodyType: 'kinematic',
      })
    }
  })

  it('advances explicitly timed rotors at rest and during flight, and freezes when dormant', () => {
    const root = new THREE.Group()
    const rotors = [2, -2].map(cyclesPerSecond => {
      const rotor = new THREE.Group()
      rotor.userData.rennMotion = { mode: 'spin', axis: [0, 1, 0], cyclesPerSecond }
      root.add(rotor)
      return rotor
    })
    const motion = new ModelMotion(root)
    motion.advance(root.position, 0.125)
    const quarter = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
    const reverse = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2)
    expect(rotors[0]!.quaternion.angleTo(quarter)).toBeLessThan(1e-7)
    expect(rotors[1]!.quaternion.angleTo(reverse)).toBeLessThan(1e-7)
    root.position.y = 1
    motion.advance(root.position, 0.125)
    expect(rotors[0]!.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(Math.PI)
    motion.setFrozen(true)
    motion.advance(root.position, 1)
    motion.setFrozen(false)
    motion.advance(root.position, 0.125)
    expect(rotors[0]!.quaternion.angleTo(reverse)).toBeLessThan(1e-7)
  })

  it('loads four moving rotor meshes from the maintenance drone asset', async () => {
    const bytes = await readFile('public/exampleWorlds/self_hunt_rebuild/assets/robot-hover-drone.glb')
    const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    const root = gltf.scene
    const rotors = ['Rotor_-1_0', 'Rotor_-1_1', 'Rotor_1_0', 'Rotor_1_1'].map(name => {
      const node = root.getObjectByName(name)
      expect(node).toBeDefined()
      expect(node!.userData.rennMotion).toMatchObject({ mode: 'spin', axis: [0, 1, 0] })
      expect(node!.children.some(child => child instanceof THREE.Mesh)).toBe(true)
      return node!
    })
    const motion = new ModelMotion(root)
    const rest = rotors.map(node => node.quaternion.clone())
    motion.advance(root.position, 0.03125)
    rotors.forEach((node, i) => expect(node.quaternion.angleTo(rest[i]!)).toBeCloseTo(6 * 0.03125))
    const afterIdle = rotors.map(node => node.quaternion.clone())
    root.position.y += 1
    motion.advance(root.position, 0.03125)
    rotors.forEach((node, i) => expect(node.quaternion.angleTo(afterIdle[i]!)).toBeCloseTo(6 * 0.03125))
  })

  it('keeps ordinary spins driven by forward and reverse travel', () => {
    const root = new THREE.Group()
    const spin = new THREE.Group()
    spin.userData.rennMotion = { mode: 'spin', axis: [1, 0, 0], cyclesPerMeter: 0.5 }
    root.add(spin)
    const motion = new ModelMotion(root)
    for (let i = 0; i < 60; i++) motion.advance(root.position, 1 / 60)
    expect(spin.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0)
    root.position.z = -0.25
    motion.advance(root.position, 0.1)
    const forward = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 4)
    expect(spin.quaternion.angleTo(forward)).toBeLessThan(1e-7)
    for (let i = 0; i < 60; i++) motion.advance(root.position, 1 / 60)
    expect(spin.quaternion.angleTo(forward)).toBeLessThan(1e-7)
    root.position.z = 0
    motion.advance(root.position, 0.1)
    expect(spin.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-7)
  })
})
