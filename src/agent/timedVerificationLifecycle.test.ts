import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentObservationSession } from './agentObservationSession'
import { createLogicVerificationBrowserAttachHandler } from './logicVerificationBrowserAttachHandler'
import { LogicVerificationHost, type LogicVerificationLiveSceneConfig } from './logicVerificationHost'
import * as watchBridge from '@/runtime/transformerWatchBridge'
import * as traceBridge from '@/runtime/transformerTraceBridge'
import * as errorBridge from '@/runtime/customTransformerErrorBridge'
import type { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { PhysicsWorld } from '@/physics/rapierPhysics'

function makeObservedHost() {
  const registry = {
    getPosition: () => [0, 1, 2],
    getRotation: () => [0, 0, 0],
  } as unknown as RenderItemRegistry
  const physicsWorld = {} as PhysicsWorld
  const session = new AgentObservationSession({ registry, physicsWorld })
  let simTime = 0
  let stepCount = 0
  const snapshot = () => ({ simTime, stepCount, poses: {} })
  return {
    getDt: () => 0.1,
    getSimTime: () => simTime,
    getStepCount: () => stepCount,
    snapshot,
    dispose: () => session.dispose(),
    registerObservationProbes: session.registerProbes.bind(session),
    startObservationRun: session.startRun.bind(session),
    stopObservationRun: session.stopRun.bind(session),
    getObservationTimeline: () => session.getTimeline(),
    getObservationSession: () => session,
    runSteps: (count: number) => {
      for (let i = 0; i < count; i++) {
        stepCount++
        simTime = Math.round((simTime + 0.1) * 1e9) / 1e9
        session.recordAfterStep({ simTime, dt: 0.1 })
      }
      return snapshot()
    },
  }
}

function attachObservedHost() {
  const host = makeObservedHost()
  vi.spyOn(LogicVerificationHost, 'adoptLiveScene').mockReturnValue(host as unknown as LogicVerificationHost)
  const handler = createLogicVerificationBrowserAttachHandler()
  handler.adoptScene({} as LogicVerificationLiveSceneConfig)
  return { host, handler }
}

afterEach(() => {
  vi.restoreAllMocks()
  watchBridge.resetTransformerWatchBridgeForTests()
  traceBridge.resetTransformerTraceBridgeForTests()
  errorBridge.clearCustomTransformerRuntimeError()
})

describe('timed verification observation lifecycle', () => {
  it('reports the macro as active until stopped or disposed', async () => {
    const { handler } = attachObservedHost()
    try {
      await expect(handler.dispatchRpc('get_status', {})).resolves.toMatchObject({ ready: true, runActive: false })
      await handler.dispatchRpc('run_timed_macro', { durationSimSec: 0.2 })
      await expect(handler.dispatchRpc('get_status', {})).resolves.toMatchObject({ ready: true, runActive: true })
      await handler.dispatchRpc('stop_observation_run', {})
      await expect(handler.dispatchRpc('get_status', {})).resolves.toMatchObject({ ready: true, runActive: false })
      await handler.dispatchRpc('start_verification_run', {})
      await expect(handler.dispatchRpc('get_status', {})).resolves.toMatchObject({ ready: true, runActive: true })
      handler.disposeHost()
      await expect(handler.dispatchRpc('get_status', {})).resolves.toMatchObject({ ready: false, runActive: false })
    } finally {
      handler.disposeHost()
    }
  })

  it('starts fresh by default and preserves the timeline only when requested', async () => {
    const watch = vi.spyOn(watchBridge, 'subscribeTransformerWatch')
    const trace = vi.spyOn(traceBridge, 'subscribeTransformerLiveTrace')
    const errors = vi.spyOn(errorBridge, 'subscribeCustomTransformerRuntimeError')
    const { handler, host } = attachObservedHost()
    const times = () => host.getObservationTimeline().map(row => row.simTime)
    try {
      await handler.dispatchRpc('register_probes', {
        probes: [{ id: 'carPose', kind: 'entityPose', entityId: 'car', intervalMs: 100 }],
      })
      await handler.dispatchRpc('run_timed_macro', { durationSimSec: 0.2 })
      expect(times()).toEqual([0.1, 0.2])
      await handler.dispatchRpc('run_timed_macro', { durationSimSec: 0.2 })
      expect(times()).toEqual([0.3, 0.4])
      await handler.dispatchRpc('run_timed_macro', { durationSimSec: 0.2, carryOverTimeline: true })
      expect(times()).toEqual([0.3, 0.4, 0.5, 0.6])
      expect(watch).toHaveBeenCalledTimes(1)
      expect(trace).toHaveBeenCalledTimes(1)
      expect(errors).toHaveBeenCalledTimes(1)
      await handler.dispatchRpc('stop_observation_run', {})
      await handler.dispatchRpc('run_timed_macro', { durationSimSec: 0.1 })
      expect(times()).toEqual([0.7])
      expect(watch).toHaveBeenCalledTimes(2)
      expect(trace).toHaveBeenCalledTimes(2)
      expect(errors).toHaveBeenCalledTimes(2)
    } finally {
      handler.disposeHost()
    }
  })
})
