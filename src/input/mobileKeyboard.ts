import type { RawKeyboardState, TransformerConfig } from '@/types/transformer'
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

/** A drag from the touch-down point selects one of eight directions. */
export function keysForStick(group: MobileKeyGroup, dx: number, dy: number): Partial<RawKeyboardState> {
  const [up, left, down, right] = group === 'wasd'
    ? ['w', 'a', 's', 'd'] as const
    : ['arrowUp', 'arrowLeft', 'arrowDown', 'arrowRight'] as const
  const distance = Math.hypot(dx, dy)
  if (distance < 9) return {}
  const horizontal = Math.abs(dx) >= distance * 0.3826834324
  const vertical = Math.abs(dy) >= distance * 0.3826834324
  return {
    [left]: horizontal && dx < 0,
    [right]: horizontal && dx > 0,
    [up]: vertical && dy < 0,
    [down]: vertical && dy > 0,
  }
}

export function setMobileDirection(state: RawKeyboardState, group: MobileKeyGroup, keys: Partial<RawKeyboardState>): void {
  for (const key of group === 'wasd' ? WASD_KEYS : ARROW_KEYS) state[key] = Boolean(keys[key])
}
