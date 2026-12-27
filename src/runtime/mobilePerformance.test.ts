import { describe, expect, it } from 'vitest'
import { MOBILE_RENDER_PIXEL_RATIO, resolveMobileRenderSettings } from '@/runtime/mobilePerformance'
import { resolvedPixelRatio } from '@/types/world'

describe('mobile performance settings', () => {
  it('reduces resolution and disables shadows without changing the world', () => {
    const settings = { renderPixelRatio: 'high' as const, shadowsEnabled: true }
    expect(resolveMobileRenderSettings(settings, true)).toEqual({
      pixelRatio: MOBILE_RENDER_PIXEL_RATIO,
      shadowsEnabled: false,
    })
    expect(settings).toEqual({ renderPixelRatio: 'high', shadowsEnabled: true })
  })

  it('restores the world settings when the mode is off', () => {
    const settings = { renderPixelRatio: 'high' as const, shadowsEnabled: false }
    expect(resolveMobileRenderSettings(settings, false)).toEqual({
      pixelRatio: resolvedPixelRatio(settings),
      shadowsEnabled: false,
    })
    expect(resolveMobileRenderSettings({}, false).shadowsEnabled).toBe(true)
  })
})
