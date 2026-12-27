import { describe, it, expect } from 'vitest'
import {
  ROCKET_ASCENT_END_S,
  ROCKET_FULL_FLAME_LENGTH_M,
  ROCKET_IGNITION_THRUST,
  ROCKET_IGNITION_END_S,
  ROCKET_LIFTOFF_END_S,
  ROCKET_SPOOL_END_S,
  createRocketLaunchState,
  igniteRocket,
  resetRocketLaunch,
  rocketLaunchFlameLength,
  rocketLaunchGlow,
  rocketLaunchPhaseAt,
  rocketLaunchPose,
  rocketLaunchSpeed,
  rocketLaunchThrust,
  rocketLaunchTrauma,
  shakeOffsetInto,
  stepRocketLaunch,
} from '@/runtime/rocketLaunchSim'

const FIXED_DT = 1 / 60

function runFor(seconds: number, dt = FIXED_DT) {
  const state = createRocketLaunchState()
  igniteRocket(state)
  const steps = Math.round(seconds / dt)
  for (let i = 0; i < steps; i++) stepRocketLaunch(state, dt)
  return state
}

describe('rocket launch timeline', () => {
  it('starts idle with no thrust, no glow and a grounded pose', () => {
    const pose = rocketLaunchPose(createRocketLaunchState())
    expect(pose.phase).toBe('idle')
    expect(pose.thrust).toBe(0)
    expect(pose.glow).toBe(0)
    expect(pose.height).toBe(0)
    expect(pose.grounded).toBe(true)
  })

  it('ignites once and refuses a second ignition mid-flight', () => {
    const state = createRocketLaunchState()
    expect(igniteRocket(state)).toBe(true)
    stepRocketLaunch(state, 2)
    expect(state.phase).not.toBe('idle')
    expect(igniteRocket(state)).toBe(false)
    expect(state.time).toBeCloseTo(2, 5)
  })

  it('resets back to idle at the resting pose', () => {
    const state = runFor(6)
    expect(state.height).toBeGreaterThan(0)
    resetRocketLaunch(state)
    expect(state).toEqual({ phase: 'idle', time: 0, height: 0, speed: 0 })
  })

  it('holds the vehicle on the pad through the ignition flash and spool-up', () => {
    expect(rocketLaunchSpeed(0)).toBe(0)
    expect(rocketLaunchSpeed(ROCKET_IGNITION_END_S)).toBe(0)
    expect(rocketLaunchSpeed(ROCKET_SPOOL_END_S - 0.01)).toBe(0)
    expect(runFor(ROCKET_SPOOL_END_S).height).toBe(0)
  })

  it('lifts slowly before accelerating hard', () => {
    const slowLift = runFor(ROCKET_LIFTOFF_END_S)
    // Three seconds in, the vehicle has only just cleared the pad.
    expect(slowLift.height).toBeGreaterThan(1)
    expect(slowLift.height).toBeLessThan(6)

    const accelerating = runFor(ROCKET_ASCENT_END_S)
    expect(rocketLaunchSpeed(ROCKET_ASCENT_END_S)).toBeGreaterThan(
      rocketLaunchSpeed(ROCKET_LIFTOFF_END_S),
    )
    expect(accelerating.height).toBeGreaterThan(slowLift.height * 20)
    expect(accelerating.speed).toBeGreaterThan(150)
  })

  it('is already burning on the first frame and fades out at the end', () => {
    expect(rocketLaunchThrust(-1)).toBe(0)
    expect(rocketLaunchThrust(0)).toBeCloseTo(ROCKET_IGNITION_THRUST, 5)
    expect(rocketLaunchThrust(ROCKET_IGNITION_END_S)).toBeGreaterThan(ROCKET_IGNITION_THRUST)
    expect(rocketLaunchThrust(ROCKET_IGNITION_END_S)).toBeLessThan(1)
    expect(rocketLaunchThrust(1)).toBe(1)
    expect(rocketLaunchThrust(5)).toBe(1)
    expect(rocketLaunchThrust(14)).toBe(0)
  })

  it('lights the pad right after ignition and lets the light die with the smoke', () => {
    expect(rocketLaunchGlow(0)).toBe(0)
    expect(rocketLaunchGlow(0.2)).toBeGreaterThan(0.5)
    expect(rocketLaunchGlow(1)).toBe(1)
    expect(rocketLaunchGlow(11)).toBe(0)
  })

  it('keeps the flame inside the authored 12-25 metre range, from the first frame', () => {
    // Fire exists immediately, and is already substantial rather than a spark.
    expect(rocketLaunchFlameLength(0)).toBeGreaterThan(5)
    expect(rocketLaunchFlameLength(0)).toBeLessThan(ROCKET_FULL_FLAME_LENGTH_M)
    expect(rocketLaunchFlameLength(2)).toBeCloseTo(ROCKET_FULL_FLAME_LENGTH_M, 5)
    for (const time of [1.6, 3, 5, 9, 12]) {
      expect(rocketLaunchFlameLength(time)).toBeLessThanOrEqual(ROCKET_FULL_FLAME_LENGTH_M)
    }
  })

  it('walks through every phase in order and settles as spent', () => {
    expect(rocketLaunchPhaseAt(-1)).toBe('idle')
    expect(rocketLaunchPhaseAt(0.1)).toBe('ignition')
    expect(rocketLaunchPhaseAt(1)).toBe('spool')
    expect(rocketLaunchPhaseAt(2)).toBe('liftoff')
    expect(rocketLaunchPhaseAt(4)).toBe('ascent')
    expect(rocketLaunchPhaseAt(10)).toBe('farewell')
    expect(rocketLaunchPhaseAt(20)).toBe('spent')
    expect(runFor(20.1).phase).toBe('spent')
  })

  it('is airborne and far away twenty seconds after ignition', () => {
    const state = runFor(20)
    expect(state.height).toBeGreaterThan(1000)
    expect(state.speed).toBeGreaterThan(800)
  })

  it('stops integrating once the launch is spent', () => {
    const state = runFor(21)
    const height = state.height
    stepRocketLaunch(state, 5)
    expect(state.height).toBe(height)
  })

  it('never moves the vehicle backwards', () => {
    const state = createRocketLaunchState()
    igniteRocket(state)
    let previous = 0
    for (let i = 0; i < 20 * 60; i++) {
      stepRocketLaunch(state, FIXED_DT)
      expect(state.height).toBeGreaterThanOrEqual(previous)
      previous = state.height
    }
  })
})

describe('rocket launch camera shake', () => {
  it('falls off with distance and stops outside the radius', () => {
    expect(rocketLaunchTrauma(1, 0)).toBe(1)
    expect(rocketLaunchTrauma(1, 10)).toBeGreaterThan(rocketLaunchTrauma(1, 40))
    expect(rocketLaunchTrauma(1, 89)).toBeGreaterThan(0)
    expect(rocketLaunchTrauma(1, 90)).toBe(0)
    expect(rocketLaunchTrauma(1, 400)).toBe(0)
  })

  it('is silent without thrust', () => {
    expect(rocketLaunchTrauma(0, 1)).toBe(0)
  })

  it('writes a bounded, deterministic offset and zero when calm', () => {
    const calm: [number, number, number] = [1, 1, 1]
    shakeOffsetInto(calm, 0, 3.5)
    expect(calm).toEqual([0, 0, 0])

    const first: [number, number, number] = [0, 0, 0]
    const again: [number, number, number] = [0, 0, 0]
    shakeOffsetInto(first, 1, 3.5)
    shakeOffsetInto(again, 1, 3.5)
    expect(first).toEqual(again)
    for (const axis of first) {
      expect(Math.abs(axis)).toBeLessThanOrEqual(0.25)
    }
  })
})
