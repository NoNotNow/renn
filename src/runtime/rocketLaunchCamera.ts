/**
 * Cinematic launch camera: a ground-level hero angle on the pad that tracks the climbing
 * vehicle, pulls back as the exhaust column stretches and keeps looking until the rocket is
 * only a bright dot in the sky.
 *
 * Pure and Three.js free. The caller supplies the pad, the vehicle's current height and the
 * azimuth it wants to shoot from, and blends the returned pose over its own camera with the
 * returned weight, which is what makes the takeover and the hand-back smooth.
 */

import type { Vec3 } from '@/types/world'

/** Seconds of ease from the game camera into the cinematic pose. */
export const CINEMATIC_ENTRY_SECONDS = 0.55
/** Seconds of ease back to the game camera at the end. */
export const CINEMATIC_EXIT_SECONDS = 1.6
/** Time after ignition at which the camera is handed back. */
export const CINEMATIC_HOLD_SECONDS = 12.5
/** Distance from the vehicle at ignition, in metres: far enough to frame the whole rocket. */
const BASE_RADIUS_M = 75
/** Extra distance added per metre of climb: the vehicle shrinks instead of filling the frame. */
const RADIUS_PER_HEIGHT = 0.55
/** Camera height above the pad at ignition, in metres. */
const BASE_HEIGHT_M = 9
/** Share of the climb the camera rises with, keeping the ascent readable against the sky. */
const HEIGHT_PER_CLIMB = 0.16
/** Fraction of the vehicle height used as the look-at pivot, so the rocket is centred. */
const PIVOT_FRACTION = 0.45
/** Gentle arc around the pad over the whole shot, radians per second. */
const AZIMUTH_DRIFT_PER_SECOND = 0.028

export interface RocketCinematicInput {
  /** Seconds since ignition. */
  time: number
  /** World position of the pad the vehicle stands on. */
  pad: Vec3
  /** How far the vehicle has climbed above the pad, in metres. */
  height: number
  /** The vehicle's own height in metres, used to centre the rocket in frame. */
  vehicleHeight: number
  /** Compass direction the shot is taken from, radians around +Y. */
  azimuth: number
  /** Time at which the camera is released; defaults to {@link CINEMATIC_HOLD_SECONDS}. */
  holdSeconds?: number
}

export interface RocketCinematicFrame {
  /** Camera position in world space. */
  position: Vec3
  /** Point the camera looks at, which climbs with the vehicle. */
  target: Vec3
  /** How much of this pose to mix over the game camera: 0 = game camera, 1 = full cinematic. */
  weight: number
  /** Direction the shot is taken from this frame. */
  azimuth: number
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

/** Hermite ease with zero slope at both ends, so the camera never snaps into or out of a move. */
function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge1 <= edge0) return value >= edge1 ? 1 : 0
  const t = clamp01((value - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/** Share of the cinematic pose over the game camera at this point in the shot. */
export function cinematicWeight(time: number, holdSeconds = CINEMATIC_HOLD_SECONDS): number {
  if (!Number.isFinite(time) || time <= 0) return 0
  const hold = Math.max(CINEMATIC_ENTRY_SECONDS + CINEMATIC_EXIT_SECONDS, holdSeconds)
  const entry = smoothstep(0, CINEMATIC_ENTRY_SECONDS, time)
  const exit = 1 - smoothstep(hold - CINEMATIC_EXIT_SECONDS, hold, time)
  return entry * exit
}

/**
 * Camera pose for a launch at `time` seconds after ignition. The pivot rides the climbing
 * vehicle, the radius and height grow with the climb, and the azimuth drifts slowly so the
 * shot never looks like a static tripod.
 */
export function sampleCinematicCamera(input: RocketCinematicInput): RocketCinematicFrame {
  const time = Number.isFinite(input.time) ? Math.max(0, input.time) : 0
  const height = Number.isFinite(input.height) ? Math.max(0, input.height) : 0
  const vehicleHeight = Number.isFinite(input.vehicleHeight) ? Math.max(0, input.vehicleHeight) : 0
  const azimuth = (Number.isFinite(input.azimuth) ? input.azimuth : 0) + AZIMUTH_DRIFT_PER_SECOND * time
  const radius = BASE_RADIUS_M + height * RADIUS_PER_HEIGHT
  const cameraHeight = BASE_HEIGHT_M + height * HEIGHT_PER_CLIMB

  const pivotY = input.pad[1] + height + vehicleHeight * PIVOT_FRACTION
  return {
    position: [
      input.pad[0] + Math.cos(azimuth) * radius,
      input.pad[1] + cameraHeight,
      input.pad[2] + Math.sin(azimuth) * radius,
    ],
    target: [input.pad[0], pivotY, input.pad[2]],
    weight: cinematicWeight(time, input.holdSeconds),
    azimuth,
  }
}

/**
 * Compass direction to shoot a launch from, given where the player's camera already is.
 * Reusing the player's side keeps the cut from swinging around the pad; a degenerate offset
 * (camera on the pad) falls back to a fixed three-quarter view.
 */
export function cinematicAzimuthFrom(
  camera: { x: number; z: number },
  pad: Vec3,
  fallback = 0.9,
): number {
  const dx = camera.x - pad[0]
  const dz = camera.z - pad[2]
  if (!Number.isFinite(dx) || !Number.isFinite(dz) || Math.hypot(dx, dz) < 1) return fallback
  return Math.atan2(dz, dx)
}
