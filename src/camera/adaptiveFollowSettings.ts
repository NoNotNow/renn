import type { AdaptiveFollowSettings } from '@/types/world'

export const ADAPTIVE_FOLLOW_CONTROLS = {
  smoothing: { label: 'Camera responsiveness', min: 3, max: 20, step: 1, default: 9, unit: '' },
  lookAhead: { label: 'Movement lookahead', min: 0, max: 0.4, step: 0.01, default: 0.12, unit: ' s' },
  recoveryDelay: { label: 'Obstacle release delay', min: 0, max: 1, step: 0.05, default: 0.25, unit: ' s' },
  overviewHeight: { label: 'Overview height', min: 5, max: 40, step: 1, default: 16, unit: ' units' },
} as const

export type AdaptiveFollowKey = keyof typeof ADAPTIVE_FOLLOW_CONTROLS
export const ADAPTIVE_FOLLOW_KEYS = Object.keys(ADAPTIVE_FOLLOW_CONTROLS) as AdaptiveFollowKey[]

export function adaptiveFollowSettings(settings?: AdaptiveFollowSettings): Required<AdaptiveFollowSettings> {
  const result = {} as Required<AdaptiveFollowSettings>
  for (const key of ADAPTIVE_FOLLOW_KEYS) {
    const control = ADAPTIVE_FOLLOW_CONTROLS[key]
    const value = settings?.[key]
    result[key] = typeof value === 'number' && Number.isFinite(value)
      ? Math.min(control.max, Math.max(control.min, value))
      : control.default
  }
  return result
}
