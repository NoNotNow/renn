import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { LogicVerificationHost, buildScriptedRawInput } from '@/agent/logicVerificationHost'
import type { RennWorld } from '@/types/world'

describe('Sky Steps parapet traversal', () => {
  async function parapetHost(yaw = 0) {
    const world = JSON.parse(readFileSync('public/exampleWorlds/sky_steps/world.json', 'utf8')) as RennWorld
    world.entities = world.entities.filter(e => ['runner', 'close-terrace-n', 'close-parapet-n', 'ground-plain'].includes(e.id))
    const runner = world.entities.find(e => e.id === 'runner')!
    runner.position = [4.87667, -0.075, 27.49123]
    runner.rotation = [0, yaw, 0]
    return LogicVerificationHost.create({ world, controlledEntityId: 'runner', dt: 1 / 60 })
  }

  it.each([[1, true, 0], [20, true, 0], [120, true, 0], [120, false, 0], [1, true, 0.15]] as const)(
    'pulls onto the parapet with jump held for %i frames, forward %s and yaw %s', async (jumpFrames, forward, yaw) => {
    const host = await parapetHost(yaw)
    const physics = host.getLiveSceneConfig().physicsWorld
    try {
      host.runSteps(10)
      const phases: string[] = []
      let landed = false
      for (let frame = 0; frame < 120; frame++) {
        host.runSteps(1, () => buildScriptedRawInput({ w: forward, arrowUp: frame < jumpFrames }))
        const state = physics.getCharacterMotionState('runner')!
        const phase = state.mantle?.phase ?? 'none'
        if (phase !== phases.at(-1)) phases.push(phase)
        if (phases.includes('climb') && !state.mantle && state.grounded &&
          physics.getBody('runner')!.translation().y > 2.2) { landed = true; break }
      }
      expect(phases).toContain('hang')
      expect(phases).toContain('climb')
      expect(landed).toBe(true)
    } finally { host.dispose() }
  })

  it('keeps hanging when forward is released during the catch', async () => {
    const host = await parapetHost()
    const physics = host.getLiveSceneConfig().physicsWorld
    try {
      host.runSteps(10)
      let caught = false
      for (let frame = 0; frame < 60; frame++) {
        host.runSteps(1, () => buildScriptedRawInput({ w: true, arrowUp: frame === 0 }))
        if (physics.getCharacterMotionState('runner')?.mantle?.phase === 'hang') { caught = true; break }
      }
      expect(caught).toBe(true)
      for (let frame = 0; frame < 90; frame++) {
        host.runSteps(1, () => buildScriptedRawInput({}))
        expect(physics.getCharacterMotionState('runner')?.mantle?.phase).toBe('hang')
      }
    } finally { host.dispose() }
  })
})
