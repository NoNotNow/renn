import { describe, expect, it } from 'vitest'
import { LogicVerificationHost } from '@/agent/logicVerificationHost'
import type { RennWorld } from '@/types/world'

function scriptedWorld(): RennWorld {
  return {
    version: '1.0',
    world: { gravity: [0, 0, 0] },
    entities: [
      { id: 'actor', bodyType: 'dynamic', mass: 1, shape: { type: 'box', width: 1, height: 1, depth: 1 }, position: [0, 0, 0], avatar: { enabled: true }, scripts: ['spawn', 'update', 'timer'] },
      { id: 'vehicle', bodyType: 'dynamic', mass: 1, shape: { type: 'box', width: 1, height: 1, depth: 1 }, position: [10, 0, 0], avatar: { enabled: true } },
    ],
    scripts: {
      spawn: { event: 'onSpawn', source: 'ctx.setScore(ctx.getScore() + 10); ctx.setPosition(undefined, 5, 0, 0)' },
      update: { event: 'onUpdate', source: 'ctx.encounter ??= { ticks: 0 }; ctx.encounter.ticks++; ctx.encounter.time = ctx.time; ctx.encounter.avatar = ctx.getCurrentAvatar(); ctx.setDamage(ctx.encounter.ticks); if (ctx.encounter.ticks === 2) ctx.setCurrentAvatar("vehicle")' },
      timer: { event: 'onTimer', interval: .25, source: 'ctx.setScore(ctx.getScore() + 1)' },
    },
  }
}

describe('optional headless Play scripts', () => {
  it('leaves default verification mode and pose behavior unchanged', async () => {
    const host = await LogicVerificationHost.create({ world: scriptedWorld(), dt: .1 })
    try {
      expect(host.captureGameTesterScripts()).toBeNull()
      expect(host.getControlledEntityId()).toBeNull()
      host.runSteps(3)
      expect(host.snapshot().poses.actor?.position).toEqual([0, 0, 0])
    } finally { host.dispose() }
  })

  it('continues a checkpoint script context, timer, HUD, avatar and simulation clock without re-running spawn', async () => {
    const original = await LogicVerificationHost.create({ world: scriptedWorld(), dt: .1, gameTesterScripts: 'run', controlledEntityId: 'actor' })
    let restored: LogicVerificationHost | null = null
    try {
      expect(original.snapshot().poses.actor?.position).toEqual([5, 0, 0])
      original.runSteps(2)
      expect(original.getControlledEntityId()).toBe('vehicle')
      const scripts = original.captureGameTesterScripts()!
      expect(scripts.score).toBe(10)
      expect(scripts.damage).toBe(2)
      expect(scripts.timers[0]?.elapsed).toBeCloseTo(.2)
      restored = await LogicVerificationHost.create({ world: scriptedWorld(), dt: .1, gameTesterScripts: 'restore', controlledEntityId: original.getControlledEntityId() })
      expect(restored.snapshot().poses.actor?.position).toEqual([0, 0, 0])
      expect(restored.getControlledEntityId()).toBe('vehicle')
      expect(restored.captureGameTesterScripts()?.score).toBe(0)
      restored.restoreGameTesterClock(original.getStepCount(), original.getSimTime())
      expect(restored.restoreGameTesterScripts(scripts)).toEqual([])
      restored.runSteps(1)
      expect(restored.getStepCount()).toBe(3)
      expect(restored.getSimTime()).toBeCloseTo(.3)
      expect(restored.getLiveSceneConfig().controlledEntityIdRef?.current).toBe('vehicle')
      const after = restored.captureGameTesterScripts()!
      expect(after.score).toBe(11)
      expect(after.damage).toBe(3)
      expect(after.timers[0]?.elapsed).toBeCloseTo(.05)
      expect(after.contexts?.find(item => item.scriptId === 'update')?.values.encounter).toEqual({ ticks: 3, time: .30000000000000004, avatar: 'vehicle' })
    } finally {
      restored?.dispose()
      original.dispose()
    }
  })
})
