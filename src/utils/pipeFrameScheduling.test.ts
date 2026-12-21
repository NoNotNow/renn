import { describe, expect, it } from 'vitest'
import type { RennWorld } from '@/types/world'
import { resolveEntityStageRuntime } from '@/utils/pipeStageResolve'

describe('pipe frame scheduling parameters', () => {
  it('passes a nested planning schedule to every member while leaving controls full rate', () => {
    const world: RennWorld = {
      version: '1.0',
      world: {},
      assets: {},
      scripts: {},
      transformers: {
        plan: { type: 'custom', code: 'return {}' },
        speed: { type: 'custom', code: 'return {}' },
        control: { type: 'custom', code: 'return {}' },
      },
      transformerPipes: {
        root: {
          id: 'root', name: 'Root', stageIds: [], stages: [],
          members: [
            { kind: 'pipe', pipeId: 'planning' },
            { kind: 'stage', stageId: 'control' },
          ],
        },
        planning: {
          id: 'planning', name: 'Planning', stageIds: [], stages: [],
          members: [
            { kind: 'stage', stageId: 'plan' },
            { kind: 'stage', stageId: 'speed' },
          ],
        },
      },
      entities: [{
        id: 'car', transformers: ['plan', 'speed', 'control'],
        transformerPipeStack: [{
          pipeId: 'root',
          scopeParams: { 'stack:0/member:root:0': { tickEveryFrame: 3 } },
        }],
      }],
    }
    const configs = resolveEntityStageRuntime(world, world.entities[0]!).runtimeConfigs()!
    expect(configs.map(c => c.params?.tickEveryFrame)).toEqual([3, 3, undefined])
  })
})
