import { afterEach, describe, expect, it } from 'vitest'
import { LogicVerificationHost, type LogicVerificationLiveSceneConfig } from './logicVerificationHost'
import { createLogicVerificationBrowserAttachHandler } from './logicVerificationBrowserAttachHandler'
import { createHostTimedMacroRunner, executeTimedVerificationMacro } from './timedVerificationMacro'
import type { TimedMacroSampleProbe } from './timedVerificationMacro'
import type { AgentObservationProbe } from './agentObservationSession'
import {
  getTransformerTraceTargetEntityId,
  isAgentObservationTraceEntity,
  resetTransformerTraceBridgeForTests,
} from '@/runtime/transformerTraceBridge'
import { resetTransformerWatchBridgeForTests } from '@/runtime/transformerWatchBridge'
import { clearCustomTransformerRuntimeError } from '@/runtime/customTransformerErrorBridge'

function liveConfig(): LogicVerificationLiveSceneConfig {
  return {
    world: { world: {}, entities: [] },
    entities: [],
    dt: 0.1,
    registry: {
      setRawInputGetter: () => {},
      executeTransformers: () => {},
      syncFromPhysics: () => {},
      getPosition: (id: string) => [id.length, 1, 2],
      getRotation: () => [0, 0, 0],
    },
    physicsWorld: { step: () => {} },
  } as unknown as LogicVerificationLiveSceneConfig
}

const initialProbes = [
  { id: 'prior', kind: 'entityPose', entityId: 'original', intervalMs: 100 },
  { id: 'shared', kind: 'entityPose', entityId: 'old', intervalMs: 100 },
] as const
const samples = [
  { id: 'shared', kind: 'entityPose', entityId: 'replacement', intervalMs: 100 },
  { id: 'inline', kind: 'entityPose', entityId: 'extra', intervalMs: 100 },
] as const

function pose(id: string) {
  return { position: [id.length, 1, 2], rotation: [0, 0, 0] }
}

afterEach(() => {
  resetTransformerTraceBridgeForTests()
  resetTransformerWatchBridgeForTests()
  clearCustomTransformerRuntimeError()
})

describe('timed verification probe ownership', () => {
  it.each(['host', 'attached'] as const)('merges samples with registered probes on the %s path', async (path) => {
    const config = liveConfig()
    const handler = path === 'attached' ? createLogicVerificationBrowserAttachHandler() : null
    handler?.adoptScene(config)
    const host = handler?.state.host ?? LogicVerificationHost.adoptLiveScene(config)
    const register = async (probes: readonly AgentObservationProbe[]) => {
      if (handler) await handler.dispatchRpc('register_probes', { probes })
      else host.registerObservationProbes([...probes])
    }
    const macro = async (inlineSamples?: readonly TimedMacroSampleProbe[]) => {
      const options = { durationSimSec: 0.1, samples: inlineSamples ? [...inlineSamples] : undefined }
      if (handler) {
        return await handler.dispatchRpc('run_timed_macro', options) as Awaited<ReturnType<typeof executeTimedVerificationMacro>>
      }
      return executeTimedVerificationMacro(createHostTimedMacroRunner(host), options)
    }
    try {
      await register(initialProbes)
      const first = await macro(samples)
      expect(first.timeline.at(-1)?.rows).toEqual({
        prior: pose('original'), shared: pose('replacement'), inline: pose('extra'),
      })
      const second = await macro([{ id: 'inline', kind: 'entityPose', entityId: 'new', intervalMs: 100 }])
      expect(second.timeline.at(-1)?.rows).toEqual({
        prior: pose('original'), shared: pose('replacement'), inline: pose('new'),
      })
      // Ordinary registration still replaces the complete probe list.
      await register([{ id: 'only', kind: 'entityPose', entityId: 'single', intervalMs: 100 }])
      const third = await macro()
      expect(third.timeline.at(-1)?.rows).toEqual({ only: pose('single') })
    } finally {
      if (handler) handler.disposeHost()
      else host.dispose()
    }
  })

  it('updates and clears trace targets when probes change during a run', () => {
    const host = LogicVerificationHost.adoptLiveScene(liveConfig())
    try {
      host.registerObservationProbes([{ id: 'first', kind: 'trace', entityId: 'car' }])
      host.startObservationRun()
      expect(getTransformerTraceTargetEntityId()).toBe('car')
      expect(isAgentObservationTraceEntity('car')).toBe(true)

      host.registerObservationProbes([
        { id: 'second', kind: 'trace', entityId: 'boat' },
        { id: 'third', kind: 'trace', entityId: 'plane' },
      ])
      expect(getTransformerTraceTargetEntityId()).toBe('boat')
      expect(isAgentObservationTraceEntity('car')).toBe(false)
      expect(isAgentObservationTraceEntity('boat')).toBe(true)
      expect(isAgentObservationTraceEntity('plane')).toBe(true)

      host.registerObservationProbes([])
      expect(getTransformerTraceTargetEntityId()).toBeNull()
      expect(isAgentObservationTraceEntity('boat')).toBe(false)
      expect(isAgentObservationTraceEntity('plane')).toBe(false)

      host.registerObservationProbes([{ id: 'last', kind: 'trace', entityId: 'truck' }])
      host.stopObservationRun()
      expect(getTransformerTraceTargetEntityId()).toBeNull()
      expect(isAgentObservationTraceEntity('truck')).toBe(false)
    } finally {
      host.dispose()
    }
  })
})
