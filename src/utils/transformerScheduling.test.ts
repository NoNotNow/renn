import { describe, expect, it } from 'vitest'
import type { RennWorld } from '@/types/world'
import type { PipeNavPathSegment } from '@/types/pipeNav'
import { resolveEntityStageRuntime } from './pipeStageResolve'
import { patchScopeScheduling, resolveScopeScheduling } from './transformerScheduling'

const root: PipeNavPathSegment[] = [{ kind: 'stack', index: 0 }]
const nested: PipeNavPathSegment[] = [...root, { kind: 'member', pipeId: 'root', memberIndex: 0 }]
const leaf: PipeNavPathSegment[] = [...nested, { kind: 'member', pipeId: 'child', memberIndex: 0 }]

function fixture(): RennWorld {
  return {
    version: '1', world: {},
    entities: [
      { id: 'a', transformers: ['input', 'custom', 'sibling'], transformerPipeStack: [{ pipeId: 'root', scheduling: { tickEveryFrame: 3 } }] },
      { id: 'b', transformers: ['input', 'custom', 'sibling'], transformerPipeStack: [{ pipeId: 'root' }] },
    ],
    transformers: {
      input: { type: 'input', scheduling: { tickMaxDt: 0.2 }, params: { sensitivity: 2 } },
      custom: { type: 'custom', code: 'return {}', params: { tickEvery: 6, radius: 5 } },
      sibling: { type: 'car2' },
    },
    transformerPipes: {
      root: { id: 'root', name: 'Root', stageIds: [], stages: [], scheduling: { tickEvery: 2 }, members: [
        { kind: 'pipe', pipeId: 'child', scheduling: { tickMaxDt: 0.4 } },
        { kind: 'stage', stageId: 'sibling' },
      ] },
      child: { id: 'child', name: 'Child', stageIds: [], stages: [], scheduling: { tickEveryFrame: 4 }, members: [
        { kind: 'stage', stageId: 'input' },
        { kind: 'stage', stageId: 'custom' },
      ] },
    },
  }
}

describe('framework scheduling scopes', () => {
  it('inherits through nested pipes for built-ins and custom stages, independently per binding', () => {
    const world = fixture()
    const [a, b] = world.entities
    const configs = resolveEntityStageRuntime(world, a!).runtimeConfigs()!
    expect(configs.map(c => c.scheduling)).toEqual([
      { tickEvery: 2, tickEveryFrame: 4, tickMaxDt: 0.2 },
      { tickEvery: 2, tickEveryFrame: 4, tickMaxDt: 0.4 },
      { tickEvery: 2, tickEveryFrame: 3 },
    ])
    expect(configs[0]?.params).toEqual({ sensitivity: 2 })
    expect(configs[1]?.params).toEqual({ tickEvery: 6, radius: 5 })
    expect(resolveEntityStageRuntime(world, b!).runtimeConfigs()?.[2]?.scheduling).toEqual({ tickEvery: 2 })
  })

  it('overrides a descendant locally and resets back to its inherited value', () => {
    const world = fixture()
    const a = world.entities[0]!
    const changed = patchScopeScheduling(a, nested, { tickEveryFrame: 8 })
    const changedWorld = { ...world, entities: [changed, world.entities[1]!] }
    expect(resolveScopeScheduling(changedWorld, changed, leaf).effective).toEqual({ tickEvery: 2, tickEveryFrame: 8, tickMaxDt: 0.2 })
    expect(resolveScopeScheduling(changedWorld, world.entities[1]!, leaf).effective.tickEveryFrame).toBe(4)
    const reset = patchScopeScheduling(changed, nested, {})
    expect(resolveScopeScheduling({ ...world, entities: [reset] }, reset, leaf).effective.tickEveryFrame).toBe(4)
  })

  it('migrates legacy scope values on edit and clears them on reset', () => {
    const world = fixture()
    const a = { ...world.entities[0]!, transformerPipeStack: [{
      pipeId: 'root', params: { tickEvery: 9, other: 1 },
      scopeParams: { 'stack:0/member:root:0': { tickEveryFrame: 7, other: 2 } },
    }] }
    const changed = patchScopeScheduling(a, nested, { tickEveryFrame: 5 })
    expect(changed.transformerPipeStack?.[0]?.scopeParams?.['stack:0/member:root:0']).toEqual({ other: 2 })
    const reset = patchScopeScheduling(changed, nested, {})
    expect(resolveScopeScheduling(world, reset, nested).effective.tickEveryFrame).toBe(4)
    const rootReset = patchScopeScheduling(reset, root, {})
    expect(rootReset.transformerPipeStack?.[0]?.params).toEqual({ other: 1 })
    expect(resolveScopeScheduling(world, rootReset, root).effective.tickEvery).toBe(2)
  })

  it('preserves legacy custom scheduling without enabling it on built-in siblings', () => {
    const world = fixture()
    const child = world.transformerPipes!.child!
    world.transformerPipes!.child = { ...child, scheduling: undefined }
    world.transformerPipes!.root = { ...world.transformerPipes!.root!, scheduling: undefined }
    const a = { ...world.entities[0]!, transformerPipeStack: [{ pipeId: 'root', params: { tickEveryFrame: 3 } }] }
    const configs = resolveEntityStageRuntime(world, a).runtimeConfigs()!
    expect(configs[0]?.scheduling).toEqual({ tickMaxDt: 0.2 })
    expect(configs[1]?.scheduling).toEqual({ tickEvery: 6, tickEveryFrame: 3, tickMaxDt: 0.4 })
    expect(configs[2]?.scheduling).toBeUndefined()
    expect(resolveScopeScheduling(world, a, [...nested, { kind: 'member', pipeId: 'child', memberIndex: 1 }]).effective)
      .toEqual({ tickEvery: 6, tickEveryFrame: 3, tickMaxDt: 0.4 })
  })
})
