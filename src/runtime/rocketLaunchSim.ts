/**
 * Rocket launch timeline: ignition, spool-up, slow lift, hard acceleration, farewell.
 *
 * Pure and Three.js free so the launch feel can be tuned and tested without a renderer.
 * A launch is driven by `state.time` alone; `stepRocketLaunch` advances it by a fixed
 * delta and integrates height from the speed curve, so the motion is identical at every
 * frame rate the semi-fixed loop produces.
 */

/** Lifecycle of one vehicle. `idle` is the only state that can be ignited. */
export type RocketLaunchPhase =
  | 'idle'
  | 'ignition'
  | 'spool'
  | 'liftoff'
  | 'ascent'
  | 'farewell'
  | 'spent'

/** White-orange ignition flash below the vehicle. */
export const ROCKET_IGNITION_END_S = 0.3
/** Full-thrust hold-down: flames down, smoke sideways, vehicle still on the pad. */
export const ROCKET_SPOOL_END_S = 1.5
/** Deliberately slow reveal of the exhaust, so the vehicle reads as enormously heavy. */
export const ROCKET_LIFTOFF_END_S = 3
/** Dramatic acceleration while the vehicle is still close. */
export const ROCKET_ASCENT_END_S = 8
/** Vehicle leaves the sky and the remaining smoke disperses. */
export const ROCKET_FAREWELL_END_S = 20

/** Speed at the end of the slow-lift window, in metres per second. */
export const ROCKET_LIFTOFF_TOP_SPEED_MS = 6
/** Speed at the end of the acceleration window, in metres per second. */
export const ROCKET_ASCENT_TOP_SPEED_MS = 180
/** Speed cap while the vehicle is on its way out of the sky, in metres per second. */
export const ROCKET_FAREWELL_TOP_SPEED_MS = 900
/** Engine power on the first frame of a launch, so fire and smoke are already burning. */
export const ROCKET_IGNITION_THRUST = 0.32
/** Thrust reaches full power here, inside the hold-down, so the pad fills with smoke early. */
const ROCKET_FULL_THRUST_S = 0.9
/** Flame length at full thrust, in metres. */
export const ROCKET_FULL_FLAME_LENGTH_M = 25
/** Height below which the vehicle still counts as standing on the pad, in metres. */
export const ROCKET_GROUNDED_HEIGHT_M = 0.75

export interface RocketLaunchState {
  phase: RocketLaunchPhase
  /** Seconds since ignition. */
  time: number
  /** Metres above the resting vehicle base. */
  height: number
  /** Upward speed, metres per second. */
  speed: number
}

/** Everything the renderer needs from one launch at this instant. */
export interface RocketLaunchPose {
  phase: RocketLaunchPhase
  height: number
  speed: number
  /** 0..1 engine power: flame length, brightness and emission rate follow it. */
  thrust: number
  /** 0..1 strength of the local light and engine-core glow. */
  glow: number
  /** Current flame length in metres. */
  flameLength: number
  /** True while the vehicle still stands on the pad. */
  grounded: boolean
}

export function createRocketLaunchState(): RocketLaunchState {
  return { phase: 'idle', time: 0, height: 0, speed: 0 }
}

/** Return a used state to `idle` so the same rocket can launch again after a world reset. */
export function resetRocketLaunch(state: RocketLaunchState): void {
  state.phase = 'idle'
  state.time = 0
  state.height = 0
  state.speed = 0
}

/** Start a launch. Returns false when the rocket is already running, keeping launches one-shot. */
export function igniteRocket(state: RocketLaunchState): boolean {
  if (state.phase !== 'idle' && state.phase !== 'spent') return false
  state.phase = 'ignition'
  state.time = 0
  state.height = 0
  state.speed = 0
  return true
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

/** Linear ramp from `from` to `to` across `[start, end]`, flat outside it. */
function ramp(value: number, start: number, end: number, from: number, to: number): number {
  if (end <= start) return value >= end ? to : from
  return from + (to - from) * clamp01((value - start) / (end - start))
}

/**
 * Engine power over the launch. It is already burning on the first frame — the plume has to be
 * there the moment the car hits the pedestal — climbs to full power inside the hold-down, holds
 * through the ascent, then fades once the vehicle is far away.
 */
export function rocketLaunchThrust(time: number): number {
  if (time < 0) return 0
  if (time < ROCKET_FULL_THRUST_S) {
    return ramp(time, 0, ROCKET_FULL_THRUST_S, ROCKET_IGNITION_THRUST, 1)
  }
  if (time < 9) return 1
  return ramp(time, 9, 14, 1, 0)
}

/** Local light strength: peaks right after ignition, gone once the smoke is all that is left. */
export function rocketLaunchGlow(time: number): number {
  if (time < 0) return 0
  if (time < 0.35) return ramp(time, 0, 0.35, 0, 1)
  if (time < 6) return 1
  return ramp(time, 6, 11, 1, 0)
}

/**
 * Upward speed over the launch: zero until the hold-down ends, a slow crawl while the
 * vehicle reveals its plume, then a quadratic-then-exponential run for the sky.
 */
export function rocketLaunchSpeed(time: number): number {
  if (time < ROCKET_SPOOL_END_S) return 0
  if (time < ROCKET_LIFTOFF_END_S) {
    const u = (time - ROCKET_SPOOL_END_S) / (ROCKET_LIFTOFF_END_S - ROCKET_SPOOL_END_S)
    return ROCKET_LIFTOFF_TOP_SPEED_MS * u * u
  }
  if (time < ROCKET_ASCENT_END_S) {
    const u = (time - ROCKET_LIFTOFF_END_S) / (ROCKET_ASCENT_END_S - ROCKET_LIFTOFF_END_S)
    return ROCKET_LIFTOFF_TOP_SPEED_MS + (ROCKET_ASCENT_TOP_SPEED_MS - ROCKET_LIFTOFF_TOP_SPEED_MS) * Math.pow(u, 2.4)
  }
  const grown = ROCKET_ASCENT_TOP_SPEED_MS * Math.exp(0.13 * (time - ROCKET_ASCENT_END_S))
  return Math.min(grown, ROCKET_FAREWELL_TOP_SPEED_MS)
}

/** Flame length follows thrust, so the plume grows through the hold-down rather than popping. */
export function rocketLaunchFlameLength(time: number): number {
  return ROCKET_FULL_FLAME_LENGTH_M * rocketLaunchThrust(time)
}

export function rocketLaunchPhaseAt(time: number): RocketLaunchPhase {
  if (time < 0) return 'idle'
  if (time < ROCKET_IGNITION_END_S) return 'ignition'
  if (time < ROCKET_SPOOL_END_S) return 'spool'
  if (time < ROCKET_LIFTOFF_END_S) return 'liftoff'
  if (time < ROCKET_ASCENT_END_S) return 'ascent'
  if (time < ROCKET_FAREWELL_END_S) return 'farewell'
  return 'spent'
}

/** Read the render-facing pose of a launch state. */
export function rocketLaunchPose(state: RocketLaunchState): RocketLaunchPose {
  if (state.phase === 'idle') {
    return { phase: 'idle', height: 0, speed: 0, thrust: 0, glow: 0, flameLength: 0, grounded: true }
  }
  return {
    phase: state.phase,
    height: state.height,
    speed: state.speed,
    thrust: rocketLaunchThrust(state.time),
    glow: rocketLaunchGlow(state.time),
    flameLength: rocketLaunchFlameLength(state.time),
    grounded: state.height < ROCKET_GROUNDED_HEIGHT_M,
  }
}

/**
 * Advance one launch. Height is integrated from the speed curve so the vehicle never
 * teleports between frames; the phase is derived from the elapsed time.
 */
export function stepRocketLaunch(state: RocketLaunchState, dt: number): RocketLaunchState {
  if (state.phase === 'idle' || state.phase === 'spent') return state
  const step = dt > 0 ? dt : 0
  state.height += state.speed * step
  state.time += step
  state.speed = rocketLaunchSpeed(state.time)
  state.phase = rocketLaunchPhaseAt(state.time)
  if (state.phase === 'spent') {
    state.height += state.speed * 0
  }
  return state
}

/**
 * Camera shake strength for a launch, 0..1. Full thrust close to the pad shakes hard and
 * the effect falls off linearly to nothing at `radiusM`.
 */
export function rocketLaunchTrauma(thrust: number, distanceM: number, radiusM = 90): number {
  if (!(thrust > 0) || !(radiusM > 0)) return 0
  if (!Number.isFinite(distanceM) || distanceM >= radiusM) return 0
  const proximity = 1 - Math.max(0, distanceM) / radiusM
  const trauma = thrust * proximity * proximity
  return clamp01(trauma)
}

/**
 * Deterministic shake offset in metres for the given trauma and time. Three incommensurate
 * sine pairs keep the motion from reading as a repeating loop; the result is written into
 * `out` so the frame path allocates nothing.
 */
export function shakeOffsetInto(out: [number, number, number], trauma: number, time: number): void {
  if (trauma <= 0) {
    out[0] = 0
    out[1] = 0
    out[2] = 0
    return
  }
  const amplitude = trauma * trauma * 0.25
  out[0] = amplitude * (Math.sin(time * 61.7) + Math.sin(time * 23.3) * 0.6)
  out[1] = amplitude * (Math.sin(time * 74.1 + 1.7) + Math.sin(time * 31.1) * 0.5)
  out[2] = amplitude * (Math.sin(time * 57.3 + 3.1) + Math.sin(time * 19.7) * 0.4)
}
