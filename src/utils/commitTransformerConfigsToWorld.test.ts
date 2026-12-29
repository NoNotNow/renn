import { describe, it, expect } from 'vitest'
import type { RennWorld } from '@/types/world'
import type { TransformerConfig, TransformerPipe } from '@/types/transformer'
import {
  commitTransformerConfigsToWorld,
  cloneEntityTransformersIntoWorld,
  assignPipeToEntity,
  clonePipeTreeForEntityCopy,
  countEntitiesLinkingPipe,
  decoupleEntityFromPipe,
  deletePipeFromWorld,
  savePipeFromEntity,
} from './commitTransformerConfigsToWorld'
import { applyEntityTransformerSync } from './pipeNavResolve'
import { legacyEntityPipeId } from './transformerPipeResolve'

function applyStacksToEntities(world: RennWorld, entityIds: string[], configs: TransformerConfig[]): RennWorld {
  let next = world
  for (const id of entityIds) {
    next = commitTransformerConfigsToWorld(next, id, configs)
  }
  return next
}

describe('commitTransformerConfigsToWorld', () => {
  const sharedStageWorld = (): RennWorld => ({
    version: '1',
    world: {},
    entities: [
      { id: 'e1', transformers: ['shared'] },
      { id: 'e2', transformers: ['shared'] },
    ],
    transformers: { shared: { type: 'input' } },
  })

  it('keeps a shared stage when it is removed from one entity', () => {
    const world = sharedStageWorld()
    const next = commitTransformerConfigsToWorld(world, 'e1', [], [])
    expect(next.entities[0]?.transformers).toEqual([])
    expect(next.entities[1]?.transformers).toEqual(['shared'])
    expect(next.transformers?.shared).toEqual(world.transformers?.shared)
  })

  it('keeps a stage referenced only by a pipe after removing it from an entity', () => {
    const world = sharedStageWorld()
    world.entities = [world.entities[0]!]
    world.transformerPipes = {
      pipe: { id: 'pipe', name: 'Pipe', stageIds: ['shared'], stages: [{ type: 'input' }], members: [{ kind: 'stage', stageId: 'shared' }] },
    }
    const next = commitTransformerConfigsToWorld(world, 'e1', [], [])
    expect(next.entities[0]?.transformers).toEqual([])
    expect(next.transformerPipes?.pipe?.stageIds).toEqual(['shared'])
    expect(next.transformers?.shared).toEqual(world.transformers?.shared)
  })

  it('keeps a stage referenced by a local pipe binding even when it is disabled', () => {
    const world = sharedStageWorld()
    world.entities[1] = {
      id: 'e2',
      transformers: [],
      transformerPipeStack: [{ pipeId: 'pipe', enabled: false, localStageIds: ['shared'] }],
    }
    world.transformerPipes = { pipe: { id: 'pipe', name: 'Pipe', stageIds: [], stages: [] } }
    const next = commitTransformerConfigsToWorld(world, 'e1', [], [])
    expect(next.transformers?.shared).toEqual(world.transformers?.shared)
  })

  it('removes a stage after its final entity reference is removed', () => {
    const first = commitTransformerConfigsToWorld(sharedStageWorld(), 'e1', [], [])
    const next = commitTransformerConfigsToWorld(first, 'e2', [], [])
    expect(next.entities.map(entity => entity.transformers)).toEqual([[], []])
    expect(next.transformers?.shared).toBeUndefined()
  })

  it('matches Builder multi-entity path: defs live in registry, entities hold stable per-entity ids', () => {
    const configs: TransformerConfig[] = [
      { type: 'input', priority: 0, enabled: true, params: {} },
      { type: 'custom', priority: 1, enabled: true, params: {}, code: 'return {};', name: 'C1' },
    ]
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      assets: {},
      entities: [
        {
          id: 'e_a',
          bodyType: 'dynamic',
          shape: { type: 'box', width: 1, height: 1, depth: 1 },
          position: [0, 0, 0],
          transformers: ['e_a_tf0'],
        },
        {
          id: 'e_b',
          bodyType: 'dynamic',
          shape: { type: 'box', width: 1, height: 1, depth: 1 },
          position: [1, 0, 0],
          transformers: ['e_b_tf0'],
        },
      ],
      transformers: {
        e_a_tf0: { type: 'input', priority: 0, enabled: true, params: {} },
        e_b_tf0: { type: 'input', priority: 0, enabled: true, params: {} },
      },
    }

    const next = applyStacksToEntities(world, ['e_a', 'e_b'], configs)

    expect(next.entities.find((e) => e.id === 'e_a')?.transformers).toEqual(['e_a_tf0', 'e_a_tf1'])
    expect(next.entities.find((e) => e.id === 'e_b')?.transformers).toEqual(['e_b_tf0', 'e_b_tf1'])
    expect(next.transformers?.e_a_tf0).toMatchObject(configs[0])
    expect(next.transformers?.e_a_tf1).toMatchObject({ type: 'custom', name: 'C1' })
    expect(next.transformers?.e_b_tf0).toMatchObject(configs[0])
    expect(next.transformers?.e_b_tf1).toMatchObject({ type: 'custom', name: 'C1' })
  })

  it('reorder preserves code on each registry id when orderedRegistryIds is passed', () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      assets: {},
      entities: [
        {
          id: 'e1',
          bodyType: 'dynamic',
          shape: { type: 'box', width: 1, height: 1, depth: 1 },
          position: [0, 0, 0],
          transformers: ['e1_tf0', 'e1_tf1'],
        },
      ],
      transformers: {
        e1_tf0: {
          type: 'custom',
          priority: 0,
          code: 'return { a: 1 };',
          name: 'A',
        },
        e1_tf1: {
          type: 'custom',
          priority: 1,
          code: 'return { b: 2 };',
          name: 'B',
        },
      },
    }

    const reorderedConfigs: TransformerConfig[] = [
      { ...world.transformers!.e1_tf1!, priority: 0 },
      { ...world.transformers!.e1_tf0!, priority: 1 },
    ]

    const next = commitTransformerConfigsToWorld(world, 'e1', reorderedConfigs, ['e1_tf1', 'e1_tf0'])

    expect(next.entities[0]?.transformers).toEqual(['e1_tf1', 'e1_tf0'])
    expect(next.transformers?.e1_tf0?.code).toBe('return { a: 1 };')
    expect(next.transformers?.e1_tf1?.code).toBe('return { b: 2 };')
  })
})

describe('cloneEntityTransformersIntoWorld', () => {
  it('gives the cloned entity independent registry entries so removing one does not affect the other', () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      assets: {},
      entities: [
        {
          id: 'e1',
          bodyType: 'dynamic',
          shape: { type: 'box', width: 1, height: 1, depth: 1 },
          position: [0, 0, 0],
          transformers: ['e1_tf0'],
        },
      ],
      transformers: {
        e1_tf0: { type: 'custom', priority: 0, enabled: true, code: 'return {};', name: 'MyTransformer' },
      },
    }

    const cloned = { id: 'e1_copy', transformers: ['e1_tf0'] }
    const { world: nextWorld, newTransformerIds } = cloneEntityTransformersIntoWorld(world, cloned)

    // Clone gets a new unique ID
    expect(newTransformerIds).toHaveLength(1)
    expect(newTransformerIds[0]).not.toBe('e1_tf0')

    // Both registry entries exist and are independent copies
    expect(nextWorld.transformers?.['e1_tf0']).toBeDefined()
    expect(nextWorld.transformers?.[newTransformerIds[0]!]).toBeDefined()
    expect(nextWorld.transformers?.[newTransformerIds[0]!]).not.toBe(nextWorld.transformers?.['e1_tf0'])
    expect(nextWorld.transformers?.[newTransformerIds[0]!]).toMatchObject({ type: 'custom', name: 'MyTransformer' })

    // Simulating removal from clone: deleting clone's registry entry does not affect original
    const afterRemove = commitTransformerConfigsToWorld(
      { ...nextWorld, entities: [...nextWorld.entities, { ...cloned, transformers: newTransformerIds }] },
      'e1_copy',
      [],
      [],
    )
    expect(afterRemove.transformers?.['e1_tf0']).toBeDefined()
    expect(afterRemove.transformers?.[newTransformerIds[0]!]).toBeUndefined()
  })
})

describe('Transformer Pipes utilities', () => {
  const baseWorld: RennWorld = {
    version: '1.0',
    world: { gravity: [0, -9.81, 0] },
    entities: [
      {
        id: 'e1',
        transformers: ['t1'],
      },
      {
        id: 'e2',
        transformers: ['t2'],
      },
    ],
    transformers: {
      t1: { type: 'input', priority: 0 },
      t2: { type: 'input', priority: 0 },
    },
  }

  const samplePipe: TransformerPipe = {
    id: 'p1',
    name: 'Test Pipe',
    stageIds: ['p1_t1'],
    stages: [{ type: 'custom', name: 'Snapshot', priority: 0 }],
    members: [{ kind: 'stage', stageId: 'p1_t1' }],
    createdAt: 1000,
  }

  const worldWithPipe: RennWorld = {
    ...baseWorld,
    transformerPipes: { p1: samplePipe },
    transformers: {
      ...baseWorld.transformers,
      p1_t1: { type: 'custom', name: 'Snapshot', priority: 0 },
    },
  }

  describe('assignPipeToEntity', () => {
    it('assigns in linked mode', () => {
      const next = assignPipeToEntity(worldWithPipe, 'e1', samplePipe, 'linked')
      const e1 = next.entities.find((e) => e.id === 'e1')
      expect(e1?.transformers).toEqual(['p1_t1'])
      expect(e1?.transformerPipeStack).toEqual([{ pipeId: 'p1', enabled: true }])
      expect(legacyEntityPipeId(e1!)).toBeUndefined()
    })

    it('appends to pipe stack in linked mode', () => {
      const first = assignPipeToEntity(worldWithPipe, 'e1', samplePipe, 'linked')
      const secondPipe: typeof samplePipe = {
        ...samplePipe,
        id: 'p2',
        name: 'Second Pipe',
        stageIds: ['p2_t1'],
        members: [{ kind: 'stage', stageId: 'p2_t1' }],
      }
      const withSecondPipe: RennWorld = {
        ...first,
        transformerPipes: { ...first.transformerPipes, p2: secondPipe },
        transformers: { ...first.transformers, p2_t1: { type: 'input', priority: 1 } },
      }
      const next = assignPipeToEntity(withSecondPipe, 'e1', secondPipe, 'linked', { append: true })
      const e1 = next.entities.find((e) => e.id === 'e1')
      expect(e1?.transformerPipeStack).toEqual([
        { pipeId: 'p1', enabled: true },
        { pipeId: 'p2', enabled: true },
      ])
      expect(e1?.transformers).toEqual(['p1_t1', 'p2_t1'])
    })

    it('assigns in copy mode with a cloned pipe definition and registry stages', () => {
      const next = assignPipeToEntity(worldWithPipe, 'e1', samplePipe, 'copy')
      const e1 = next.entities.find((e) => e.id === 'e1')
      const binding = e1?.transformerPipeStack?.[0]
      expect(binding?.mode).toBe('copy')
      expect(binding?.pipeId).not.toBe('p1')
      expect(binding?.localStageIds).toBeUndefined()
      expect(next.transformerPipes?.[binding!.pipeId]?.name).toBe('Test Pipe (copy)')
      expect(e1?.transformers?.[0]).toMatch(/e1_tf/)
      expect(next.transformers?.[e1!.transformers![0]!]).toMatchObject({ type: 'custom', name: 'Snapshot' })
      expect(countEntitiesLinkingPipe(next, 'p1')).toBe(0)
    })

    it('linked mode shares pipe structure across entities', () => {
      const linkedE1 = assignPipeToEntity(worldWithPipe, 'e1', samplePipe, 'linked')
      const linkedBoth = assignPipeToEntity(linkedE1, 'e2', samplePipe, 'linked')
      expect(countEntitiesLinkingPipe(linkedBoth, 'p1')).toBe(2)
      expect(linkedBoth.entities[0]?.transformers).toEqual(['p1_t1'])
      expect(linkedBoth.entities[1]?.transformers).toEqual(['p1_t1'])

      const withExtraStage = {
        ...linkedBoth,
        transformerPipes: {
          ...linkedBoth.transformerPipes,
          p1: {
            ...samplePipe,
            stageIds: ['p1_t1', 'p1_t2'],
            members: [
              { kind: 'stage' as const, stageId: 'p1_t1' },
              { kind: 'stage' as const, stageId: 'p1_t2' },
            ],
          },
        },
        transformers: {
          ...linkedBoth.transformers,
          p1_t2: { type: 'input', priority: 1 },
        },
      }
      const syncedE1 = applyEntityTransformerSync(withExtraStage, 'e1')
      const syncedE2 = applyEntityTransformerSync(syncedE1, 'e2')
      expect(syncedE2.entities[0]?.transformers).toEqual(['p1_t1', 'p1_t2'])
      expect(syncedE2.entities[1]?.transformers).toEqual(['p1_t1', 'p1_t2'])
    })

    it('copy mode keeps pipe structure private to the copied binding', () => {
      const linked = assignPipeToEntity(worldWithPipe, 'e1', samplePipe, 'linked')
      const copied = assignPipeToEntity(linked, 'e2', samplePipe, 'copy')
      const copyBinding = copied.entities[1]?.transformerPipeStack?.[0]
      const copyPipeId = copyBinding?.pipeId
      expect(copyPipeId).not.toBe('p1')
      expect(copied.transformerPipes?.[copyPipeId!]?.name).toBe('Test Pipe (copy)')

      const withCopyEdit = {
        ...copied,
        transformerPipes: {
          ...copied.transformerPipes,
          [copyPipeId!]: {
            ...copied.transformerPipes![copyPipeId!]!,
            stageIds: [...copied.transformerPipes![copyPipeId!]!.stageIds, 'e2_tf1'],
            members: [
              ...(copied.transformerPipes![copyPipeId!]!.members ?? []),
              { kind: 'stage' as const, stageId: 'e2_tf1' },
            ],
          },
        },
        transformers: {
          ...copied.transformers,
          e2_tf1: { type: 'input', priority: 1 },
        },
      }
      const syncedCopy = applyEntityTransformerSync(withCopyEdit, 'e2')
      const syncedLinked = applyEntityTransformerSync(syncedCopy, 'e1')
      expect(syncedLinked.entities[0]?.transformers).toEqual(['p1_t1'])
      expect(syncedLinked.entities[1]?.transformers).toEqual(['e2_tf0', 'e2_tf1'])
      expect(syncedLinked.transformerPipes?.p1?.stageIds).toEqual(['p1_t1'])
    })

    it('seeds binding params from paramDefs defaults on assign', () => {
      const pipeWithDefs = {
        ...samplePipe,
        paramDefs: [{ key: 'speed', type: 'number' as const, default: 42 }],
      }
      const next = assignPipeToEntity(worldWithPipe, 'e1', pipeWithDefs, 'linked')
      const e1 = next.entities.find((e) => e.id === 'e1')
      expect(e1?.transformerPipeStack?.[0]?.params).toEqual({ speed: 42 })
    })
  })

  describe('decoupleEntityFromPipe', () => {
    it('clones registry and clears link', () => {
      const linked = assignPipeToEntity(worldWithPipe, 'e1', samplePipe, 'linked')
      const next = decoupleEntityFromPipe(linked, 'e1')
      const e1 = next.entities.find((e) => e.id === 'e1')
      expect(e1?.transformers?.[0]).not.toBe('p1_t1')
      expect(e1?.transformerPipeStack).toBeUndefined()
      expect(next.transformers?.[e1!.transformers![0]!]).toBeDefined()
    })
  })

  describe('deletePipeFromWorld', () => {
    it('removes pipe and clears all entity links', () => {
      const worldWithPipe = {
        ...baseWorld,
        transformerPipes: { p1: samplePipe },
        entities: baseWorld.entities.map((e) => ({
          ...e,
          transformerPipeStack: [{ pipeId: 'p1' }],
        })),
      }
      const next = deletePipeFromWorld(worldWithPipe, 'p1')
      expect(next.transformerPipes?.p1).toBeUndefined()
      expect(next.entities.every((e) => e.transformerPipeStack === undefined)).toBe(true)
    })
  })

  describe('deletePipeFromWorld cascade', () => {
    const cascadeWorld = (): RennWorld => ({
      version: '1',
      world: {},
      entities: [
        { id: 'e1', name: 'E1', transformers: ['a', 'b', 'x'], transformerPipeStack: [{ pipeId: 'outer' }] },
        { id: 'e2', name: 'E2', transformers: ['a'], transformerPipeStack: [{ pipeId: 'other' }] },
      ],
      transformers: {
        a: { type: 'custom', name: 'A', code: '' },
        b: { type: 'custom', name: 'B', code: '' },
        x: { type: 'custom', name: 'Ungrouped', code: '' },
      },
      transformerPipes: {
        outer: { id: 'outer', name: 'Outer', stageIds: [], stages: [], members: [{ kind: 'pipe', pipeId: 'inner' }, { kind: 'stage', stageId: 'b' }] },
        inner: { id: 'inner', name: 'Inner', stageIds: ['a'], stages: [], members: [{ kind: 'stage', stageId: 'a' }] },
        other: { id: 'other', name: 'Other', stageIds: ['a'], stages: [], members: [{ kind: 'stage', stageId: 'a' }] },
      },
    })

    it('deletes contained stages instead of leaving them top-level', () => {
      const w = cascadeWorld()
      delete w.transformerPipes!.other
      w.entities = [w.entities[0]!]
      const next = deletePipeFromWorld(w, 'outer')
      expect(next.transformerPipes).toEqual({})
      expect(Object.keys(next.transformers!)).toEqual(['x'])
      expect(next.entities[0]!.transformers).toEqual(['x'])
    })

    it('keeps nested pipes and stages that something else still references', () => {
      const w = cascadeWorld()
      w.transformerPipes!.other!.members = [{ kind: 'pipe', pipeId: 'inner' }]
      const next = deletePipeFromWorld(w, 'outer')
      expect(Object.keys(next.transformerPipes!).sort()).toEqual(['inner', 'other'])
      expect(Object.keys(next.transformers!).sort()).toEqual(['a', 'x'])
      expect(next.entities[0]!.transformers).toEqual(['a', 'x'])
    })

    it('keeps a deleted pipe stage independently used by another entity at top level', () => {
      const world: RennWorld = {
        version: '1', world: {},
        entities: [
          { id: 'pipeUser', transformers: ['shared'], transformerPipeStack: [{ pipeId: 'pipe' }] },
          { id: 'topLevelUser', transformers: ['shared'] },
        ],
        transformers: { shared: { type: 'input' } },
        transformerPipes: {
          pipe: { id: 'pipe', name: 'Pipe', stageIds: ['shared'], stages: [{ type: 'input' }], members: [{ kind: 'stage', stageId: 'shared' }] },
        },
      }
      const next = deletePipeFromWorld(world, 'pipe')
      expect(next.transformerPipes?.pipe).toBeUndefined()
      expect(next.entities[0]?.transformers).toEqual([])
      expect(next.entities[1]?.transformers).toEqual(['shared'])
      expect(next.transformers?.shared).toEqual(world.transformers?.shared)
    })

    it('keeps a stage used by a surviving local pipe binding', () => {
      const world: RennWorld = {
        version: '1', world: {},
        entities: [
          { id: 'pipeUser', transformers: ['shared'], transformerPipeStack: [{ pipeId: 'removed' }] },
          { id: 'localUser', transformers: ['shared'], transformerPipeStack: [{ pipeId: 'kept', localStageIds: ['shared'] }] },
        ],
        transformers: { shared: { type: 'input' } },
        transformerPipes: {
          removed: { id: 'removed', name: 'Removed', stageIds: ['shared'], stages: [{ type: 'input' }] },
          kept: { id: 'kept', name: 'Kept', stageIds: [], stages: [] },
        },
      }
      const next = deletePipeFromWorld(world, 'removed')
      expect(next.entities[1]?.transformers).toEqual(['shared'])
      expect(next.transformers?.shared).toEqual(world.transformers?.shared)
    })
  })

  describe('clonePipeTreeForEntityCopy', () => {
    it('clones nested manifolds and remaps stage ids', () => {
      const manifoldWorld: RennWorld = {
        ...worldWithPipe,
        transformerPipes: {
          root: {
            id: 'root',
            name: 'Root',
            stageIds: ['s1'],
            stages: [{ type: 'input', priority: 0 }],
            members: [
              { kind: 'stage', stageId: 's1' },
              { kind: 'pipe', pipeId: 'child' },
            ],
          },
          child: {
            id: 'child',
            name: 'Child',
            stageIds: ['s2'],
            stages: [{ type: 'car2', priority: 1 }],
            members: [{ kind: 'stage', stageId: 's2' }],
          },
        },
        transformers: {
          s1: { type: 'input', priority: 0 },
          s2: { type: 'car2', priority: 1 },
        },
      }
      const { world: next, rootPipeId, flatStageIds } = clonePipeTreeForEntityCopy(
        manifoldWorld,
        'e1',
        manifoldWorld.transformerPipes!.root!,
      )
      expect(rootPipeId).not.toBe('root')
      expect(next.transformerPipes?.[rootPipeId]?.name).toBe('Root (copy)')
      expect(flatStageIds).toHaveLength(2)
      expect(flatStageIds.every((id) => id.startsWith('e1_tf'))).toBe(true)
      expect(next.transformerPipes?.[rootPipeId]?.members?.some((m) => m.kind === 'pipe')).toBe(true)
    })
  })

  describe('savePipeFromEntity', () => {
    it('creates a new pipe and links it in linked mode', () => {
      const next = savePipeFromEntity(baseWorld, 'e1', 'New Pipe', 'linked')
      const pipeId = Object.keys(next.transformerPipes || {})[0]!
      const pipe = next.transformerPipes![pipeId]!
      expect(pipe.name).toBe('New Pipe')
      expect(pipe.stageIds).toEqual(['t1'])
      expect(pipe.stages[0]).toMatchObject(baseWorld.transformers!.t1!)
      expect(pipeId).toBe('new_pipe')
      expect(next.entities.find((e) => e.id === 'e1')?.transformerPipeStack).toEqual([
        { pipeId, enabled: true },
      ])
    })
  })
})
