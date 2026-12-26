/** Time spent tilted against an obstacle before attempting a safe righting. */
export const VEHICLE_RECOVERY_SECONDS = 2

/**
 * Contact can flicker as a wedged chassis rocks. Preserve some evidence across
 * short gaps, while rapidly forgetting normal driving and airborne motion.
 */
export function updateVehicleRecoveryTime(
  previous: number, dt: number, upY: number, horizontalSpeed: number, tiltedContact: boolean,
): number {
  if (upY >= 0.65 || horizontalSpeed >= 2.5) return Math.max(0, previous - dt * 3)
  if (tiltedContact) return Math.min(VEHICLE_RECOVERY_SECONDS, previous + dt)
  return Math.max(0, previous - dt * 0.5)
}

/** Detect persistent rocking against a side obstacle while barely translating. */
export function updateVehicleInstabilityTime(
  previous: number, dt: number, horizontalSpeed: number, angularSpeed: number,
  verticalSpeed: number, sideContact: boolean,
): number {
  const unstable = horizontalSpeed < 3 && (angularSpeed > 1.25 || Math.abs(verticalSpeed) > 1.8)
  if (unstable && sideContact) return Math.min(VEHICLE_INSTABILITY_SECONDS, previous + dt)
  return Math.max(0, previous - dt * (unstable ? 0.5 : 2))
}

export const VEHICLE_INSTABILITY_SECONDS = 2.5
