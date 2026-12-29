import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import * as THREE from 'three'
import { EXPLORER } from '@/globalCharacters/explorer'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { Entity, RennWorld } from '@/types/world'
import { createPhysicsWorld } from './rapierPhysics'

const folder = 'public/exampleWorlds/self_hunt_rebuild'
const guardId = 'myth-landmark-vine-emissary'
const resolver: DisposableAssetResolver = {
  resolve: () => null,
  loadTexture: async () => null,
  loadVideoTexture: async () => null,
  isVideoAsset: () => false,
  loadModel: async (_id, loader) => loader.parseAsync(
    Uint8Array.from(readFileSync(`${folder}/assets/alien-vine-guard.glb`)).buffer, '',
  ),
  cacheTexture: () => {},
  dispose: () => {},
}

it('snatches the active explorer with the vine rig, pulls them in and releases them', async () => {
  const world: RennWorld = JSON.parse(readFileSync(`${folder}/world.json`, 'utf8'))
  const guard = world.entities.find(entity => entity.id === guardId)!
  const [x, , z] = guard.position!
  guard.position = [x, 6.24, z]
  guard.rotation = [0, 0, 0]
  const player: Entity = {
    ...EXPLORER.entity, id: 'active-avatar', position: [x, 1.05, z - 14],
    model: undefined, characterRef: 'explorer', transformers: undefined,
  }
  const floor: Entity = {
    id: 'floor', bodyType: 'static', position: [x, -0.5, z],
    shape: { type: 'box', width: 200, height: 1, depth: 200 },
  }
  world.entities = [guard, player, floor]
  const loaded = await Promise.all(world.entities.map(async entity => ({
    entity,
    mesh: await buildEntityMesh(
      entity.shape, undefined, entity.position ?? [0, 0, 0], entity.rotation ?? [0, 0, 0],
      entity.scale ?? [1, 1, 1], resolver, entity.model,
      entity.modelPosition, entity.modelRotation, entity.modelScale,
    ),
  })))
  const physics = await createPhysicsWorld(world, loaded)
  const registry = RenderItemRegistry.create(loaded, physics, undefined, { current: player.id }, world.transformers)
  try {
    await new Promise(resolve => setTimeout(resolve, 0))
    let caught = false
    let released = false
    let start: THREE.Vector3 | undefined
    let pull = 0
    for (let frame = 0; frame < 900; frame++) {
      registry.executeTransformers(1 / 60, undefined, frame)
      physics.step(1 / 60)
      registry.syncFromPhysics(1 / 60)
      const position = registry.get(player.id)!.mesh.position
      if (physics.getGrabbedEntityId(guardId) === player.id) {
        if (!caught) { caught = true; start = position.clone() }
        pull = Math.max(pull, position.distanceTo(start!))
      } else if (caught) { released = true; break }
    }
    expect(caught).toBe(true)
    expect(pull).toBeGreaterThan(1)
    expect(released).toBe(true)
    expect(physics.getBody(player.id)!.isKinematic()).toBe(true)
  } finally { registry.clear(); physics.dispose() }
})
