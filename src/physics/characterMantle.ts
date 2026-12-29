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

export type LedgeGrabState = {
  phase: 'catch' | 'hang' | 'climb'
  elapsed: number
  start: RAPIER.Vector
  hang: RAPIER.Vector
  climb: MantleState
}

export type LedgeGrabRig = { shoulderHeightRatio: number; armLengthRatio: number }
export const LEDGE_CATCH_SECONDS = 0.16
export const LEDGE_HANG_SECONDS = 0.32

/** Find a lip inside the standing rig's shoulder-to-wrist reach. */
export function findCharacterLedgeGrab(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider, rig: LedgeGrabRig, stepHeight: number,
  probeOffset: RAPIER.Vector = { x: 0, y: 0, z: 0 },
): LedgeGrabState | null {
  const shape = collider.shape
  if (!(shape instanceof RAPIER.Capsule) && !(shape instanceof RAPIER.Cuboid)) return null
  const q = collider.rotation(), r = body.rotation()
  if (Math.abs(q.x) > 0.001 || Math.abs(q.z) > 0.001) return null
  const radius = shape instanceof RAPIER.Capsule ? shape.radius : Math.max(shape.halfExtents.x, shape.halfExtents.z)
  const half = shape instanceof RAPIER.Capsule ? shape.halfHeight + shape.radius : shape.halfExtents.y
  if (!(half > 0 && rig.shoulderHeightRatio > 0 && rig.shoulderHeightRatio <= 1 &&
    rig.armLengthRatio > 0 && rig.armLengthRatio <= 1)) return null
  const shoulder = 2 * half * rig.shoulderHeightRatio, arm = 2 * half * rig.armLengthRatio
  const p = body.translation(), current = collider.translation()
  // Probe at a point along the jump while keeping the actual catch path rooted
  // at the current pose. This catches lips crossed between physics steps.
  const c = { x: current.x + probeOffset.x, y: current.y + probeOffset.y, z: current.z + probeOffset.z }
  const bottom = c.y - half
  const fx = -2 * (r.x * r.z + r.w * r.y), fz = -(1 - 2 * (r.x * r.x + r.y * r.y))
  const length = Math.hypot(fx, fz)
  if (length < 0.9) return null
  const x = fx / length, z = fz / length
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC
  const groups = collider.collisionGroups()
  for (const distance of [radius + 0.08, radius + 0.28, radius + 0.48]) {
    const ray = new RAPIER.Ray({ x: c.x + x * distance, y: bottom + shoulder + arm + 0.04, z: c.z + z * distance },
      { x: 0, y: -1, z: 0 })
    const top = world.castRayAndGetNormal(ray, 2 * arm + 0.08, true, flags, groups, collider, body)
    if (!top || top.normal.y < 0.75) continue
    const topY = ray.origin.y - top.timeOfImpact
    const height = topY - bottom
    if (height <= stepHeight + 0.04) continue
    const faceRay = new RAPIER.Ray({ x: c.x, y: topY - 0.06, z: c.z }, { x, y: 0, z })
    const face = world.castRayAndGetNormal(faceRay, radius + arm, true, flags, groups, collider, body)
    if (!face || face.collider.handle !== top.collider.handle || face.normal.x * x + face.normal.z * z > -0.65) continue
    const wall = faceRay.pointAt(face.timeOfImpact)
    const handTarget = { x: wall.x + x * 0.06, y: topY, z: wall.z + z * 0.06 }
    // Both wrists must be reachable, allowing for their lateral offset from the shoulders.
    const lateral = 2 * half * 0.04
    if (Math.hypot(face.timeOfImpact + 0.06, topY - (bottom + shoulder), lateral) > arm) continue
    const landingX = wall.x + x * (radius + 0.10), landingZ = wall.z + z * (radius + 0.10)
    let supported = true
    for (const [along, side] of [[0, 0], [radius * 0.5, 0], [-radius * 0.5, 0], [0, radius * 0.5], [0, -radius * 0.5]]) {
      const sample = world.castRayAndGetNormal(new RAPIER.Ray({
        x: landingX + x * along! - z * side!, y: topY + 0.08, z: landingZ + z * along! + x * side!,
      }, { x: 0, y: -1, z: 0 }), 0.16, true, flags, groups, collider, body)
      if (!sample || sample.collider.handle !== top.collider.handle || sample.normal.y < 0.75 || Math.abs(sample.timeOfImpact - 0.08) > 0.06) {
        supported = false; break
      }
    }
    if (!supported) continue
    // Hang close to the face with the shoulders below the lip and arms extended.
    const hangDistance = radius + 0.025
    const verticalReach = Math.sqrt(Math.max(0, arm * arm - (hangDistance + 0.06) ** 2 - lateral ** 2)) * 0.92
    const hangCenter = { x: wall.x - x * hangDistance, y: topY - shoulder - verticalReach + half, z: wall.z - z * hangDistance }
    const hang = { x: p.x + hangCenter.x - current.x, y: p.y + hangCenter.y - current.y, z: p.z + hangCenter.z - current.z }
    const end = { x: p.x + landingX - current.x, y: p.y + topY + half + 0.025 - current.y, z: p.z + landingZ - current.z }
    const climb: MantleState = {
      start: hang, end, height, elapsed: 0, duration: Math.max(0.65, Math.min(1.15, 0.55 + (end.y - hang.y) * 0.32)),
      support: top.collider.handle, handTarget, approachFraction: 0,
    }
    // Validate the catch, lift and transfer with the standing collider.
    const clear = (origin: RAPIER.Vector, delta: RAPIER.Vector) => !world.castShape(origin, q, delta, shape, 0, 1, false,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups, collider, body)
    const hangCenterWorld = { x: current.x + hang.x - p.x, y: current.y + hang.y - p.y, z: current.z + hang.z - p.z }
    const lift = end.y - hang.y
    const raised = { x: hangCenterWorld.x, y: hangCenterWorld.y + lift, z: hangCenterWorld.z }
    if (!clear(current, { x: hang.x - p.x, y: hang.y - p.y, z: hang.z - p.z }) ||
      !clear(hangCenterWorld, { x: 0, y: lift, z: 0 }) ||
      !clear(raised, { x: end.x - hang.x, y: 0, z: end.z - hang.z })) continue
    return { phase: 'catch', elapsed: 0, start: { x: p.x, y: p.y, z: p.z }, hang, climb }
  }
  return null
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
