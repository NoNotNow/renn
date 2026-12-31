import RAPIER from '@dimforge/rapier3d-compat'

export type SeatPose = {
  x: number; y: number; z: number; yaw: number
  surface: { x: number; y: number; z: number }
}

/** Find a supported lip and an unobstructed upright capsule position outside it. */
export function findCharacterSeat(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider, radius = 0.8,
): SeatPose | null {
  const shape = collider.shape
  if (!(shape instanceof RAPIER.Capsule) && !(shape instanceof RAPIER.Cuboid)) return null
  const half = shape instanceof RAPIER.Capsule ? shape.halfHeight + shape.radius : shape.halfExtents.y
  const width = shape instanceof RAPIER.Capsule ? shape.radius : Math.max(shape.halfExtents.x, shape.halfExtents.z)
  const c = collider.translation(), p = body.translation(), q = body.rotation()
  const bottom = c.y - half
  const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC |
    RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC
  const groups = collider.collisionGroups()
  const topAt = (x: number, z: number): number | null => {
    const y = bottom + 0.85
    const hit = world.castRayAndGetNormal(new RAPIER.Ray({ x, y, z }, { x: 0, y: -1, z: 0 }),
      1.65, true, flags, groups, collider, body)
    return hit && hit.normal.y >= 0.75 ? y - hit.timeOfImpact : null
  }
  let best: SeatPose | null = null, bestScore = Infinity
  // Search around the character so a tread can be approached from either side.
  for (let direction = 0; direction < 16; direction++) {
    const angle = direction * Math.PI / 8, dx = Math.sin(angle), dz = Math.cos(angle)
    for (let sample = 0; sample <= Math.ceil(radius / 0.1); sample++) {
      const distance = sample * 0.1
      const x = c.x - dx * distance, z = c.z - dz * distance
      const top = topAt(x, z)
      if (top === null || top - bottom < -0.45 || top - bottom > 0.75) continue
      const outsideDistance = width + 0.16
      const outside = topAt(x + dx * outsideDistance, z + dz * outsideDistance)
      if (outside !== null && outside > top - 0.14) continue
      // Locate the edge between this top and the lower surface.
      let low = 0, high = outsideDistance
      for (let i = 0; i < 10; i++) {
        const mid = (low + high) / 2
        const height = topAt(x + dx * mid, z + dz * mid)
        if (height !== null && Math.abs(height - top) < 0.045) low = mid
        else high = mid
      }
      const edgeX = x + dx * low, edgeZ = z + dz * low
      const surface = { x: edgeX - dx * 0.07, y: top, z: edgeZ - dz * 0.07 }
      // Require room for both sides of the pelvis on the same tread.
      let supported = true
      for (const side of [-0.12, 0, 0.12]) {
        const height = topAt(surface.x + dz * side, surface.z - dx * side)
        if (height === null || Math.abs(height - top) > 0.045) supported = false
      }
      if (!supported) continue
      const cx = edgeX + dx * (width + 0.035), cz = edgeZ + dz * (width + 0.035)
      const cy = top + half + 0.02
      if (Math.hypot(cx - c.x, cz - c.z) > radius) continue
      if (world.intersectionWithShape({ x: cx, y: cy, z: cz }, collider.rotation(), shape,
        RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups, collider, body)) continue
      const score = Math.hypot(cx - c.x, cz - c.z) + Math.abs(top - bottom) * 0.35 -
        0.08 * (dx * fx + dz * fz)
      if (score >= bestScore) continue
      bestScore = score
      best = { x: p.x + cx - c.x, y: p.y + cy - c.y, z: p.z + cz - c.z,
        yaw: Math.atan2(-dx, -dz), surface }
    }
  }
  return best
}
