import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity } from '@/types/world'

beforeAll(initRapier)

function addBox(world: PhysicsWorld, entity: Entity) {
  world.addEntity(entity, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
}

function drive(carFriction: number, groundFriction: number) {
  const world = new PhysicsWorld([0, -9.81, 0])
  try {
    addBox(world, { id: 'ground', bodyType: 'static', friction: groundFriction,
      shape: { type: 'box', width: 100, height: 1, depth: 200 }, position: [0, -0.5, 0] })
    addBox(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, friction: carFriction, mass: 12,
      shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0] })
    for (let i = 0; i < 90; i++) world.step(1 / 60)
    const start = world.getBody('car')!.translation().z
    world.setVehicleControl('car', { throttle: 1, steering: 0, power: 300 })
    for (let i = 0; i < 60; i++) world.step(1 / 60)
    return Math.abs(world.getBody('car')!.translation().z - start)
  } finally {
    world.dispose()
  }
}

describe('vehicle contact friction', () => {
  it('uses the car friction for wheel traction', () => {
    expect(drive(0, 1)).toBeLessThan(drive(1, 1) * 0.25)
  })

  it('uses the surface friction for wheel traction', () => {
    expect(drive(1, 0)).toBeLessThan(drive(1, 1) * 0.25)
  })

  it('increases traction as friction increases', () => {
    expect(drive(0.1, 1)).toBeLessThan(drive(1, 1) * 0.8)
  })

  it('applies live friction edits to wheel traction', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      addBox(world, { id: 'ground', bodyType: 'static', friction: 1,
        shape: { type: 'box', width: 100, height: 1, depth: 200 }, position: [0, -0.5, 0] })
      addBox(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, friction: 0, mass: 12,
        shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0] })
      for (let i = 0; i < 90; i++) world.step(1 / 60)
      world.setFriction('car', 1)
      world.setVehicleControl('car', { throttle: 1, steering: 0, power: 300 })
      for (let i = 0; i < 60; i++) world.step(1 / 60)
      expect(Math.abs(world.getBody('car')!.translation().z)).toBeGreaterThan(3)
    } finally {
      world.dispose()
    }
  })

  it('resists sideways sliding when tires have friction', () => {
    function sideways(friction: number) {
      const world = new PhysicsWorld([0, -9.81, 0])
      try {
        addBox(world, { id: 'ground', bodyType: 'static', friction: 1,
          shape: { type: 'box', width: 100, height: 1, depth: 200 }, position: [0, -0.5, 0] })
        addBox(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, friction, mass: 12,
          linearDamping: 0, shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0] })
        for (let i = 0; i < 90; i++) world.step(1 / 60)
        world.getBody('car')!.setLinvel({ x: 4, y: 0, z: 0 }, true)
        for (let i = 0; i < 20; i++) world.step(1 / 60)
        return Math.abs(world.getBody('car')!.linvel().x)
      } finally {
        world.dispose()
      }
    }
    expect(sideways(1)).toBeLessThan(sideways(0) * 0.6)
  })

})
