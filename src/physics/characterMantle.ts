import RAPIER from '@dimforge/rapier3d-compat'

export type MantleState = {
  start: RAPIER.Vector
  end: RAPIER.Vector
  height: number
  elapsed: number
  duration: number
  support: number
  handTarget: RAPIER.Vector
  approachFraction: number
}

const smooth = (t: number) => t * t * (3 - 2 * t)
const clamp = (t: number) => Math.max(0, Math.min(1, t))

/** Find a reachable, supported top in front of an upright character. */
export function findCharacterMantle(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  maxHeight: number, stepHeight: number,
): MantleState | null {
  const shape = collider.shape
  if (!(shape instanceof RAPIER.Capsule) && !(shape instanceof RAPIER.Cuboid)) return null
  const rotation = collider.rotation()
  // The foot-height calculation assumes an upright collider.
  if (Math.abs(rotation.x) > 0.001 || Math.abs(rotation.z) > 0.001) return null
  const radius = shape instanceof RAPIER.Capsule ? shape.radius : Math.max(shape.halfExtents.x, shape.halfExtents.z)
  const halfHeight = shape instanceof RAPIER.Capsule ? shape.halfHeight + shape.radius : shape.halfExtents.y
  const p = body.translation(), c = collider.translation(), q = body.rotation()
  const forward = { x: -2 * (q.x * q.z + q.w * q.y), z: -(1 - 2 * (q.x * q.x + q.y * q.y)) }
  const length = Math.hypot(forward.x, forward.z)
  if (length < 0.9) return null
  forward.x /= length; forward.z /= length
  const bottom = c.y - halfHeight
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC
  const groups = collider.collisionGroups()
  const faceRay = new RAPIER.Ray({ x: c.x, y: bottom + 0.15, z: c.z }, { x: forward.x, y: 0, z: forward.z })
  const face = world.castRayAndGetNormal(faceRay, radius + 0.42, true, flags, groups, collider, body)
  if (!face || face.normal.x * forward.x + face.normal.z * forward.z > -0.65) return null
  const wall = faceRay.pointAt(face.timeOfImpact)
  const topX = wall.x + forward.x * (radius + 0.10)
  const topZ = wall.z + forward.z * (radius + 0.10)
  const topRay = new RAPIER.Ray({ x: topX, y: bottom + maxHeight + 0.05, z: topZ }, { x: 0, y: -1, z: 0 })
  const top = world.castRayAndGetNormal(topRay, maxHeight + 0.05, true, flags, groups, collider, body)
  if (!top || top.collider.handle !== face.collider.handle || top.normal.y < 0.75) return null
  const height = maxHeight + 0.05 - top.timeOfImpact
  if (height <= stepHeight + 0.04 || height > maxHeight) return null
  // Require a patch of the same top under the landing footprint.
  for (const [along, side] of [[radius * 0.5, 0], [-radius * 0.5, 0], [0, radius * 0.5], [0, -radius * 0.5]]) {
    const sample = world.castRayAndGetNormal(new RAPIER.Ray({
      x: topX + forward.x * along! - forward.z * side!, y: bottom + maxHeight + 0.05,
      z: topZ + forward.z * along! + forward.x * side!,
    }, { x: 0, y: -1, z: 0 }), maxHeight + 0.05, true, flags, groups, collider, body)
    if (!sample || sample.collider.handle !== top.collider.handle || sample.normal.y < 0.75 ||
      Math.abs(sample.timeOfImpact - top.timeOfImpact) > 0.08) return null
  }
  const lift = height + 0.025
  const dx = topX - c.x, dz = topZ - c.z
  const sweep = (origin: RAPIER.Vector, delta: RAPIER.Vector) => world.castShape(
    origin, rotation, delta, shape, 0, 1, false, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups, collider, body)
  // Check the whole standing volume on both legs of the path, including ceilings.
  if (sweep(c, { x: 0, y: lift, z: 0 })) return null
  const raised = { x: c.x, y: c.y + lift, z: c.z }
  if (sweep(raised, { x: dx, y: 0, z: dz })) return null
  const endCollider = { x: topX, y: raised.y, z: topZ }
  if (world.intersectionWithShape(endCollider, rotation, shape, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups, collider, body)) return null
  return {
    start: { x: p.x, y: p.y, z: p.z },
    end: { x: p.x + dx, y: p.y + lift, z: p.z + dz },
    height, elapsed: 0, duration: Math.max(0.65, Math.min(1.15, 0.55 + height * 0.32)),
    support: top.collider.handle,
    handTarget: { x: wall.x + forward.x * 0.1, y: bottom + height, z: wall.z + forward.z * 0.1 },
    approachFraction: Math.min(0.18, Math.max(0, face.timeOfImpact - radius - 0.035)) / Math.hypot(dx, dz),
  }
}

/** Lift first, then transfer weight over the lip with zero endpoint velocity. */
export function mantlePosition(mantle: MantleState, progress: number): RAPIER.Vector {
  const lift = smooth(clamp(progress / 0.58))
  const transfer = smooth(clamp((progress - 0.58) / 0.42))
  const travel = mantle.approachFraction * lift + (1 - mantle.approachFraction) * transfer
  return {
    x: mantle.start.x + (mantle.end.x - mantle.start.x) * travel,
    y: mantle.start.y + (mantle.end.y - mantle.start.y) * lift,
    z: mantle.start.z + (mantle.end.z - mantle.start.z) * travel,
  }
}

/** Sweep every frame so new obstructions cannot be crossed during a mantle. */
export function mantleStepClear(world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider, next: RAPIER.Vector): boolean {
  const p = body.translation(), c = collider.translation()
  const delta = { x: next.x - p.x, y: next.y - p.y, z: next.z - p.z }
  if (Math.hypot(delta.x, delta.y, delta.z) < 1e-7) return true
  return !world.castShape(c, collider.rotation(), delta, collider.shape, 0, 1, false,
    RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, collider.collisionGroups(), collider, body)
}
