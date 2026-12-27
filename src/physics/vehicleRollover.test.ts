import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity } from '@/types/world'

beforeAll(initRapier)

function add(world: PhysicsWorld, entity: Entity) {
  world.addEntity(entity, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
}

function upY(world: PhysicsWorld) {
  const rotation = world.getBody('car')!.rotation()
  return 1 - 2 * (rotation.x ** 2 + rotation.z ** 2)
}

function makeWedgedWorld() {
  const world = new PhysicsWorld([0, -100, 0])
  add(world, { id: 'floor', bodyType: 'static', friction: 1,
    shape: { type: 'box', width: 100, height: 1, depth: 100 }, position: [0, -0.5, 0] })
  for (const x of [-1.2, 1.2]) {
    add(world, { id: `wall${x}`, bodyType: 'static', friction: 1,
      shape: { type: 'box', width: 0.4, height: 10, depth: 20 }, position: [x, 4, 0] })
  }
  add(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12,
    friction: 70, angularDamping: 0.5, restitution: 0.05,
    shape: { type: 'box', width: 1.9, height: 0.8, depth: 3.9 },
    position: [0, 1.3, 0], rotation: [0, 0, 2.4] })
  return world
}

describe('vehicle rollover suspension', () => {
  it.each([0, 1])('rights a wedged coupe with throttle %s', throttle => {
    const world = makeWedgedWorld()
    try {
      world.setVehicleControl('car', { throttle, steering: 0, power: 1000 })
      let recovered = false
      for (let i = 0; i < 600; i++) {
        world.step(1 / 60)
        if (upY(world) > 0.9) { recovered = true; break }
      }
      expect(recovered).toBe(true)
    } finally { world.dispose() }
  })

  it('continues to drive upright with suspension', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      add(world, { id: 'floor', bodyType: 'static', shape: { type: 'box', width: 40, height: 1, depth: 80 }, position: [0, -0.5, 0] })
      add(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12,
        shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0] })
      for (let i = 0; i < 60; i++) world.step(1 / 60)
      world.setVehicleControl('car', { throttle: 1, steering: 0, power: 300 })
      for (let i = 0; i < 45; i++) world.step(1 / 60)
      expect(world.getBody('car')!.translation().z).toBeLessThan(-2)
      expect(upY(world)).toBeGreaterThan(0.9)
      expect(world.isVehicleGrounded('car')).toBe(true)
    } finally { world.dispose() }
  })
})
