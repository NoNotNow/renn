import { beforeAll, describe, expect, it, vi } from 'vitest'
import { BoxGeometry, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import { initRapier, PhysicsWorld } from '@/physics/rapierPhysics'
import type { TransformOutput } from '@/types/transformer'
import type { Entity } from '@/types/world'
import { RenderItemRegistry } from './renderItemRegistry'

beforeAll(async () => { await initRapier() })

function setup(output: () => TransformOutput) {
  const physics = new PhysicsWorld([0, 0, 0])
  const geometry = new BoxGeometry(.3, .3, .3)
  const material = new MeshBasicMaterial()
  const shape = { type: 'box' as const, width: .3, height: .3, depth: .3 }
  const entities: Entity[] = [
    { id: 'owner', bodyType: 'kinematic', position: [0, 0, 0], shape },
    { id: 'actor', bodyType: 'dynamic', position: [2, 0, 0], shape },
  ]
  const loaded = entities.map(entity => {
    const mesh = new Mesh(geometry, material.clone())
    mesh.position.fromArray(entity.position!)
    physics.addEntity(entity, mesh)
    physics.syncBodyToCache(entity.id)
    return { entity, mesh }
  })
  const registry = RenderItemRegistry.create(loaded, physics)
  const execute = vi.fn(output)
  registry.get('actor')!.transformerChain = { getAll: () => [], execute } as never
  registry.markTransformerSetDirty()
  return {
    physics, registry, execute,
    dispose() {
      registry.clear()
      physics.dispose()
      for (const { mesh } of loaded) mesh.material.dispose()
      geometry.dispose()
      material.dispose()
    },
  }
}

describe('registry transformer output integration', () => {
  it('updates color while a socket owns motion and resumes forces after release', () => {
    const fixture = setup(() => ({ force: [1, 0, 0], color: [1, 0, 0] }))
    const { physics, registry, execute } = fixture
    const force = vi.spyOn(physics, 'applyForceFromTransformer')
    const color = vi.spyOn(registry, 'setColor')
    try {
      physics.updateGrab('owner', { targetId: 'actor', localPoint: new Vector3(2, 0, 0), reach: 3 })
      expect(physics.getGrabbedEntityId('owner')).toBe('actor')
      registry.executeTransformers(1 / 60)
      expect(execute).toHaveBeenCalledTimes(1)
      expect(force).not.toHaveBeenCalled()
      expect(color).toHaveBeenCalledWith('actor', 1, 0, 0)
      physics.updateGrab('owner')
      registry.executeTransformers(1 / 60)
      expect(force).toHaveBeenCalledWith('actor', [1, 0, 0])
      expect(color).toHaveBeenCalledTimes(2)
    } finally { fixture.dispose() }
  })

  it('gates color and color reset on inert sleeping ticks, then applies active output', () => {
    let output: TransformOutput = { color: [1, 0, 0] }
    const fixture = setup(() => output)
    const { physics, registry, execute } = fixture
    const color = vi.spyOn(registry, 'setColor')
    const reset = vi.spyOn(registry, 'resetColor')
    try {
      physics.getBody('actor')!.sleep()
      physics.syncBodyToCache('actor')
      registry.executeTransformers(.25)
      expect(execute).toHaveBeenCalledTimes(1)
      expect(color).not.toHaveBeenCalled()
      output = { color: null }
      registry.executeTransformers(.25)
      expect(execute).toHaveBeenCalledTimes(2)
      expect(reset).not.toHaveBeenCalled()
      output = { force: [1, 0, 0], color: null }
      registry.executeTransformers(.25)
      expect(reset).toHaveBeenCalledWith('actor')
    } finally { fixture.dispose() }
  })
})
