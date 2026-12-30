/**
 * Input mapping engine: converts raw input to semantic actions.
 *
 * Takes RawInput and an InputMapping configuration, and produces
 * a map of action names to values (0-1 or -1-1).
 */

import type {
  RawInput,
  InputMapping,
  RawKeyboardState,
} from '@/types/transformer'

const KEYBOARD_KEYS: (keyof RawKeyboardState)[] = [
  'w', 'a', 's', 'd', 'space', 'shift', 'arrowUp', 'arrowDown', 'arrowLeft', 'arrowRight',
]

/**
 * Normalize wheel delta to -1..1 range.
 * Uses exponential smoothing to prevent jitter.
 */
function normalizeWheelDelta(delta: number, sensitivity: number = 1.0): number {
  // Scale by sensitivity and clamp
  const scaled = delta * sensitivity * 0.01 // 0.01 = rough normalization factor
  return Math.max(-1, Math.min(1, scaled))
}

/**
 * Write semantic actions into `out`. When `clearOut` is true, existing keys in `out` are removed first
 * (use false when `out` was already cleared by the caller, e.g. `clearActionRecord`).
 */
export function applyInputMappingInto(
  rawInput: RawInput,
  mapping: InputMapping,
  out: Record<string, number>,
  clearOut: boolean,
  analogActions?: Record<string, number>,
): void {
  if (clearOut) {
    for (const k of Object.keys(out)) {
      delete out[k]
    }
  }

  // Touch pads use the same configured key mappings as a keyboard, with proportional values.
  if (mapping.keyboard) {
    const sensitivity = mapping.sensitivity?.keyboard ?? 1
    const strengths = rawInput.keyStrengths
    const strongest = strengths ? new Map<string, { strength: number; analog: boolean }>() : null
    for (const key of KEYBOARD_KEYS) {
      const action = mapping.keyboard[key]
      if (!action) continue
      const analog = strengths?.[key] !== undefined
      const strength = strengths?.[key] ?? (rawInput.keys[key] ? 1 : 0)
      if (strength <= 0) continue
      if (strongest) {
        const previous = strongest.get(action)
        if (!previous || strength > previous.strength || (strength === previous.strength && !analog)) {
          strongest.set(action, { strength, analog })
        }
      } else {
        out[action] = sensitivity
        if (analogActions) delete analogActions[action]
      }
    }
    if (strongest) {
      for (const [action, { strength, analog }] of strongest) {
        out[action] = strength * sensitivity
        if (analog && analogActions) analogActions[action] = strength
        else if (analogActions) delete analogActions[action]
      }
    }
  }

  // Wheel mappings
  if (mapping.wheel) {
    const wheelSensitivity = mapping.sensitivity?.wheel ?? 1.0

    if (mapping.wheel.horizontal && rawInput.wheel.deltaX !== 0) {
      const actionName = mapping.wheel.horizontal
      out[actionName] = normalizeWheelDelta(rawInput.wheel.deltaX, wheelSensitivity)
      if (analogActions) delete analogActions[actionName]
    }

    if (mapping.wheel.vertical && rawInput.wheel.deltaY !== 0) {
      const actionName = mapping.wheel.vertical
      out[actionName] = normalizeWheelDelta(rawInput.wheel.deltaY, wheelSensitivity)
      if (analogActions) delete analogActions[actionName]
    }
  }

  // Captured character look is already a signed angular rate in radians/second.
  if (rawInput.lookYaw) out.look_yaw = rawInput.lookYaw

  // Touch drive (HUD steering-wheel drag): analog values written onto the SAME actions the
  // keys press, so saved worlds drive too. Forward/backward action names come from the saved
  // keyboard mapping (`w`/`s`); `steering_angle` is car2's analog steer action (positive =
  // left, like key `a`), consumed with rate limiting; 0 is absent so car2's binary path
  // self-centers the wheel. Non-car transformers ignore unknown action names.
  const touch = rawInput.touch
  if (touch) {
    if (touch.steer !== 0) {
      out.steering_angle = touch.steer
    }
    const forwardAction = mapping.keyboard?.w
    if (forwardAction && touch.drive > 0) {
      out[forwardAction] = touch.drive
      if (analogActions) delete analogActions[forwardAction]
    }
    const backwardAction = mapping.keyboard?.s
    if (backwardAction && touch.drive < 0) {
      out[backwardAction] = -touch.drive
      if (analogActions) delete analogActions[backwardAction]
    }
  }
}

/**
 * Apply input mapping to raw input, producing semantic actions.
 *
 * @param rawInput Raw hardware input
 * @param mapping Input mapping configuration
 * @returns Map of action names to values (0-1 for buttons, -1-1 for axes)
 */
export function applyInputMapping(
  rawInput: RawInput,
  mapping: InputMapping,
): Record<string, number> {
  const actions: Record<string, number> = {}
  applyInputMappingInto(rawInput, mapping, actions, true)
  return actions
}
