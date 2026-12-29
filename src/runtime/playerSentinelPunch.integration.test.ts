import { readFileSync } from 'node:fs'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it, vi } from 'vitest'
import { GUARD_CHARACTERS } from '@/globalCharacters/guards'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { createPhysicsWorld } from '@/physics/rapierPhysics'
import type { Entity, RennWorld } from '@/types/world'
import type { RawInput } from '@/types/transformer'
import { RenderItemRegistry } from './renderItemRegistry'

describe('player sentinel punch', () => {
  it('sweeps the Space-triggered fist into another sentinel once', async () => {
    const definition = GUARD_CHARACTERS['foundry-sentinel']!
    const attacker: Entity = { ...definition.entity, id: 'attacker', position: [0, 7.3, 0], rotation: [0, 0, 0] }
    const target: Entity = { ...definition.entity, id: 'target', position: [0, 7.3, -4.5],
      rotation: [0, 0, 0], transformers: undefined }
    const floor: Entity = { id: 'floor', bodyType: 'static', position: [0, -.5, 0],
      shape: { type: 'box', width: 100, height: 1, depth: 100 } }
    const bytes = Uint8Array.from(readFileSync('public/global/characters/foundry-sentinel.glb'))
    const resolver = { loadModel: async () => new GLTFLoader().parseAsync(bytes.buffer, '') } as unknown as DisposableAssetResolver
    const loaded = await Promise.all([attacker, target, floor].map(async entity => ({
      entity, mesh: await buildEntityMesh(entity.shape, undefined, entity.position!, entity.rotation ?? [0, 0, 0],
        [1, 1, 1], resolver, entity.model, entity.modelPosition, entity.modelRotation, entity.modelScale),
    })))
    const world: RennWorld = { version: '1.0', world: {}, entities: [attacker, target, floor],
      transformers: definition.transformers }
    const physics = await createPhysicsWorld(world, loaded)
    const input: RawInput = {
      keys: { w: false, a: false, s: false, d: false, space: true, shift: false,
        arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false },
      wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
    }
    const registry = RenderItemRegistry.create(loaded, physics, () => input, { current: attacker.id }, world.transformers)
    const impact = vi.spyOn(physics, 'applyImpact')
    try {
      await new Promise(resolve => setTimeout(resolve, 0))
      for (let frame = 0; frame < 60 && !impact.mock.calls.length; frame++) {
        registry.executeTransformers(1 / 60, undefined, frame)
        physics.step(1 / 60)
        registry.syncFromPhysics(1 / 60)
      }
      expect(impact).toHaveBeenCalledOnce()
      expect(impact.mock.calls[0]![0]).toBe(target.id)
      const shoulder = registry.get(attacker.id)!.mesh.getObjectByName('R_Shoulder')!
      const contactPose = shoulder.quaternion.clone()
      for (let frame = 0; frame < 5; frame++) {
        registry.executeTransformers(1 / 60, undefined, frame + 60)
        physics.step(1 / 60)
        registry.syncFromPhysics(1 / 60)
      }
      expect(impact).toHaveBeenCalledOnce()
      expect(shoulder.quaternion.angleTo(contactPose)).toBeLessThan(1e-6)
    } finally { registry.clear(); physics.dispose() }
  })
})
