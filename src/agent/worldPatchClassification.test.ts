import { describe, expect, it } from 'vitest'
import { applyLogicVerificationWorldPatch } from './applyLogicVerificationWorldPatch'
import { createTestEntity } from '@/test/helpers/entity'
import { createWorldWithEntities } from '@/test/helpers/world'
import type { Entity } from '@/types/world'
import type { TransformerConfig } from '@/types/transformer'

function fixture() {
  const world = createWorldWithEntities([
    createTestEntity({ id: 'a', name: 'Before', transformers: ['drive'] }),
    createTestEntity({ id: 'b' }),
  ])
  world.transformers = {
    drive: { type: 'custom', priority: 0, enabled: true, params: {}, name: 'Drive' } as TransformerConfig,
  }
  return world
}

describe('world patch entity classification', () => {
  it('keeps metadata and mixed transformer edits in their respective modes without mutating the source', () => {
    const world = fixture()
    const before = structuredClone(world)
    const metadata = applyLogicVerificationWorldPatch(world, { entities: { update: { a: { name: 'After' } } } })
    expect(metadata).toMatchObject({ ok: true, mode: 'entity-metadata', affectedEntityIds: ['a'] })
    const mixed = applyLogicVerificationWorldPatch(world, {
      transformers: { drive: { params: { speed: 2 } } }, entities: { update: { b: { name: 'Changed' } } },
    })
    expect(mixed).toMatchObject({ ok: true, mode: 'transformers' })
    if (mixed.ok) {
      expect(mixed.affectedEntityIds).toEqual(['a', 'b'])
      expect(mixed.nextWorld.entities.find(e => e.id === 'b')?.name).toBe('Changed')
      expect(mixed.nextWorld.transformers?.drive?.params).toMatchObject({ speed: 2 })
    }
    expect(world).toEqual(before)
  })

  it.each([
    { mass: 3 },
    { bodyType: 'dynamic' as const },
    { shape: { type: 'box' as const, width: 3, height: 2, depth: 1 } },
    { model: 'model-id' },
    { scripts: ['on_update'] },
  ] satisfies Partial<Entity>[])('requires a scene rebuild for physics or structural edits %o', (update) => {
    const world = fixture()
    const before = structuredClone(world)
    const patch = { entities: { update: { a: update } } }
    expect(applyLogicVerificationWorldPatch(world, patch)).toMatchObject({ ok: false, requiresSceneRebuild: true })
    const accepted = applyLogicVerificationWorldPatch(world, { ...patch, allowSceneRebuild: true })
    expect(accepted).toMatchObject({ ok: true, mode: 'entity-scene', physicsRebuiltEntityIds: ['a'] })
    expect(world).toEqual(before)
  })

  it('gives scene changes precedence over transformer edits and tracks add/remove IDs', () => {
    const world = fixture()
    const patch = {
      transformers: { drive: { enabled: false } },
      entities: { remove: ['b'], add: [createTestEntity({ id: 'c' })], update: { a: { mass: 3 } } },
    }
    expect(applyLogicVerificationWorldPatch(world, patch)).toMatchObject({ ok: false, requiresSceneRebuild: true })
    const result = applyLogicVerificationWorldPatch(world, { ...patch, allowSceneRebuild: true })
    expect(result).toMatchObject({
      ok: true, mode: 'entity-scene', removedEntityIds: ['b'], physicsRebuiltEntityIds: ['a'],
    })
    if (result.ok) {
      expect(result.addedEntities?.map(e => e.id)).toEqual(['c'])
      expect(new Set(result.affectedEntityIds)).toEqual(new Set(['a', 'b', 'c']))
      expect(result.nextWorld.entities.map(e => e.id)).toEqual(['a', 'c'])
    }
  })

  it('reports unknown entity IDs before applying rebuild permission', () => {
    const world = fixture()
    expect(applyLogicVerificationWorldPatch(world, { entities: { remove: ['missing'] } }))
      .toEqual({ ok: false, message: 'Unknown entity id to remove: missing' })
    expect(applyLogicVerificationWorldPatch(world, { entities: { update: { missing: { mass: 3 } } }, allowSceneRebuild: true }))
      .toEqual({ ok: false, message: 'Unknown entity id: missing' })
    expect(applyLogicVerificationWorldPatch(world, { entities: { add: [createTestEntity({ id: 'a' })] } }))
      .toEqual({ ok: false, message: 'Entity id already exists: a' })
  })
})
