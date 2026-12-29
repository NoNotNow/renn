import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { EXPLORER } from '@/globalCharacters/explorer'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { Entity, RennWorld } from '@/types/world'
import { createPhysicsWorld } from './rapierPhysics'

const folder = 'public/exampleWorlds/self_hunt_rebuild'
const guardId = 'nocturne_district_00147'
const resolver: DisposableAssetResolver = {
  resolve: () => null,
  loadTexture: async () => null,
  loadVideoTexture: async () => null,
  isVideoAsset: () => false,
  loadModel: async (_id, loader) => loader.parseAsync(
    new Uint8Array(readFileSync(`${folder}/assets/robot-hauler-guard.glb`)).buffer, '',
  ),
  cacheTexture: () => {},
  dispose: () => {},
}

async function buildMesh(entity: Entity) {
  return buildEntityMesh(
    entity.shape, undefined, entity.position ?? [0, 0, 0], entity.rotation ?? [0, 0, 0],
    entity.scale ?? [1, 1, 1], resolver, entity.model,
    entity.modelPosition, entity.modelRotation, entity.modelScale,
  )
}

describe('tracked hauler player grab', () => {
  it('grabs the active explorer, carries them and releases their controller', async () => {
    const world: RennWorld = JSON.parse(readFileSync(`${folder}/world.json`, 'utf8'))
    const guard = world.entities.find(entity => entity.id === guardId)!
    guard.position = [458, 4.07, -155]
    guard.rotation = [0, 0, 0]
    const player: Entity = {
      ...EXPLORER.entity, id: 'active-avatar', position: [458, 1.05, -168],
      model: undefined, characterRef: 'explorer', transformers: undefined,
    }
    const inactiveExplorer: Entity = {
      ...player, id: 'explorer-player', position: [528, 1.05, -155],
    }
    const floor: Entity = {
      id: 'floor', bodyType: 'static', position: [458, -0.5, -155],
      shape: { type: 'box', width: 600, height: 1, depth: 600 },
    }
    world.entities = [guard, player, inactiveExplorer, floor]
    const loaded = await Promise.all(world.entities.map(async entity => ({ entity, mesh: await buildMesh(entity) })))
    const physics = await createPhysicsWorld(world, loaded)
    const registry = RenderItemRegistry.create(loaded, physics, undefined, { current: player.id }, world.transformers)
    try {
      await new Promise(resolve => setTimeout(resolve, 0))
      const socket = registry.get(guardId)!.mesh.getObjectByName('GrabSocket')!
      expect(socket).toBeTruthy()
      const chain = registry.get(guardId)!.transformerChain!
      const execute = chain.execute.bind(chain)
      let threw = false
      chain.execute = (input, dt, trace) => {
        const out = execute(input, dt, trace)
        if (input.modelThrow?.targetId === player.id && input.modelThrow.velocity[1] > 0) threw = true
        return out
      }
      let grabbed = false
      let released = false
      let start: THREE.Vector3 | undefined
      let carry = 0
      let minDistance = Infinity
      for (let frame = 0; frame < 1000; frame++) {
        registry.executeTransformers(1 / 60, undefined, frame)
        physics.step(1 / 60)
        registry.syncFromPhysics(1 / 60)
        const guardPosition = registry.get(guardId)!.mesh.position
        const playerPosition = registry.get(player.id)!.mesh.position
        minDistance = Math.min(minDistance, socket.getWorldPosition(new THREE.Vector3()).distanceTo(playerPosition))
        if (physics.getGrabbedEntityId(guardId) === player.id) {
          if (!grabbed) { grabbed = true; start = guardPosition.clone() }
          carry = Math.max(carry, guardPosition.distanceTo(start!))
        } else if (grabbed) { released = true; break }
      }
      expect(grabbed).toBe(true)
      expect(minDistance).toBeLessThan(3.2)
      expect(carry).toBeGreaterThan(4)
      expect(released).toBe(true)
      expect(threw).toBe(true)
      expect(physics.getBody(player.id)!.isKinematic()).toBe(true)
    } finally { registry.clear(); physics.dispose() }
  })
})
