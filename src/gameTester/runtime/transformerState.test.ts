import { describe, expect, it } from 'vitest'
import { CustomCodeTransformer } from '@/transformers/customCodeTransformer'
import { createMockTransformInput } from '@/test/helpers/transformer'
import { captureGameTesterTransformerState, restoreGameTesterTransformerState } from './transformerState'

const config = {
  type: 'custom',
  code: 'function transform(input, dt, params, state) { state.count = (state.count ?? 0) + 1; return { impulse: [state.count, 0, 0] }; }',
}
const source = (stage: CustomCodeTransformer) => ({
  get: (id: string) => id === 'entity' ? { transformerChain: { getInConfigOrder: () => [stage] } } : undefined,
})

describe('transformer save state', () => {
  it('continues a custom stage after restoring a fresh instance', () => {
    const first = new CustomCodeTransformer(config)
    const input = createMockTransformInput({ entityId: 'entity' })
    first.transform(input, 0.1)
    first.transform(input, 0.1)
    const saved = captureGameTesterTransformerState(source(first), ['entity'])
    expect(saved.unsupported).toEqual([])
    const expected = first.transform(input, 0.1).impulse
    const fresh = new CustomCodeTransformer(config)
    expect(restoreGameTesterTransformerState(source(fresh), saved.states)).toEqual([])
    expect(fresh.transform(input, 0.1).impulse).toEqual(expected)
    expect(expected).toEqual([3, 0, 0])
  })

  it('reports missing stages and state that cannot be exported', () => {
    const stage = new CustomCodeTransformer({ type: 'custom', code: 'function transform(input, dt, params, state) { state.callback = () => 1; return {}; }' })
    stage.transform(createMockTransformInput(), 0.1)
    const saved = captureGameTesterTransformerState(source(stage), ['entity'])
    expect(saved.unsupported).toHaveLength(1)
    expect(restoreGameTesterTransformerState({ get: () => undefined }, saved.states)).toHaveLength(1)
  })
})
