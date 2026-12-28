import { Vector3 } from 'three'

/** Keep phase unwrapped so callers can detect crossings in either direction. */
export function advanceGaitPhase(phase: number, signedDistance: number, strideLength: number): number {
  if (!Number.isFinite(phase) || !Number.isFinite(signedDistance) ||
    !Number.isFinite(strideLength) || strideLength <= 0) return phase
  return phase + signedDistance / strideLength
}

export function wrapGaitPhase(phase: number): number {
  return phase - Math.floor(phase)
}

export interface TwoBoneKneeResult {
  knee: Vector3
  ankle: Vector3
  reachable: boolean
}

/**
 * Solve a rigid two-link leg in world coordinates. poleDirection indicates the
 * preferred bend direction, not a point. The returned ankle is clamped to the
 * reachable sphere when the requested target is outside it.
 */
export function solveTwoBoneKnee(
  hip: Vector3, ankle: Vector3, poleDirection: Vector3, thighLength: number, shinLength: number,
): TwoBoneKneeResult | null {
  if (![...hip.toArray(), ...ankle.toArray(), ...poleDirection.toArray(), thighLength, shinLength]
    .every(Number.isFinite) || thighLength <= 0 || shinLength <= 0) return null

  const axis = ankle.clone().sub(hip)
  const requestedDistance = axis.length()
  if (requestedDistance > 1e-10) axis.multiplyScalar(1 / requestedDistance)
  else axis.set(0, -1, 0)

  const minimum = Math.abs(thighLength - shinLength)
  const maximum = thighLength + shinLength
  // A small margin avoids undefined bend planes at full extension or folding.
  const margin = Math.min(thighLength, shinLength) * 1e-6
  const distance = Math.max(minimum + margin, Math.min(maximum - margin, requestedDistance))
  const reachable = requestedDistance >= minimum && requestedDistance <= maximum
  const bend = poleDirection.clone().addScaledVector(axis, -poleDirection.dot(axis))
  if (bend.lengthSq() < 1e-12) {
    // Select the least parallel cardinal axis for a deterministic fallback.
    const x = Math.abs(axis.x), y = Math.abs(axis.y), z = Math.abs(axis.z)
    if (x <= y && x <= z) bend.set(1, 0, 0)
    else if (y <= z) bend.set(0, 1, 0)
    else bend.set(0, 0, 1)
    bend.addScaledVector(axis, -bend.dot(axis))
  }
  bend.normalize()
  const along = (thighLength ** 2 + distance ** 2 - shinLength ** 2) / (2 * distance)
  const height = Math.sqrt(Math.max(0, thighLength ** 2 - along ** 2))
  return {
    knee: hip.clone().addScaledVector(axis, along).addScaledVector(bend, height),
    ankle: hip.clone().addScaledVector(axis, distance),
    reachable,
  }
}
