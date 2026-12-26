import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { readFileSync } from 'node:fs'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity } from '@/types/world'

beforeAll(initRapier)

function add(world: PhysicsWorld, entity: Entity) {
  world.addEntity(entity, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
}

function terrain(world: PhysicsWorld) {
  add(world, { id: 'ground', bodyType: 'static', friction: 1,
    shape: { type: 'box', width: 100, height: 1, depth: 100 }, position: [0, -0.5, 0] })
  add(world, { id: 'hill', bodyType: 'static', friction: 1,
    shape: { type: 'sphere', radius: 1 }, scale: [12, 2, 12], position: [0, -1.1, 0] })
}

describe('scaled terrain spheres', () => {
  it('matches the visible ellipsoid instead of an oversized spherical collider', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      terrain(world)
      world.step(1 / 60)
      const center = world.raycast(0, 20, 0, 0, -1, 0)
      const shoulder = world.raycast(6, 20, 0, 0, -1, 0)
      expect(center.entityId).toBe('hill')
      expect(20 - center.distance).toBeCloseTo(0.9, 1)
      expect(20 - shoulder.distance).toBeCloseTo(-1.1 + 2 * Math.sqrt(0.75), 1)
      expect(world.raycast(11, 20, 0, 0, -1, 0).entityId).toBe('ground')
    } finally { world.dispose() }
  })

  it.each([9.81, 100])('drives over a shallow hill at gravity %s', (gravity) => {
    const world = new PhysicsWorld([0, -gravity, 0])
    try {
      terrain(world)
      add(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, friction: 1,
        shape: { type: 'box', width: 1.9, height: 0.8, depth: 3.9 },
        position: [-17, 0.85, 0], rotation: [0, -Math.PI / 2, 0] })
      for (let i = 0; i < 60; i++) world.step(1 / 60)
      world.setVehicleControl('car', { throttle: 1, steering: 0, power: 1000 })
      let maxX = -Infinity
      let maxY = -Infinity
      for (let i = 0; i < 600; i++) {
        world.step(1 / 60)
        const p = world.getBody('car')!.translation()
        maxX = Math.max(maxX, p.x)
        maxY = Math.max(maxY, p.y)
      }
      expect(maxX).toBeGreaterThan(14)
      expect(maxY).toBeGreaterThan(1.3)
    } finally { world.dispose() }
  })

  it('drives over a rolling hill from the example world', () => {
    const doc = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as { entities: Entity[] }
    const hill = doc.entities.find(e => e.name === 'Country • rolling hill')!
    const radius = hill.scale![0]
    const world = new PhysicsWorld([0, -100, 0])
    try {
      add(world, { id: 'ground', bodyType: 'static', friction: 1,
        shape: { type: 'box', width: 200, height: 1, depth: 200 }, position: [0, -0.5, 0] })
      add(world, { ...hill, id: 'hill', position: [0, hill.position![1], 0], rotation: [0, 0, 0] })
      add(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, friction: 70,
        shape: { type: 'box', width: 1.9, height: 0.8, depth: 3.9 },
        position: [-radius - 6, 0.85, 0], rotation: [0, -Math.PI / 2, 0] })
      for (let i = 0; i < 60; i++) world.step(1 / 60)
      world.setVehicleControl('car', { throttle: 1, steering: 0, power: 1000 })
      let maxX = -Infinity
      for (let i = 0; i < 600; i++) {
        world.step(1 / 60)
        maxX = Math.max(maxX, world.getBody('car')!.translation().x)
        if (maxX > radius + 3) break
      }
      expect(maxX).toBeGreaterThan(radius + 3)
    } finally { world.dispose() }
  })
})
