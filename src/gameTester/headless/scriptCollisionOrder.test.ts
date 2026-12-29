import { describe, expect, it, vi } from 'vitest'
import { GameTesterHeadlessScripts } from './scriptAdapter'
import { ScriptRunner } from '@/scripts/scriptRunner'
import type { RennWorld } from '@/types/world'

describe('headless script collision order', () => {
  it('dispatches both directions before update with the current sleeping set', () => {
    const sleeping = new Set(['sleeping'])
    const world: RennWorld = { version: '1.0', world: { gravity: [0, 0, 0] }, entities: [] }
    const collisions = [{ entityIdA: 'a', entityIdB: 'b' }, { entityIdA: 'c', entityIdB: 'd' }]
    const scripts = new GameTesterHeadlessScripts({
      world, entities: [], registry: { culledSleepingEntityIds: sleeping } as never,
      physicsWorld: { getCollisions: () => collisions } as never,
      controlledEntityIdRef: { current: null }, getTime: () => 0, mode: 'restore',
    })
    const calls: unknown[][] = []
    const collision = vi.spyOn(ScriptRunner.prototype, 'runOnCollision').mockImplementation((...args) => { calls.push(['collision', ...args]) })
    const update = vi.spyOn(ScriptRunner.prototype, 'runOnUpdate').mockImplementation((...args) => { calls.push(['update', ...args]) })
    try {
      scripts.step(0.02)
      expect(calls).toEqual([
        ['collision', 'a', 'b', undefined, sleeping], ['collision', 'b', 'a', undefined, sleeping],
        ['collision', 'c', 'd', undefined, sleeping], ['collision', 'd', 'c', undefined, sleeping],
        ['update', 0.02, sleeping],
      ])
      collisions.length = 0
      calls.length = 0
      scripts.step(0.01)
      expect(calls).toEqual([['update', 0.01, sleeping]])
    } finally {
      collision.mockRestore()
      update.mockRestore()
    }
  })
})
