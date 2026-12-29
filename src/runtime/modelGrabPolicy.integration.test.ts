import { beforeAll, describe, expect, it } from 'vitest'
import { BoxGeometry, Mesh, MeshBasicMaterial, Object3D } from 'three'
import { initRapier, PhysicsWorld } from '@/physics/rapierPhysics'
import type { Entity } from '@/types/world'
import { RenderItemRegistry } from './renderItemRegistry'

beforeAll(async () => { await initRapier() })

describe('model grab request policy', () => {
  it('prioritizes a matching throw and releases when the socket disappears', async () => {
    const physics = new PhysicsWorld([0, 0, 0])
    const shape = { type: 'box' as const, width: .3, height: .3, depth: .3 }
    const entities: Entity[] = [
      { id: 'owner', bodyType: 'kinematic', position: [0, 0, 0], shape, transformers: ['grab'] },
      { id: 'target', bodyType: 'dynamic', position: [2, 0, 0], shape },
    ]
    const geometry = new BoxGeometry(.3, .3, .3)
    const material = new MeshBasicMaterial()
    const socket = new Object3D()
    socket.name = 'Socket'
    socket.position.x = 2
    const loaded = entities.map(entity => {
      const mesh = new Mesh(geometry, material)
      mesh.position.fromArray(entity.position!)
      if (entity.id === 'owner') mesh.add(socket)
      physics.addEntity(entity, mesh)
      physics.syncBodyToCache(entity.id)
      return { entity, mesh }
    })
    const registry = RenderItemRegistry.create(loaded, physics, undefined, undefined, {
      grab: { type: 'custom', code: `function transform(input, dt, params, state) {
        state.tick = (state.tick || 0) + 1;
        input.modelGrab = { targetId: 'target', socketName: 'Socket', reach: 1 };
        if (state.tick === 2) input.modelThrow = { targetId: 'target', velocity: [7, 3, 0] };
        return {};
      }` },
    })
    try {
      await registry.waitForTransformerInitialization()
      registry.executeTransformers(1 / 60)
      expect(physics.getGrabbedEntityId('owner')).toBe('target')
      registry.executeTransformers(1 / 60)
      expect(physics.getGrabbedEntityId('owner')).toBeUndefined()
      expect(physics.getBody('target')!.linvel().x).toBeCloseTo(7)
      registry.executeTransformers(1 / 60)
      expect(physics.getGrabbedEntityId('owner')).toBe('target')
      loaded[0]!.mesh.remove(socket)
      registry.executeTransformers(1 / 60)
      expect(physics.getGrabbedEntityId('owner')).toBeUndefined()
    } finally {
      registry.clear()
      physics.dispose()
      geometry.dispose()
      material.dispose()
    }
  })
})
