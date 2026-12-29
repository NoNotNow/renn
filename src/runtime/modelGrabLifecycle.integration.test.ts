import { beforeAll, describe, expect, it, vi } from 'vitest'
import { BoxGeometry, Mesh, MeshBasicMaterial, Object3D } from 'three'
import { initRapier, PhysicsWorld } from '@/physics/rapierPhysics'
import type { TransformerConfig } from '@/types/transformer'
import type { Entity } from '@/types/world'
import { RenderItemRegistry } from './renderItemRegistry'

beforeAll(async () => { await initRapier() })

const code = `function transform(input) {
  input.modelGrab = { targetId: 'target', socketName: 'Socket', reach: 1, preserveContact: true, allowKinematic: true };
  return {};
}`
const grab: TransformerConfig = { type: 'custom', code }

describe('socket grab lifecycle on transformer edits', () => {
  it.each([
    ['locked', 'in-place'], ['culled', 'in-place'],
    ['locked', 'rebuild'], ['culled', 'rebuild'],
    ['locked', 'removed'], ['culled', 'removed'],
  ] as const)('releases a borrowed kinematic target when %s owner transformers are %s', async (ownerState, edit) => {
    const physics = new PhysicsWorld([0, 0, 0])
    const geometry = new BoxGeometry(.3, .3, .3)
    const material = new MeshBasicMaterial()
    const shape = { type: 'box' as const, width: .3, height: .3, depth: .3 }
    const entities: Entity[] = [
      { id: 'owner', bodyType: 'kinematic', position: [0, 0, 0], shape, transformers: ['grab'] },
      { id: 'target', bodyType: 'kinematic', position: [2, 0, 0], shape, characterController: {} },
    ]
    const loaded = entities.map(entity => {
      const mesh = new Mesh(geometry, material)
      mesh.position.fromArray(entity.position!)
      if (entity.id === 'owner') {
        const socket = new Object3D()
        socket.name = 'Socket'
        socket.position.set(2, 0, 0)
        mesh.add(socket)
      }
      physics.addEntity(entity, mesh)
      physics.syncBodyToCache(entity.id)
      return { entity, mesh }
    })
    const registry = RenderItemRegistry.create(loaded, physics, undefined, undefined, { grab })
    try {
      await registry.waitForTransformerInitialization()
      const target = physics.getBody('target')!
      const originalType = target.bodyType()
      expect(target.isKinematic()).toBe(true)
      registry.executeTransformers(1 / 60)
      expect(physics.getGrabbedEntityId('owner')).toBe('target')
      expect(target.isDynamic()).toBe(true)

      const owner = registry.get('owner')!
      if (ownerState === 'locked') owner.vehicleTransitionLocked = true
      else owner.distanceCulled = true
      registry.executeTransformers(1 / 60)
      expect(physics.getGrabbedEntityId('owner')).toBe('target')
      expect(target.isDynamic()).toBe(true)

      // Editing enabled stages while the owner is skipped preserves its grab.
      registry.syncEntityTransformers('owner', [{ ...grab, params: { example: 1 } }])
      expect(physics.getGrabbedEntityId('owner')).toBe('target')
      const previousChain = owner.transformerChain
      registry.syncEntityTransformers('owner', [{ ...grab, code: `${code}\n` }])
      expect(physics.getGrabbedEntityId('owner')).toBe('target')
      await vi.waitFor(() => expect(owner.transformerChain).not.toBe(previousChain))
      registry.executeTransformers(1 / 60)
      expect(physics.getGrabbedEntityId('owner')).toBe('target')

      const configs = edit === 'removed' ? undefined : edit === 'in-place'
        ? [{ ...grab, code: `${code}\n`, enabled: false }]
        : [{ ...grab, enabled: false }, { type: 'input' as const, enabled: false }]
      registry.syncEntityTransformers('owner', configs)
      // Release occurs during sync, even while the owner cannot execute its chain.
      expect(physics.getGrabbedEntityId('owner')).toBeUndefined()
      expect(target.bodyType()).toBe(originalType)
      expect(target.isKinematic()).toBe(true)
      // The old chain may still be awaiting an asynchronous replacement.
      owner.vehicleTransitionLocked = false
      owner.distanceCulled = false
      registry.executeTransformers(1 / 60)
      expect(physics.getGrabbedEntityId('owner')).toBeUndefined()
      expect(target.bodyType()).toBe(originalType)
      await registry.waitForTransformerInitialization()
      if (edit !== 'removed') {
        // Live replacements are asynchronous and do not belong to initial bootstrap.
        await vi.waitFor(() => expect(owner.transformerChain?.getAll().map(stage => stage.enabled)).toEqual(configs?.map(() => false)))
      }
      registry.executeTransformers(1 / 60)
      expect(physics.getGrabbedEntityId('owner')).toBeUndefined()
      expect(target.bodyType()).toBe(originalType)
      registry.syncEntityTransformers('owner', [grab])
      await vi.waitFor(() => expect(owner.transformerChain?.getAll().map(stage => stage.enabled)).toEqual([true]))
      registry.executeTransformers(1 / 60)
      expect(physics.getGrabbedEntityId('owner')).toBe('target')
      expect(target.isDynamic()).toBe(true)
      if (edit === 'rebuild') {
        const activeChain = owner.transformerChain
        registry.syncEntityTransformers('owner', [{ ...grab, enabled: false }, { type: 'input', enabled: false }])
        expect(physics.getGrabbedEntityId('owner')).toBeUndefined()
        registry.syncEntityTransformers('owner', [grab])
        // The later in-place edit supersedes the pending disabled-chain build.
        await new Promise<void>(resolve => setTimeout(resolve, 0))
        expect(owner.transformerChain).toBe(activeChain)
        registry.executeTransformers(1 / 60)
        expect(physics.getGrabbedEntityId('owner')).toBe('target')
        expect(target.isDynamic()).toBe(true)
      }
      // Removal and repeated removal are safe after re-enabling the chain.
      registry.syncEntityTransformers('owner', undefined)
      expect(physics.getGrabbedEntityId('owner')).toBeUndefined()
      registry.syncEntityTransformers('owner', undefined)
      expect(target.bodyType()).toBe(originalType)
    } finally { registry.clear(); physics.dispose(); geometry.dispose(); material.dispose() }
  })
})
