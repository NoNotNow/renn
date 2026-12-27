import { resolvedPixelRatio, resolvedShadowsEnabled, type WorldSettings } from '@/types/world'

/** Render below CSS resolution on phones and tablets to reduce GPU fill cost. */
export const MOBILE_RENDER_PIXEL_RATIO = 0.75

export function resolveMobileRenderSettings(settings: WorldSettings, mobilePerformance: boolean) {
  return {
    pixelRatio: mobilePerformance
      ? Math.min(resolvedPixelRatio(settings), MOBILE_RENDER_PIXEL_RATIO)
      : resolvedPixelRatio(settings),
    shadowsEnabled: !mobilePerformance && resolvedShadowsEnabled(settings),
  }
}
