import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildEntityMesh } from '@/loader/createPrimitive'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { Entity, RennWorld } from '@/types/world'
import { createPhysicsWorld } from './rapierPhysics'

const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld

describe('Additional robot guard physics', () => {
  for (const id of ['baked-visual-nocturne-sentinel-east', 'foundry-maintenance-drone-west']) {
    it(`${id} pursues its target while the car is controlled`, async () => {
      const original = world.entities.find(entity => entity.id === id)!
      const [x, y, z] = original.position!
      const guard: Entity = {
        ...original, model: undefined, position: [x, y, z], rotation: [0, 0, 0],
      }
      const player: Entity = {
        id: 'explorer-player', characterRef: 'explorer-fast', bodyType: 'static',
        position: [x, 1, z - 20], shape: { type: 'box', width: 1, height: 2, depth: 1 },
      }
      const car: Entity = {
        id: 'plaza-coupe', bodyType: 'static', position: [x + 20, 1, z],
        shape: { type: 'box', width: 2, height: 1, depth: 4 },
      }
      // Ground walkers use a supported character controller. Recreate the floor
      // beneath the authored starting pose before testing pursuit.
      const floor: Entity = {
        id: 'floor', bodyType: 'static', position: [x, y - (guard.shape?.type === 'box' ? guard.shape.height : 2) / 2 - .5, z],
        shape: { type: 'box', width: 100, height: 1, depth: 100 },
      }
      const loaded = await Promise.all([guard, player, car, floor].map(async entity => ({
        entity,
        mesh: await buildEntityMesh(
          entity.shape, undefined, entity.position ?? [0, 0, 0], entity.rotation ?? [0, 0, 0],
          entity.scale ?? [1, 1, 1],
        ),
      })))
      const testWorld = { ...world, entities: [guard, player, car, floor] }
      const physics = await createPhysicsWorld(testWorld, loaded)
      const registry = RenderItemRegistry.create(loaded, physics, undefined, { current: car.id }, world.transformers)
      try {
        expect(physics.getBody(id)?.isKinematic()).toBe(true)
        await new Promise(resolve => setTimeout(resolve, 0))
        for (let frame = 0; frame < 60; frame++) {
          registry.executeTransformers(1 / 60, undefined, frame)
          physics.step(1 / 60)
          registry.syncFromPhysics(1 / 60)
        }
        const position = registry.get(id)!.mesh.position
        if (id === 'baked-visual-nocturne-sentinel-east') {
          expect(position.x).toBeGreaterThan(x + 2)
        } else {
          expect(position.z).toBeLessThan(z - 3)
          expect(Math.abs(position.x - x)).toBeLessThan(0.1)
        }
      } finally { registry.clear(); physics.dispose() }
    })
  }
})
