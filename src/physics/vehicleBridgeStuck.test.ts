import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { readFileSync } from 'node:fs'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity, RennWorld } from '@/types/world'

beforeAll(initRapier)

const document = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld
const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())

function add(world: PhysicsWorld, entity: Entity) {
  world.addEntity(entity, mesh)
}

describe('vehicle at the Kitsune bridge', () => {
  it.each([
    [-3.3, -0.12], [-3.3, 0], [-3.3, 0.12], [-2, 0], [0, 0], [2, 0],
    [3.3, -0.12], [3.3, 0], [3.3, 0.12],
  ])('continues past the posts from x=%s, yaw=%s', (x, yaw) => {
    const world = new PhysicsWorld([0, -100, 0])
    try {
      add(world, { id: 'ground', bodyType: 'static', friction: 1,
        shape: { type: 'box', width: 1000, height: 1, depth: 1000 }, position: [0, -0.5, 0] })
      // Use the actual bridge colliders from the example world.
      for (const entity of document.entities) {
        const p = entity.position
        if (entity.id.startsWith('kitsune_terrain_') && p && Math.abs(p[0]) < 10 && p[2] > -111 && p[2] < -50) add(world, entity)
      }
      add(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, friction: 70,
        angularDamping: 0.5, shape: { type: 'box', width: 1.9, height: 0.8, depth: 3.9 }, position: [x, 0.85, -65], rotation: [0, yaw, 0] })
      for (let i = 0; i < 30; i++) world.step(1 / 60)
      world.setVehicleControl('car', { throttle: 1, steering: 0, power: 1000 })
      let nearestZ = Infinity
      for (let i = 0; i < 1200; i++) {
        world.step(1 / 60)
        nearestZ = Math.min(nearestZ, world.getBody('car')!.translation().z)
        if (nearestZ < -95) break
      }
      expect(nearestZ).toBeLessThan(-95)
    } finally {
      world.dispose()
    }
  })

  it('still blocks a head-on collision with a wall', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      add(world, { id: 'ground', bodyType: 'static', friction: 1,
        shape: { type: 'box', width: 100, height: 1, depth: 100 }, position: [0, -0.5, 0] })
      add(world, { id: 'wall', bodyType: 'static',
        shape: { type: 'box', width: 30, height: 5, depth: 1 }, position: [0, 2.5, -8] })
      add(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, friction: 1,
        shape: { type: 'box', width: 1.9, height: 0.8, depth: 3.9 }, position: [0, 0.85, 0] })
      for (let i = 0; i < 60; i++) world.step(1 / 60)
      world.setVehicleControl('car', { throttle: 1, steering: 0, power: 300 })
      for (let i = 0; i < 300; i++) {
        world.step(1 / 60)
        expect(world.getBody('car')!.translation().z).toBeGreaterThan(-8)
      }
    } finally {
      world.dispose()
    }
  })
})
