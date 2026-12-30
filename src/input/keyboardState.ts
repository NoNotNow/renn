import type { RawKeyboardState } from '@/types/transformer'

export function emptyKeyboardState(): RawKeyboardState {
  return {
    w: false, a: false, s: false, d: false, space: false, shift: false,
    arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false,
  }
}

/** Physical and virtual keys have independent lifetimes, including when both hold the same key. */
export function mergeKeyboardStates(physical: RawKeyboardState, virtual: RawKeyboardState): RawKeyboardState {
  const merged = { ...physical }
  for (const key of Object.keys(merged) as (keyof RawKeyboardState)[]) {
    merged[key] = physical[key] || virtual[key]
  }
  return merged
}
