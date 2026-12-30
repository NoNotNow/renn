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

export const MOBILE_PAD_TRAVEL = 19
const MOBILE_PAD_DEAD_ZONE = 4
const DIGITAL_PAD_TRAVEL = 9

/** Radial pad displacement maps continuously to directional strengths. */
export function strengthsForStick(group: MobileKeyGroup, dx: number, dy: number): KeyStrengths {
  const [up, left, down, right] = group === 'wasd'
    ? ['w', 'a', 's', 'd'] as const
    : ['arrowUp', 'arrowLeft', 'arrowDown', 'arrowRight'] as const
  const distance = Math.hypot(dx, dy)
  if (distance <= MOBILE_PAD_DEAD_ZONE) return {}
  const magnitude = Math.min(1, (distance - MOBILE_PAD_DEAD_ZONE) / (MOBILE_PAD_TRAVEL - MOBILE_PAD_DEAD_ZONE))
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
  const digitalActive = magnitude >= (DIGITAL_PAD_TRAVEL - MOBILE_PAD_DEAD_ZONE) / (MOBILE_PAD_TRAVEL - MOBILE_PAD_DEAD_ZONE)
  for (const key of keys) {
    const value = strengths[key] ?? 0
    // Free-camera keyboard navigation retains its eight-direction threshold.
    state[key] = digitalActive && value >= magnitude * 0.3826834324
    if (value > 0) values[key] = value
    else delete values[key]
  }
  if (!Object.keys(values).length) delete state.strengths
}
