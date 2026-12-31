import { describe, expect, it } from 'vitest'
import {
  DEFAULT_EXPOSURE_ADAPT_SECONDS,
  DEFAULT_EXPOSURE_ADAPT_TO_DARK_SECONDS,
  DEFAULT_EXPOSURE_COVER_DISTANCE,
  DEFAULT_EXPOSURE_MAX,
  DEFAULT_EXPOSURE_MIN,
  DEFAULT_EXPOSURE_REFERENCE_LUMINANCE,
  DEFAULT_EXPOSURE_WAKE_UP_FROM,
  DEFAULT_EXPOSURE_WAKE_UP_SECONDS,
  resolveExposureSettings,
} from '@/types/world'

describe('resolveExposureSettings', () => {
  it('is off when the world omits the setting', () => {
    expect(resolveExposureSettings(undefined)).toBeNull()
    expect(resolveExposureSettings(false)).toBeNull()
  })

  it('enables with defaults for an empty object', () => {
    expect(resolveExposureSettings({})).toEqual({
      referenceLuminance: DEFAULT_EXPOSURE_REFERENCE_LUMINANCE,
      minExposure: DEFAULT_EXPOSURE_MIN,
      maxExposure: DEFAULT_EXPOSURE_MAX,
      adaptSeconds: DEFAULT_EXPOSURE_ADAPT_SECONDS,
      adaptToDarkSeconds: DEFAULT_EXPOSURE_ADAPT_TO_DARK_SECONDS,
      coverDistance: DEFAULT_EXPOSURE_COVER_DISTANCE,
      toneMapping: 'linear',
      wakeUp: null,
    })
  })

  it('keeps authored values and defaults the rest', () => {
    const resolved = resolveExposureSettings({
      referenceLuminance: 4,
      maxExposure: 3,
      toneMapping: 'aces',
      wakeUp: { from: 0.2, seconds: 1.5 },
    })
    expect(resolved?.referenceLuminance).toBe(4)
    expect(resolved?.maxExposure).toBe(3)
    expect(resolved?.minExposure).toBe(DEFAULT_EXPOSURE_MIN)
    expect(resolved?.toneMapping).toBe('aces')
    expect(resolved?.wakeUp).toEqual({ from: 0.2, seconds: 1.5 })
  })

  it('fills a partial wake-up with the documented defaults', () => {
    expect(resolveExposureSettings({ wakeUp: {} })?.wakeUp).toEqual({
      from: DEFAULT_EXPOSURE_WAKE_UP_FROM,
      seconds: DEFAULT_EXPOSURE_WAKE_UP_SECONDS,
    })
  })

  it('treats a zero-length or disabled wake-up as no wake-up', () => {
    expect(resolveExposureSettings({ wakeUp: { seconds: 0 } })?.wakeUp).toBeNull()
    expect(resolveExposureSettings({ wakeUp: false })?.wakeUp).toBeNull()
  })

  it('clamps nonsense into a usable range instead of producing a black canvas', () => {
    const resolved = resolveExposureSettings({
      referenceLuminance: 0,
      minExposure: -2,
      maxExposure: -1,
      adaptSeconds: 0,
      adaptToDarkSeconds: Number.NaN,
      coverDistance: 0,
    })
    expect(resolved?.referenceLuminance).toBeGreaterThan(0)
    expect(resolved?.minExposure).toBeGreaterThan(0)
    expect(resolved?.maxExposure).toBeGreaterThanOrEqual(resolved!.minExposure)
    expect(resolved?.adaptSeconds).toBeGreaterThan(0)
    expect(resolved?.adaptToDarkSeconds).toBe(DEFAULT_EXPOSURE_ADAPT_TO_DARK_SECONDS)
    expect(resolved?.coverDistance).toBeGreaterThan(0)
  })

  it('falls back to the linear curve for an unknown tone mapping name', () => {
    const resolved = resolveExposureSettings({
      toneMapping: 'sepia' as unknown as 'linear',
    })
    expect(resolved?.toneMapping).toBe('linear')
  })
})
