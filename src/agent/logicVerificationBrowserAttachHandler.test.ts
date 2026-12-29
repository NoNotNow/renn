import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLogicVerificationBrowserAttachHandler } from '@/agent/logicVerificationBrowserAttachHandler'
import {
  isLogicVerificationExclusiveStepping,
  resetLogicVerificationExclusiveSteppingForTests,
} from '@/agent/logicVerificationExclusiveStepping'
import {
  LogicVerificationHost,
  type LogicVerificationInputScript,
  type LogicVerificationLiveSceneConfig,
} from '@/agent/logicVerificationHost'

function makeHost() {
  let simTime = 0
  let stepCount = 0
  let physicsSteps = 0
  const keys: { w: boolean; d: boolean }[] = []
  const snapshot = () => ({ simTime, stepCount, poses: {} })
  return {
    keys,
    getPhysicsSteps: () => physicsSteps,
    liveFrame: () => { if (!isLogicVerificationExclusiveStepping()) physicsSteps += 1 },
    getDt: () => 0.25,
    getSimTime: () => simTime,
    getStepCount: () => stepCount,
    snapshot,
    dispose: vi.fn(),
    registerObservationProbes: vi.fn(),
    startObservationRun: vi.fn(),
    getObservationTimeline: () => [],
    getObservationSession: () => ({
      getCompileErrors: () => [],
      getRuntimeErrors: () => new Map(),
    }),
    runSteps: vi.fn((count: number, script?: LogicVerificationInputScript) => {
      for (let i = 0; i < count; i += 1) {
        const input = script?.({ stepIndex: stepCount, simTime, dt: 0.25 })
        keys.push({ w: input?.keys.w ?? false, d: input?.keys.d ?? false })
        physicsSteps += 1
        stepCount += 1
        simTime += 0.25
      }
      return snapshot()
    }),
  }
}

const config = {} as LogicVerificationLiveSceneConfig
const macro = {
  durationSimSec: 2,
  steps: [
    { atSimTime: 0.5, inputKeys: { w: true } },
    { atSimTime: 1, inputKeys: { d: true } },
  ],
  segmentWallPauseMs: 100,
}

beforeEach(() => {
  vi.useFakeTimers()
  resetLogicVerificationExclusiveSteppingForTests()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  resetLogicVerificationExclusiveSteppingForTests()
})

function attachHost(host: ReturnType<typeof makeHost>) {
  vi.spyOn(LogicVerificationHost, 'adoptLiveScene').mockReturnValue(host as unknown as LogicVerificationHost)
  const handler = createLogicVerificationBrowserAttachHandler()
  handler.adoptScene(config)
  return handler
}

describe('attached timed verification macro', () => {
  it('keeps live physics paused across wall pauses and resumes with the scheduled input', async () => {
    const host = makeHost()
    const handler = attachHost(host)
    const result = handler.dispatchRpc('run_timed_macro', macro)
    await vi.advanceTimersByTimeAsync(0)
    expect(host.getSimTime()).toBe(0.5)
    expect(isLogicVerificationExclusiveStepping()).toBe(true)
    host.liveFrame()
    expect(host.getPhysicsSteps()).toBe(2)

    await vi.advanceTimersByTimeAsync(100)
    expect(host.getSimTime()).toBe(1)
    expect(isLogicVerificationExclusiveStepping()).toBe(true)
    host.liveFrame()
    expect(host.getPhysicsSteps()).toBe(4)

    await vi.advanceTimersByTimeAsync(100)
    await expect(result).resolves.toMatchObject({ endedSimTime: 2 })
    expect(host.keys).toEqual([
      { w: false, d: false }, { w: false, d: false },
      { w: true, d: false }, { w: true, d: false },
      ...Array.from({ length: 4 }, () => ({ w: false, d: true })),
    ])
    expect(isLogicVerificationExclusiveStepping()).toBe(false)
    host.liveFrame()
    expect(host.getPhysicsSteps()).toBe(9)
    handler.disposeHost()
  })

  it('releases exclusive stepping when a step fails', async () => {
    const host = makeHost()
    host.runSteps.mockImplementationOnce(() => { throw new Error('step failed') })
    const handler = attachHost(host)
    await expect(handler.dispatchRpc('run_timed_macro', macro)).rejects.toThrow('step failed')
    expect(isLogicVerificationExclusiveStepping()).toBe(false)
    handler.disposeHost()
  })

  it('aborts on host replacement without stepping the disposed or replacement host', async () => {
    const first = makeHost()
    const second = makeHost()
    const adopt = vi.spyOn(LogicVerificationHost, 'adoptLiveScene')
      .mockReturnValueOnce(first as unknown as LogicVerificationHost)
      .mockReturnValueOnce(second as unknown as LogicVerificationHost)
    const handler = createLogicVerificationBrowserAttachHandler()
    handler.adoptScene(config)
    const result = handler.dispatchRpc('run_timed_macro', macro)
    const rejected = expect(result).rejects.toThrow('The verification scene changed before the timed macro finished.')
    await vi.advanceTimersByTimeAsync(0)
    expect(first.getSimTime()).toBe(0.5)
    expect(isLogicVerificationExclusiveStepping()).toBe(true)
    handler.adoptScene(config)
    await rejected
    expect(first.dispose).toHaveBeenCalledOnce()
    expect(adopt).toHaveBeenCalledTimes(2)
    expect(isLogicVerificationExclusiveStepping()).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(first.runSteps).toHaveBeenCalledTimes(1)
    expect(second.runSteps).not.toHaveBeenCalled()
    handler.disposeHost()
  })

  it('rejects concurrent macros and releases the lease when disposed', async () => {
    const host = makeHost()
    const handler = attachHost(host)
    const result = handler.dispatchRpc('run_timed_macro', macro)
    const rejected = expect(result).rejects.toThrow('The verification scene changed before the timed macro finished.')
    await vi.advanceTimersByTimeAsync(0)
    await expect(handler.dispatchRpc('run_timed_macro', macro)).rejects.toThrow('A timed verification macro is already running.')
    handler.disposeHost()
    await rejected
    expect(isLogicVerificationExclusiveStepping()).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(host.runSteps).toHaveBeenCalledTimes(1)
  })
})
