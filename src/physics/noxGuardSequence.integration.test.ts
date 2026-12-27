import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { Entity, RennWorld, Vec3 } from '@/types/world'
import { createPhysicsWorld } from './rapierPhysics'

const folder = 'public/exampleWorlds/self_hunt_rebuild'
const guardId = 'myth-landmark-vine-emissary'
const carId = 'plaza-coupe'

const guardModelResolver: DisposableAssetResolver = {
  resolve: () => null,
  loadTexture: async () => null,
  loadVideoTexture: async () => null,
  isVideoAsset: () => false,
  loadModel: async (_id, loader) => loader.parseAsync(
    new Uint8Array(readFileSync(`${folder}/assets/alien-vine-guard.glb`)).buffer, '',
  ),
  cacheTexture: () => {},
  dispose: () => {},
}

async function buildMesh(entity: Entity) {
  return buildEntityMesh(
    entity.shape, undefined, entity.position ?? [0, 0, 0], entity.rotation ?? [0, 0, 0],
    entity.scale ?? [1, 1, 1], guardModelResolver, entity.model,
    entity.modelPosition, entity.modelRotation, entity.modelScale,
  )
}

describe('Nox guard full interaction', () => {
  const approaches: { name: string; position: Vec3 }[] = [
    { name: 'straight ahead', position: [0, 0.86, -19] },
    { name: 'off to the right', position: [9, 0.86, -16] },
  ]

  it.each(approaches)('runs up to the coupe $name, makes contact, carries it and throws', async ({ position }) => {
    const world: RennWorld = JSON.parse(readFileSync(`${folder}/world.json`, 'utf8'))
    const guard = world.entities.find(entity => entity.id === guardId)!
    const car = world.entities.find(entity => entity.id === carId)!
    // Fresh document poses for this isolated, unobstructed scenario. Keep the
    // shipped rig, body sizes, vehicle and transformer chain settings.
    guard.position = [0, 6.24, 0]
    guard.rotation = [0, 0, 0]
    car.position = position
    car.rotation = [0, 0, 0]
    car.model = undefined
    const floor: Entity = {
      id: 'floor', bodyType: 'static', position: [0, -0.5, 0],
      shape: { type: 'box', width: 1000, height: 1, depth: 1000 },
    }
    world.entities = [guard, car, floor]
    const loaded = await Promise.all(world.entities.map(async entity => ({ entity, mesh: await buildMesh(entity) })))
    const physics = await createPhysicsWorld(world, loaded)
    const registry = RenderItemRegistry.create(loaded, physics, undefined, { current: carId }, world.transformers)
    try {
      await new Promise(resolve => setTimeout(resolve, 0))
      const item = registry.get(guardId)!
      expect(item.modelMotion).toBeTruthy()
      expect(item.transformerChain).toBeTruthy()
      const socket = item.mesh.getObjectByName('GrabSocket')!
      expect(socket).toBeTruthy()
      let held = false
      let released = false
      let carryStart: THREE.Vector3 | undefined
      let maxCarry = 0
      let maxCarHeight = 0
      let contactDistance = Infinity
      let releaseVelocity = 0
      for (let frame = 0; frame < 900; frame++) {
        registry.executeTransformers(1 / 60, undefined, frame)
        physics.step(1 / 60)
        registry.syncFromPhysics(1 / 60)
        const guardPosition = registry.get(guardId)!.mesh.position
        const carPosition = registry.get(carId)!.mesh.position
        if (physics.getGrabbedEntityId(guardId) === carId) {
          if (!held) {
            held = true
            carryStart = guardPosition.clone()
            contactDistance = socket.getWorldPosition(new THREE.Vector3()).distanceTo(carPosition)
          }
          maxCarry = Math.max(maxCarry, guardPosition.distanceTo(carryStart!))
          maxCarHeight = Math.max(maxCarHeight, carPosition.y)
        } else if (held) {
          released = true
          const velocity = physics.getBody(carId)!.linvel()
          releaseVelocity = Math.hypot(velocity.x, velocity.z)
          break
        }
      }
      expect(held).toBe(true)
      expect(contactDistance).toBeLessThan(2)
      expect(maxCarHeight).toBeGreaterThan(5)
      expect(maxCarry).toBeGreaterThan(4.5)
      expect(released).toBe(true)
      expect(releaseVelocity).toBeGreaterThan(100)
    } finally {
      registry.clear()
      physics.dispose()
    }
  })
})
