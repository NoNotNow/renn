/** Individual elements of the game HUD. The master HUD switch remains separate. */
export interface HudVisibility {
  rearViewMirror: boolean
  steeringWheel: boolean
  speedometer: boolean
  score: boolean
  damage: boolean
  minimap: boolean
}

export const DEFAULT_HUD_VISIBILITY: HudVisibility = {
  rearViewMirror: true,
  steeringWheel: true,
  speedometer: true,
  score: true,
  damage: true,
  minimap: true,
}

/** Accept older or incomplete stored preferences without hiding new elements. */
export function resolveHudVisibility(value: unknown): HudVisibility {
  const resolved = { ...DEFAULT_HUD_VISIBILITY }
  if (!value || typeof value !== 'object') return resolved
  for (const key of Object.keys(resolved) as (keyof HudVisibility)[]) {
    const stored = (value as Record<string, unknown>)[key]
    if (typeof stored === 'boolean') resolved[key] = stored
  }
  return resolved
}
