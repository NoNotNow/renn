import { describe, expect, it } from 'vitest'
import {
  MOBILE_CONTROL_SCALE_DEFAULT,
  MOBILE_CONTROL_SCALE_MAX,
  MOBILE_CONTROL_SCALE_MIN,
  MOBILE_CONTROL_SCALE_STEP,
  MOBILE_PAD_TRAVEL,
  clampMobileControlScale,
  nextMobileControlScale,
  strengthsForStick,
} from './mobileKeyboard'

const SMALL_TRAVEL = MOBILE_PAD_TRAVEL * MOBILE_CONTROL_SCALE_MIN
const LARGE_TRAVEL = MOBILE_PAD_TRAVEL * MOBILE_CONTROL_SCALE_MAX

describe('mobile control size factor', () => {
  it('snaps requested values onto the offered stepped range', () => {
    expect(clampMobileControlScale(1)).toBe(MOBILE_CONTROL_SCALE_DEFAULT)
    expect(clampMobileControlScale(1.234)).toBe(1.2)
    expect(clampMobileControlScale(0.1)).toBe(MOBILE_CONTROL_SCALE_MIN)
    expect(clampMobileControlScale(9)).toBe(MOBILE_CONTROL_SCALE_MAX)
  })

  it('falls back to the default for corrupt stored values', () => {
    expect(clampMobileControlScale(undefined)).toBe(MOBILE_CONTROL_SCALE_DEFAULT)
    expect(clampMobileControlScale(null)).toBe(MOBILE_CONTROL_SCALE_DEFAULT)
    expect(clampMobileControlScale('1.4')).toBe(MOBILE_CONTROL_SCALE_DEFAULT)
    expect(clampMobileControlScale(Number.NaN)).toBe(MOBILE_CONTROL_SCALE_DEFAULT)
    expect(clampMobileControlScale(Number.POSITIVE_INFINITY)).toBe(MOBILE_CONTROL_SCALE_DEFAULT)
  })

  it('steps by whole increments and stops at the range bounds', () => {
    expect(nextMobileControlScale(1, MOBILE_CONTROL_SCALE_STEP)).toBe(1.1)
    expect(nextMobileControlScale(1.3, -MOBILE_CONTROL_SCALE_STEP)).toBe(1.2)
    expect(nextMobileControlScale(MOBILE_CONTROL_SCALE_MAX, MOBILE_CONTROL_SCALE_STEP)).toBe(MOBILE_CONTROL_SCALE_MAX)
    expect(nextMobileControlScale(MOBILE_CONTROL_SCALE_MIN, -MOBILE_CONTROL_SCALE_STEP)).toBe(MOBILE_CONTROL_SCALE_MIN)
  })
})

describe('mobile stick travel', () => {
  it('keeps the default travel and dead zone when no travel is passed', () => {
    expect(strengthsForStick('wasd', 0, -MOBILE_PAD_TRAVEL)).toEqual({ w: 1 })
    expect(strengthsForStick('arrows', MOBILE_PAD_TRAVEL, 0)).toEqual({ arrowRight: 1 })
    expect(strengthsForStick('wasd', 0, -4)).toEqual({})
  })

  it('scales the dead zone and the full-deflection distance with the travel', () => {
    expect(strengthsForStick('wasd', 0, -SMALL_TRAVEL, SMALL_TRAVEL).w).toBeCloseTo(1, 6)
    expect(strengthsForStick('wasd', 0, -LARGE_TRAVEL, LARGE_TRAVEL).w).toBeCloseTo(1, 6)
    // The dead zone follows the pad: six pixels move a small pad but not a large one.
    expect(strengthsForStick('wasd', 0, -6, LARGE_TRAVEL)).toEqual({})
    expect(strengthsForStick('wasd', 0, -6, SMALL_TRAVEL).w).toBeCloseTo(
      (6 - SMALL_TRAVEL * 4 / MOBILE_PAD_TRAVEL) / (SMALL_TRAVEL - SMALL_TRAVEL * 4 / MOBILE_PAD_TRAVEL), 6,
    )
  })

  it('leaves the same finger travel less deflected on a bigger pad', () => {
    const small = strengthsForStick('wasd', 0, -13, SMALL_TRAVEL).w!
    const large = strengthsForStick('wasd', 0, -13, LARGE_TRAVEL).w!
    expect(small).toBeCloseTo((13 - 3.2) / (SMALL_TRAVEL - 3.2), 6)
    expect(large).toBeCloseTo((13 - 7.2) / (LARGE_TRAVEL - 7.2), 6)
    expect(large).toBeLessThan(small)
  })
})
