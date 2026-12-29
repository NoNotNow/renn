import { describe, expect, it } from 'vitest'
import type { TransformerConfig } from '@/types/transformer'
import { rebaseStageConfig } from './rebaseStageConfig'

describe('rebaseStageConfig', () => {
  it('keeps a flushed code edit when toggling the same stage', () => {
    const base: TransformerConfig = { type: 'custom', code: 'return 1', enabled: true }
    const current = { ...base, code: 'return 2' }
    expect(rebaseStageConfig(base, current, { ...base, enabled: false }))
      .toEqual({ type: 'custom', code: 'return 2', enabled: false })
  })

  it('merges changed nested parameters and respects removed fields', () => {
    const base: TransformerConfig = { type: 'custom', params: { speed: 1, gain: 2 }, name: 'Old' }
    const current = { ...base, params: { speed: 3, gain: 2 } }
    const edited: TransformerConfig = { type: 'custom', params: { speed: 1, gain: 4 } }
    expect(rebaseStageConfig(base, current, edited))
      .toEqual({ type: 'custom', params: { speed: 3, gain: 4 } })
  })

  it('replaces the full configuration when the stage type changes', () => {
    const base: TransformerConfig = { type: 'custom', code: 'return 1' }
    const next: TransformerConfig = { type: 'input' }
    expect(rebaseStageConfig(base, { ...base, code: 'return 2' }, next)).toEqual(next)
  })
})
