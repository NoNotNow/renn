import { describe, expect, it } from 'vitest'
import { DEFAULT_HUD_VISIBILITY, resolveHudVisibility } from './hudVisibility'

describe('HUD visibility', () => {
  it('defaults all elements to visible', () => {
    expect(Object.values(resolveHudVisibility(null)).every(Boolean)).toBe(true)
  })

  it('keeps new elements visible when loading partial or invalid preferences', () => {
    expect(resolveHudVisibility({ rearViewMirror: false, speedometer: 'false' }))
      .toEqual({ ...DEFAULT_HUD_VISIBILITY, rearViewMirror: false })
  })
})
