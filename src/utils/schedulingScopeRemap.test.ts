import { describe, expect, it } from 'vitest'
import type { RennWorld } from '@/types/world'
import {
  decoupleStackBindingToCopy,
  deletePipeMember,
  moveMemberStage,
  moveMemberPipe,
  reorderPipeMembers,
  reorderStackBindings,
  wrapEverythingIntoPipe,
} from '@/utils/pipeNavMutations'
import { patchScopeScheduling, resolveScopeScheduling } from '@/utils/transformerScheduling'
import { assignPipeToEntity } from '@/utils/commitTransformerConfigsToWorld'

function fixture(): RennWorld {
  return {
    version: '1',
    world: {},
    entities: [{
      id: 'e',
      transformers: ['a', 'b', 'c'],
      transformerPipeStack: [{
        pipeId: 'outer',
        scheduling: { tickEvery: 3 },
        scopeScheduling: {
          'stack:0/member:outer:0': { tickEvery: 5 },
          'stack:0/member:outer:1/member:inner:0': { tickMaxDt: 0.2 },
        },
        scopeParams: {
          'stack:0/member:outer:0': { gain: 4 },
          'stack:0/member:outer:1/member:inner:0': { gain: 9 },
        },
      }, { pipeId: 'other', scheduling: { tickEveryFrame: 2 } }],
    }],
    transformers: { a: { type: 'custom' }, b: { type: 'custom' }, c: { type: 'custom' } },
    transformerPipes: {
      outer: {
        id: 'outer', name: 'Outer', stageIds: ['a'], stages: [],
        members: [{ kind: 'stage', stageId: 'a', scheduling: { tickEveryFrame: 1 } }, { kind: 'pipe', pipeId: 'inner' }],
      },
      inner: { id: 'inner', name: 'Inner', stageIds: ['b'], stages: [], members: [{ kind: 'stage', stageId: 'b' }] },
      other: { id: 'other', name: 'Other', stageIds: ['c'], stages: [] },
    },
  }
}

describe('scheduling scope mutations', () => {
  it('moves overrides with stack bindings and member occurrences', () => {
    const original = fixture()
    const stackMoved = reorderStackBindings(original, 'e', 0, 1)
    expect(stackMoved.entities[0]!.transformerPipeStack![1]!.scopeScheduling).toEqual({
      'stack:1/member:outer:0': { tickEvery: 5 },
      'stack:1/member:outer:1/member:inner:0': { tickMaxDt: 0.2 },
    })
    const moved = reorderPipeMembers(stackMoved, 'outer', 0, 1)
    const binding = moved.entities[0]!.transformerPipeStack![1]!
    expect(binding.scopeScheduling).toEqual({
      'stack:1/member:outer:1': { tickEvery: 5 },
      'stack:1/member:outer:0/member:inner:0': { tickMaxDt: 0.2 },
    })
    expect(binding.scopeParams).toEqual({
      'stack:1/member:outer:1': { gain: 4 },
      'stack:1/member:outer:0/member:inner:0': { gain: 9 },
    })
    expect(original.entities[0]!.transformerPipeStack![0]!.scopeScheduling!['stack:0/member:outer:0']).toEqual({ tickEvery: 5 })
  })

  it('drops removed member overrides and shifts surviving nested scopes', () => {
    const removed = deletePipeMember(fixture(), 'e', 'outer', 0)
    const binding = removed.entities[0]!.transformerPipeStack![0]!
    expect(binding.scopeScheduling).toEqual({
      'stack:0/member:outer:0/member:inner:0': { tickMaxDt: 0.2 },
    })
    expect(binding.scopeParams).toEqual({
      'stack:0/member:outer:0/member:inner:0': { gain: 9 },
    })
  })

  it('transfers overrides when a stage moves into a nested pipe', () => {
    const moved = moveMemberStage(fixture(), 'e', 'outer', 0, 'inner', 1)
    const binding = moved.entities[0]!.transformerPipeStack![0]!
    expect(binding.scopeScheduling).toEqual({
      'stack:0/member:outer:0/member:inner:1': { tickEvery: 5 },
      'stack:0/member:outer:0/member:inner:0': { tickMaxDt: 0.2 },
    })
    expect(binding.scopeParams!['stack:0/member:outer:0/member:inner:1']).toEqual({ gain: 4 })
  })

  it('transfers nested overrides when a pipe moves to a different stack root', () => {
    const moved = moveMemberPipe(fixture(), 'e', 'outer', 1, 'other', 1)
    const stack = moved.entities[0]!.transformerPipeStack!
    expect(stack[0]!.scopeScheduling).toEqual({ 'stack:0/member:outer:0': { tickEvery: 5 } })
    expect(stack[1]!.scopeScheduling).toEqual({
      'stack:1/member:other:1/member:inner:0': { tickMaxDt: 0.2 },
    })
    expect(stack[1]!.scopeParams!['stack:1/member:other:1/member:inner:0']).toEqual({ gain: 9 })
  })

  it('preserves overrides when moving within the same pipe', () => {
    const moved = moveMemberStage(fixture(), 'e', 'outer', 0, 'outer', 2)
    expect(moved.entities[0]!.transformerPipeStack![0]!.scopeScheduling!['stack:0/member:outer:1'])
      .toEqual({ tickEvery: 5 })
  })

  it('rewrites nested scope addresses and retains defaults when decoupling', () => {
    const copied = decoupleStackBindingToCopy(fixture(), 'e', 0)
    const binding = copied.entities[0]!.transformerPipeStack![0]!
    const root = copied.transformerPipes![binding.pipeId]!
    const child = root.members![1]!
    expect(child.kind).toBe('pipe')
    if (child.kind !== 'pipe') throw new Error('Expected nested pipe')
    expect(binding.mode).toBe('copy')
    expect(binding.scheduling).toEqual({ tickEvery: 3 })
    expect(binding.scopeScheduling).toEqual({
      [`stack:0/member:${root.id}:0`]: { tickEvery: 5 },
      [`stack:0/member:${root.id}:1/member:${child.pipeId}:0`]: { tickMaxDt: 0.2 },
    })
    expect(root.members![0]!.scheduling).toEqual({ tickEveryFrame: 1 })
    expect(root.id).not.toBe('outer')
    expect(child.pipeId).not.toBe('inner')
  })

  it('preserves local scheduling when wrapping a stack into a new pipe', () => {
    const { world, pipeId } = wrapEverythingIntoPipe(fixture(), 'e', 'Wrapped')
    const binding = world.entities[0]!.transformerPipeStack![0]!
    expect(binding.scopeScheduling).toEqual({
      [`stack:0/member:${pipeId}:0`]: { tickEvery: 3 },
      [`stack:0/member:${pipeId}:0/member:outer:0`]: { tickEvery: 5 },
      [`stack:0/member:${pipeId}:0/member:outer:1/member:inner:0`]: { tickMaxDt: 0.2 },
      [`stack:0/member:${pipeId}:1`]: { tickEveryFrame: 2 },
    })
  })

  it('resets local scheduling and legacy keys while retaining unrelated params and inheritance', () => {
    const world = fixture()
    const entity = world.entities[0]!
    const binding = entity.transformerPipeStack![0]!
    binding.scopeParams!['stack:0/member:outer:0'] = { gain: 4, tickEvery: 8 }
    const path = [{ kind: 'stack', index: 0 }, { kind: 'member', pipeId: 'outer', memberIndex: 0 }] as const
    const reset = patchScopeScheduling(entity, [...path], {})
    const next = reset.transformerPipeStack![0]!
    expect(next.scopeScheduling!['stack:0/member:outer:0']).toBeUndefined()
    expect(next.scopeParams!['stack:0/member:outer:0']).toEqual({ gain: 4 })
    expect(resolveScopeScheduling(world, reset, [...path]).effective).toEqual({ tickEvery: 3, tickEveryFrame: 1 })
  })

  it('assigns linked and copied pipes with their shared scheduling defaults', () => {
    const world = fixture()
    world.transformerPipes!.outer!.scheduling = { tickEvery: 7 }
    for (const mode of ['linked', 'copy'] as const) {
      const assigned = assignPipeToEntity(world, 'e', world.transformerPipes!.outer!, mode)
      const binding = assigned.entities[0]!.transformerPipeStack![0]!
      expect(assigned.transformerPipes![binding.pipeId]!.scheduling).toEqual({ tickEvery: 7 })
      expect(resolveScopeScheduling(assigned, assigned.entities[0]!, [{ kind: 'stack', index: 0 }]).effective)
        .toEqual({ tickEvery: 7 })
    }
  })
})
