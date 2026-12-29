import { describe, it, expect } from 'vitest'
import { prepareWorldForLogicVerification } from '@/agent/prepareWorldForLogicVerification'
import { loadAgentVerificationCarWorld } from '@/agent/fixtures/agentVerificationCarWorld'

describe('prepareWorldForLogicVerification', () => {
  it('migrates fixture world the same as bundle import prep', () => {
    const raw = structuredClone(loadAgentVerificationCarWorld()) as unknown as Record<string, unknown>
    const prepared = prepareWorldForLogicVerification(raw)
    expect(prepared.entities.some((e) => e.id === 'car')).toBe(true)
    expect(prepared.transformers).toBeDefined()
  })

  it('migrates ordered legacy pipe bindings and distance culling without mutating the source', () => {
    const raw = {
      version: '1.0',
      world: { distanceCulling: { radius: 100, minSize: 2 } },
      entities: [
        { id: 'legacy', bodyType: 'static', shape: { type: 'sphere', radius: 1 }, transformerPipe: 'pipe_a' },
        { id: 'override', bodyType: 'static', shape: { type: 'sphere', radius: 1 }, transformerPipeStack: [{ pipeId: 'pipe_a', params: { speed: 9 } }] },
      ],
      transformerPipes: {
        pipe_a: { id: 'pipe_a', name: 'Pipe', stageIds: [], stages: [], defaultParams: { speed: 1 } },
      },
    }
    const original = structuredClone(raw)
    const prepared = prepareWorldForLogicVerification(raw)
    expect(raw).toEqual(original)
    expect(prepared.entities[0]?.transformerPipeStack).toEqual([{ pipeId: 'pipe_a', params: { speed: 1 } }])
    expect(prepared.entities[1]?.transformerPipeStack).toEqual([{ pipeId: 'pipe_a', params: { speed: 9 } }])
    expect(prepared.entities[0]).not.toHaveProperty('transformerPipe')
    expect(prepared.transformerPipes?.pipe_a).not.toHaveProperty('defaultParams')
    expect(prepared.world.distanceCulling).toEqual({ maxDistance: 100, minSizeDistanceRatio: 0.02 })
    expect(prepareWorldForLogicVerification(prepared)).toEqual(prepared)
  })

})
