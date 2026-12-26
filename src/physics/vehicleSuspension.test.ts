import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity } from '@/types/world'
import type { RennWorld } from '@/types/world'
import { WorldSimulator } from '@/test/helpers/worldSimulator'

beforeAll(initRapier)

function addBox(world: PhysicsWorld, entity: Entity) {
  world.addEntity(entity, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
}

describe('ray-cast vehicle suspension', () => {
  it('updates suspension scale on a live vehicle', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    const car: Entity = {
      id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12,
      shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0],
    }
    try {
      addBox(world, { id: 'ground', bodyType: 'static', shape: { type: 'box', width: 40, height: 1, depth: 80 }, position: [0, -0.5, 0] })
      addBox(world, car)
      for (let i = 0; i < 120; i++) world.step(1 / 60)
      const initialHeight = world.getBody('car')!.translation().y
      world.configureVehicle('car', { ...car, vehicleSuspensionSettings: { scale: 2 } })
      for (let i = 0; i < 120; i++) world.step(1 / 60)
      expect(world.getBody('car')!.translation().y).toBeGreaterThan(initialHeight + 0.15)
    } finally {
      world.dispose()
    }
  })

  it('drives car2 models through the runtime and respects an explicit opt-out', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      assets: {},
      transformers: {
        input: { type: 'input', priority: 0, inputMapping: { keyboard: { w: 'throttle' } } },
        drive: { type: 'car2', priority: 10, params: { power: 300 } },
      },
      entities: [
        { id: 'ground', bodyType: 'static', shape: { type: 'box', width: 40, height: 1, depth: 80 }, position: [0, -0.5, 0] },
        { id: 'car', bodyType: 'dynamic', mass: 12, shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0], transformers: ['input', 'drive'] },
        { id: 'legacy', bodyType: 'dynamic', vehicleSuspension: false, transformers: ['drive'], position: [20, 1, 0] },
      ],
    }
    const sim = await WorldSimulator.create(world)
    try {
      expect(world.entities[1].vehicleSuspension).toBe(true)
      expect(world.entities[2].vehicleSuspension).toBe(false)
      sim.setInput({ w: true })
      sim.runFrames(90)
      expect(sim.getPosition('car')[2]).toBeLessThan(-5)
    } finally {
      sim.dispose()
    }
  })

  it('steers left while driving under the example world gravity', () => {
    const world = new PhysicsWorld([0, -100, 0])
    try {
      addBox(world, { id: 'ground', bodyType: 'static', shape: { type: 'box', width: 100, height: 1, depth: 100 }, position: [0, -0.5, 0] })
      addBox(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, shape: { type: 'box', width: 1.9, height: 0.8, depth: 3.9 }, position: [0, 0.57, 0] })
      for (let i = 0; i < 60; i++) world.step(1 / 60)
      world.setVehicleControl('car', { throttle: 1, steering: 0.5, power: 1000 })
      for (let i = 0; i < 45; i++) world.step(1 / 60)
      const position = world.getBody('car')!.translation()
      expect(position.z).toBeLessThan(-2)
      expect(position.x).toBeLessThan(-0.2)
    } finally {
      world.dispose()
    }
  })

  it('drives forward over a small raised seam and can be removed', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      addBox(world, { id: 'ground', bodyType: 'static', shape: { type: 'box', width: 40, height: 1, depth: 80 }, position: [0, -0.5, 0] })
      addBox(world, { id: 'seam', bodyType: 'static', shape: { type: 'box', width: 8, height: 0.12, depth: 2 }, position: [0, 0.06, -8] })
      addBox(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0] })
      for (let i = 0; i < 90; i++) world.step(1 / 60)
      const restingHeight = world.getBody('car')!.translation().y
      expect(restingHeight).toBeGreaterThan(0.5)
      world.setVehicleControl('car', { throttle: 1, steering: 0, power: 300 })
      for (let i = 0; i < 150; i++) world.step(1 / 60)
      expect(world.getBody('car')!.translation().z).toBeLessThan(-10)
      world.removeEntity('car')
      expect(() => world.step(1 / 60)).not.toThrow()
    } finally {
      world.dispose()
    }
  })

  it('lets an idle vehicle sleep and wakes it for throttle', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      addBox(world, { id: 'ground', bodyType: 'static', shape: { type: 'box', width: 40, height: 1, depth: 80 }, position: [0, -0.5, 0] })
      addBox(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0] })
      for (let i = 0; i < 600; i++) world.step(1 / 60)
      expect(world.getBody('car')!.isSleeping()).toBe(true)
      world.setVehicleControl('car', { throttle: 1, steering: 0, power: 300 })
      for (let i = 0; i < 60; i++) world.step(1 / 60)
      expect(world.getBody('car')!.translation().z).toBeLessThan(-2)
    } finally {
      world.dispose()
    }
  })
})
