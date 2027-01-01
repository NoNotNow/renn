import type { KeyStrengths, MobileKeyboardState, TransformerConfig } from '@/types/transformer'
import type { RennWorld } from '@/types/world'
import { CHARACTER_PRESET } from '@/input/inputPresets'
import { resolveEntityStageRuntime } from '@/utils/pipeStageResolve'

export const WASD_KEYS = ['w', 'a', 's', 'd'] as const
export const ARROW_KEYS = ['arrowUp', 'arrowLeft', 'arrowDown', 'arrowRight'] as const
export type DirectionalKey = typeof WASD_KEYS[number] | typeof ARROW_KEYS[number]
export type MobileKeyGroup = 'wasd' | 'arrows'

export interface MobileKeyboardLayout {
  wasd: boolean
  arrows: boolean
  space: boolean
  shift: boolean
}

export function keyboardLayoutForConfigs(configs: TransformerConfig[]): MobileKeyboardLayout {
  const layout: MobileKeyboardLayout = { wasd: false, arrows: false, space: false, shift: false }
  for (const config of configs) {
    if (config.type !== 'input' || config.enabled === false) continue
    const keys = (config.inputMapping ?? CHARACTER_PRESET).keyboard
    if (!keys) continue
    layout.wasd ||= WASD_KEYS.some((key) => Boolean(keys[key]))
    layout.arrows ||= ARROW_KEYS.some((key) => Boolean(keys[key]))
    layout.space ||= Boolean(keys.space)
    layout.shift ||= Boolean(keys.shift)
  }
  return layout
}

/** Match the input stages available to the current avatar, or all entities in worlds without an avatar. */
export function getMobileKeyboardLayout(world: RennWorld, avatarId: string | null): MobileKeyboardLayout {
  const entities = avatarId ? world.entities.filter((entity) => entity.id === avatarId) : world.entities
  const configs = entities.flatMap((entity) => resolveEntityStageRuntime(world, entity).runtimeConfigs() ?? [])
  return keyboardLayoutForConfigs(configs)
}

/** Base pad diameter in CSS px at the default control size factor. */
export const MOBILE_PAD_SIZE = 64
/** Base finger travel (CSS px) from the pad center to full deflection. */
export const MOBILE_PAD_TRAVEL = 26
/** Diameter of the visible stick knob, independent of its travel. */
export const MOBILE_PAD_KNOB_SIZE = 19
const MOBILE_PAD_DEAD_ZONE = 4
const DIGITAL_PAD_TRAVEL = 9
/** Digital keys engage at a fraction of full deflection, so the threshold is scale-invariant. */
const DIGITAL_PAD_THRESHOLD = (DIGITAL_PAD_TRAVEL - MOBILE_PAD_DEAD_ZONE) / (MOBILE_PAD_TRAVEL - MOBILE_PAD_DEAD_ZONE)

/** Persisted control size factor shared by the scene-tools toolbar and the on-screen pads. */
export const MOBILE_CONTROL_SCALE_STORAGE_KEY = 'mobileControlScale'
export const MOBILE_CONTROL_SCALE_MIN = 0.8
export const MOBILE_CONTROL_SCALE_MAX = 1.8
export const MOBILE_CONTROL_SCALE_STEP = 0.1
/** One means today's look; every dimension below is multiplied by the factor. */
export const MOBILE_CONTROL_SCALE_DEFAULT = 1

const SCALE_STEP_DECIMALS = 1

/**
 * Snap a stored or requested factor onto the offered stepped range, so the pads never render
 * between steps and a corrupt stored value cannot collapse or explode them.
 */
export function clampMobileControlScale(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return MOBILE_CONTROL_SCALE_DEFAULT
  const snapped = Number(value.toFixed(SCALE_STEP_DECIMALS))
  return Math.min(MOBILE_CONTROL_SCALE_MAX, Math.max(MOBILE_CONTROL_SCALE_MIN, snapped))
}

/** Step the factor by a delta, staying inside the offered range. */
export function nextMobileControlScale(scale: number, delta: number): number {
  return clampMobileControlScale(clampMobileControlScale(scale) + delta)
}

/**
 * Radial pad displacement maps continuously to directional strengths.
 * `travel` is the full-deflection distance, so a scaled pad keeps the same feel: dead zone and
 * saturation distance both follow the pad instead of the other way round.
 */
export function strengthsForStick(
  group: MobileKeyGroup,
  dx: number,
  dy: number,
  travel = MOBILE_PAD_TRAVEL,
): KeyStrengths {
  const [up, left, down, right] = group === 'wasd'
    ? ['w', 'a', 's', 'd'] as const
    : ['arrowUp', 'arrowLeft', 'arrowDown', 'arrowRight'] as const
  const deadZone = travel * (MOBILE_PAD_DEAD_ZONE / MOBILE_PAD_TRAVEL)
  const distance = Math.hypot(dx, dy)
  if (distance <= deadZone) return {}
  const magnitude = Math.min(1, (distance - deadZone) / Math.max(travel - deadZone, Number.EPSILON))
  const x = dx / distance * magnitude
  const y = dy / distance * magnitude
  return {
    ...(x < 0 ? { [left]: -x } : x > 0 ? { [right]: x } : {}),
    ...(y < 0 ? { [up]: -y } : y > 0 ? { [down]: y } : {}),
  }
}

export function setMobileDirection(state: MobileKeyboardState, group: MobileKeyGroup, strengths: KeyStrengths): void {
  const values = state.strengths ??= {}
  const keys = group === 'wasd' ? WASD_KEYS : ARROW_KEYS
  const magnitude = Math.hypot(...keys.map((key) => strengths[key] ?? 0))
  const digitalActive = magnitude >= DIGITAL_PAD_THRESHOLD
  for (const key of keys) {
    const value = strengths[key] ?? 0
    // Free-camera keyboard navigation retains its eight-direction threshold.
    state[key] = digitalActive && value >= magnitude * 0.3826834324
    if (value > 0) values[key] = value
    else delete values[key]
  }
  if (!Object.keys(values).length) delete state.strengths
}
