import { describe, expect, it, vi } from 'vitest'
import { LogicVerificationHost, buildScriptedRawInput } from './logicVerificationHost'
import type { RawInput } from '@/types/transformer'
import type { RennWorld } from '@/types/world'

const world: RennWorld = { version: '1.0', world: { gravity: [0, 0, 0] }, entities: [] }
const restoredInput = (): RawInput => ({
  ...buildScriptedRawInput({ w: true, shift: true }),
  wheel: { deltaX: 3, deltaY: 4, pinchDelta: 5, mouseWheelDelta: 6 },
})
const emptyWheel = { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 }

describe('restored and scripted verification input', () => {
  it('uses restored wheel input only for the first step while holding keys across calls', async () => {
    const host = await LogicVerificationHost.create({ world })
    const seen: RawInput[] = []
    const { registry } = host.getLiveSceneConfig()
    const execute = vi.spyOn(registry, 'executeTransformers').mockImplementation(() => {
      seen.push(host.getGameTesterInput())
    })
    try {
      const input = restoredInput()
      host.restoreGameTesterClock(12, 0.24, input)
      input.keys.w = false
      input.wheel.deltaX = 99
      host.runSteps(1)
      host.runSteps(2)
      expect(seen).toEqual([
        restoredInput(),
        { ...restoredInput(), wheel: emptyWheel },
        { ...restoredInput(), wheel: emptyWheel },
      ])
      expect(host.getStepCount()).toBe(15)
    } finally {
      execute.mockRestore()
      host.dispose()
    }
  })

  it('lets scripted input supersede restored input permanently', async () => {
    const host = await LogicVerificationHost.create({ world })
    const seen: RawInput[] = []
    const { registry } = host.getLiveSceneConfig()
    const execute = vi.spyOn(registry, 'executeTransformers').mockImplementation(() => {
      seen.push(host.getGameTesterInput())
    })
    try {
      host.restoreGameTesterClock(4, 0.08, restoredInput())
      const script = vi.fn(({ stepIndex }: { stepIndex: number }) => buildScriptedRawInput({ d: stepIndex === 4 }))
      host.runSteps(2, script)
      host.runSteps(1)
      expect(script.mock.calls.map(([ctx]) => ctx.stepIndex)).toEqual([4, 5])
      expect(seen).toEqual([
        buildScriptedRawInput({ d: true }), buildScriptedRawInput({}), buildScriptedRawInput({}),
      ])
    } finally {
      execute.mockRestore()
      host.dispose()
    }
  })

  it('does not consume or supersede restored input on a zero-step call', async () => {
    const host = await LogicVerificationHost.create({ world })
    try {
      host.restoreGameTesterClock(2, 0.04, restoredInput())
      const script = vi.fn(() => buildScriptedRawInput({ a: true }))
      host.runSteps(0, script)
      expect(script).not.toHaveBeenCalled()
      expect(host.getStepCount()).toBe(2)
      expect(host.getGameTesterInput()).toEqual(restoredInput())
      host.runSteps(1)
      expect(host.getGameTesterInput()).toEqual(restoredInput())
      host.runSteps(1)
      expect(host.getGameTesterInput()).toEqual({ ...restoredInput(), wheel: emptyWheel })
    } finally { host.dispose() }
  })
})
