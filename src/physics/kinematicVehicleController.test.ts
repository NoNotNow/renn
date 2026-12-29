import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'

beforeAll(async () => { await initRapier() })

describe('kinematic vehicle controller', () => {
  it('limits yaw rate and rejects sideways translation', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    try {
      world.addEntity({ id: 'ground', bodyType: 'static', position: [0, -0.5, 0],
        shape: { type: 'box', width: 20, height: 1, depth: 20 } }, mesh)
      world.addEntity({
        id: 'vehicle', bodyType: 'kinematic', position: [0, 0.51, 0],
        shape: { type: 'box', width: 1, height: 1, depth: 2 },
        kinematicVehicleController: { maxTurnRate: Math.PI / 2 },
      }, mesh)
      for (let i = 0; i < 10; i++) world.step(1 / 60)
      world.setNextKinematicPose('vehicle', 5, 0.51, 0, [0, Math.PI / 2, 0])
      world.step(1 / 60)
      const body = world.getBody('vehicle')!
      expect(body.rotation().y).toBeCloseTo(Math.sin(Math.PI / 240), 4)
      expect(body.translation().x).toBeLessThan(0.01)
    } finally { world.dispose(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose() }
  })

  it('uses the shared collision solver for vehicle travel', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    try {
      world.addEntity({ id: 'ground', bodyType: 'static', position: [0, -0.5, 0],
        shape: { type: 'box', width: 20, height: 1, depth: 20 } }, mesh)
      world.addEntity({ id: 'wall', position: [0, 1, -3], shape: { type: 'box', width: 8, height: 4, depth: 1 } }, mesh)
      world.addEntity({
        id: 'vehicle', bodyType: 'kinematic', position: [0, 0.51, 0],
        shape: { type: 'box', width: 1, height: 1, depth: 2 }, kinematicVehicleController: {},
      }, mesh)
      for (let i = 0; i < 10; i++) world.step(1 / 60)
      world.setNextKinematicPose('vehicle', 0, 0.51, -5, [0, 0, 0])
      world.step(1 / 60)
      expect(world.getBody('vehicle')!.translation().z).toBeGreaterThan(-1.51)
      expect(world.getBody('vehicle')!.translation().z).toBeLessThan(-1.4)
    } finally { world.dispose(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose() }
  })
})
