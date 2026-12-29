import { Vector3 } from 'three'

export interface TwoBoneContactResult {
  joint: Vector3
  end: Vector3
  reachable: boolean
}

/**
 * Solve a rigid two-link limb in world coordinates. poleDirection indicates the
 * preferred bend direction, not a point. The returned end point is clamped to the
 * reachable sphere when the requested target is outside it.
 */
export function solveTwoBoneContact(
  root: Vector3, end: Vector3, poleDirection: Vector3, firstLength: number, secondLength: number,
): TwoBoneContactResult | null {
  if (![...root.toArray(), ...end.toArray(), ...poleDirection.toArray(), firstLength, secondLength]
    .every(Number.isFinite) || firstLength <= 0 || secondLength <= 0) return null

  const axis = end.clone().sub(root)
  const requestedDistance = axis.length()
  if (requestedDistance > 1e-10) axis.multiplyScalar(1 / requestedDistance)
  else axis.set(0, -1, 0)

  const minimum = Math.abs(firstLength - secondLength)
  const maximum = firstLength + secondLength
  // A small margin avoids undefined bend planes at full extension or folding.
  const margin = Math.min(firstLength, secondLength) * 1e-6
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
  const along = (firstLength ** 2 + distance ** 2 - secondLength ** 2) / (2 * distance)
  const height = Math.sqrt(Math.max(0, firstLength ** 2 - along ** 2))
  return {
    joint: root.clone().addScaledVector(axis, along).addScaledVector(bend, height),
    end: root.clone().addScaledVector(axis, distance),
    reachable,
  }
}
