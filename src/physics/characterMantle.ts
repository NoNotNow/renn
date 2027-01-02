import RAPIER from '@dimforge/rapier3d-compat'
import type { CharacterVerticalMotionSettings } from './characterController'

type MantleState = {
  start: RAPIER.Vector
  end: RAPIER.Vector
  height: number
  elapsed: number
  duration: number
  support: number
  handTarget: RAPIER.Vector
  approachFraction: number
  style?: 'step'
  landingTarget?: RAPIER.Vector
  handTargets?: { left: RAPIER.Vector; right: RAPIER.Vector }
}

type LedgeGrabState = {
  phase: 'catch' | 'hang' | 'climb'
  elapsed: number
  start: RAPIER.Vector
  hang: RAPIER.Vector
  climb: MantleState
  swing?: number
  swingVelocity?: number
  shimmy?: number
  shimmySplit?: number
  shimmyHeightOffset?: number
  handTargets?: { left: RAPIER.Vector; right: RAPIER.Vector }
  gripMoves?: { left?: GripMove; right?: GripMove }
  corner?: CornerState
  rotation?: { x: number; y: number; z: number; w: number }
  previousTowardStep?: number
}

type GripMove = { from: RAPIER.Vector; to: RAPIER.Vector; progress: number }

/** A committed hand-over-hand turn around a convex lip corner (opt-in traversal only). */
type CornerState = {
  elapsed: number
  duration: number
  /** Body-space point where the old and the new lip face meet, at grip height. */
  corner: RAPIER.Vector
  yaw: { from: number; to: number; delta: number }
  startHang: RAPIER.Vector
  endHang: RAPIER.Vector
  from: { left: RAPIER.Vector; right: RAPIER.Vector }
  to: { left: RAPIER.Vector; right: RAPIER.Vector }
  /** Old lip height at the corner, where the lead hand grips before the body turns. */
  grip: RAPIER.Vector
  lead: 'left' | 'right'
  /** Travel side of the shimmy: +1 keeps the lip on the body's right-hand lateral. */
  side: number
  /** Along-lip offset from the corner: the body slides to the corner, then onto the new lip. */
  along: { from: number; to: number }
  hangDistance: number
  settle: { end: RAPIER.Vector; hand: RAPIER.Vector; support: number; split: number; run: number }
}

type LedgeGrabRig = { shoulderHeightRatio: number; armLengthRatio: number }
const LEDGE_CATCH_SECONDS = 0.16
const LEDGE_HANG_SECONDS = 0.32

type LedgeTarget = {
  handTarget: RAPIER.Vector
  wall: RAPIER.Vector
  forward: { x: number; z: number }
  support: number
  radius: number
  half: number
  shoulder: number
  arm: number
  landingY?: number
  landingSupport?: number
  landing?: { x: number; z: number }
  reverse?: boolean
}

/** Search the jump envelope once, at takeoff. Ledges are fixed in world space. */
function findCharacterLedgeTarget(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider, rig: LedgeGrabRig,
  stepHeight: number, jumpHeight: number, forwardTravel: number,
  probeOffset: RAPIER.Vector = { x: 0, y: 0, z: 0 }, reachableOnly = false, stepped = false, reverse = false,
): LedgeTarget | null {
  const shape = collider.shape
  if (!(shape instanceof RAPIER.Capsule) && !(shape instanceof RAPIER.Cuboid)) return null
  const q = collider.rotation(), r = body.rotation()
  if (Math.abs(q.x) > 0.001 || Math.abs(q.z) > 0.001) return null
  const radius = shape instanceof RAPIER.Capsule ? shape.radius : Math.max(shape.halfExtents.x, shape.halfExtents.z)
  const half = shape instanceof RAPIER.Capsule ? shape.halfHeight + shape.radius : shape.halfExtents.y
  if (!(half > 0 && rig.shoulderHeightRatio > 0 && rig.shoulderHeightRatio <= 1 &&
    rig.armLengthRatio > 0 && rig.armLengthRatio <= 1)) return null
  const shoulder = 2 * half * rig.shoulderHeightRatio, arm = 2 * half * rig.armLengthRatio
  const current = collider.translation()
  const c = { x: current.x + probeOffset.x, y: current.y + probeOffset.y, z: current.z + probeOffset.z }
  const bottom = c.y - half
  const fx = -2 * (r.x * r.z + r.w * r.y), fz = -(1 - 2 * (r.x * r.x + r.y * r.y))
  const length = Math.hypot(fx, fz)
  if (length < 0.9) return null
  const direction = reverse ? -1 : 1
  const x = direction * fx / length, z = direction * fz / length
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC
  const groups = collider.collisionGroups()
  const reach = radius + arm + Math.max(0, forwardTravel)
  const ceiling = bottom + shoulder + arm + Math.max(0, jumpHeight) + 0.04
  const floor = bottom + Math.max(stepHeight + 0.04, shoulder - arm, reverse ? 2 * half + 0.02 : 0)
  const stride = Math.max(0.10, radius * 0.65)
  const samples = Math.min(128, Math.max(1, Math.ceil(reach / stride)))
  let best: LedgeTarget | null = null, nearest = Infinity
  for (let i = 1; i <= samples; i++) {
    const distance = reach * i / samples
    const ray = new RAPIER.Ray({ x: c.x + x * distance, y: ceiling, z: c.z + z * distance }, { x: 0, y: -1, z: 0 })
    const top = world.castRayAndGetNormal(ray, ceiling - floor, true, flags, groups, collider, body)
    if (!top || top.normal.y < 0.75) continue
    const topY = ray.origin.y - top.timeOfImpact
    const faceRay = new RAPIER.Ray({ x: c.x, y: topY - 0.06, z: c.z }, { x, y: 0, z })
    const face = world.castRayAndGetNormal(faceRay, reach, true, flags, groups, collider, body)
    if (!face || face.collider.handle !== top.collider.handle || face.normal.x * x + face.normal.z * z > -0.65 ||
      face.timeOfImpact >= nearest) continue
    const wall = faceRay.pointAt(face.timeOfImpact)
    // Traverse along the actual wall, even when the approach was diagonal.
    const normalLength = Math.hypot(face.normal.x, face.normal.z)
    const wallX = stepped && normalLength > 0.5 ? -face.normal.x / normalLength : x
    const wallZ = stepped && normalLength > 0.5 ? -face.normal.z / normalLength : z
    const handTarget = { x: wall.x + wallX * 0.06, y: topY, z: wall.z + wallZ * 0.06 }
    if (reachableOnly && (face.timeOfImpact + 0.06 < radius ||
      Math.hypot(handTarget.x - c.x, topY - (bottom + shoulder), handTarget.z - c.z, 2 * half * 0.04) > arm)) continue
    // Thin walls can support an upright capsule with its centre over the
    // lip even when a full-radius footprint cannot fit on the top.
    const landingOptions = stepped
      ? [{ distance: radius + 0.10, footprint: radius * 0.98 },
        { distance: radius * 0.8, footprint: radius * 0.35 }]
      : [{ distance: radius + 0.10, footprint: radius * 0.5 }]
    let landing: { x: number; z: number } | undefined
    let landingY = topY, landingSupport = top.collider.handle
    for (const option of landingOptions) {
      const landingX = wall.x + wallX * option.distance, landingZ = wall.z + wallZ * option.distance
      let supported = true
      let optionY = topY, optionSupport = top.collider.handle
      const footprint = option.footprint
      for (const [along, side] of [[0, 0], [footprint, 0], [-footprint, 0], [0, footprint], [0, -footprint]]) {
        const sample = world.castRayAndGetNormal(new RAPIER.Ray({
          x: landingX + wallX * along! - wallZ * side!, y: topY + (stepped ? 0.30 : 0.08), z: landingZ + wallZ * along! + wallX * side!,
        }, { x: 0, y: -1, z: 0 }), stepped ? 0.60 : 0.16, true, flags, groups, collider, body)
        const tolerance = stepped ? 0.30 : 0.08
        if (!sample || sample.normal.y < 0.75 ||
          (!stepped && sample.collider.handle !== top.collider.handle) ||
          Math.abs(sample.timeOfImpact - tolerance) > (stepped ? 0.26 : 0.06)) {
          supported = false; break
        }
        const sampleY = topY + tolerance - sample.timeOfImpact
        if (sampleY > optionY) { optionY = sampleY; optionSupport = sample.collider.handle }
      }
      if (supported) {
        landing = { x: landingX, z: landingZ }
        landingY = optionY
        landingSupport = optionSupport
        break
      }
    }
    if (!landing) continue
    nearest = face.timeOfImpact
    best = { handTarget,
      wall, forward: { x: wallX, z: wallZ }, support: top.collider.handle, radius, half, shoulder, arm,
      landingY, landingSupport, landing, ...(reverse ? { reverse: true } : {}) }
    if (reachableOnly) return best
  }
  return best
}

/** Test the stored target against the current pose without querying the world. */
function ledgeTargetInReach(body: RAPIER.RigidBody, collider: RAPIER.Collider, target: LedgeTarget,
  offset: RAPIER.Vector = { x: 0, y: 0, z: 0 }): boolean {
  const c = collider.translation(), q = body.rotation()
  const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
  const dx = target.handTarget.x - c.x - offset.x, dz = target.handTarget.z - c.z - offset.z
  const ahead = dx * target.forward.x + dz * target.forward.z
  const lateral = 2 * target.half * 0.04
  return (fx * target.forward.x + fz * target.forward.z) * (target.reverse ? -1 : 1) >= 0.75 && ahead >= target.radius &&
    Math.hypot(dx, dz, target.handTarget.y - (c.y + offset.y - target.half + target.shoulder), lateral) <= target.arm
}

/** Closest point on this step's motion to the stored wrist target. */
function ledgeReachOffset(body: RAPIER.RigidBody, collider: RAPIER.Collider, target: LedgeTarget,
  delta: RAPIER.Vector): RAPIER.Vector | null {
  const c = collider.translation()
  const dx = target.handTarget.x - c.x, dy = target.handTarget.y - (c.y - target.half + target.shoulder)
  const dz = target.handTarget.z - c.z
  const lengthSquared = delta.x ** 2 + delta.y ** 2 + delta.z ** 2
  const t = lengthSquared > 1e-10 ? Math.max(0, Math.min(1, (dx * delta.x + dy * delta.y + dz * delta.z) / lengthSquared)) : 0
  const offset = { x: delta.x * t, y: delta.y * t, z: delta.z * t }
  return ledgeTargetInReach(body, collider, target, offset) ? offset : null
}

/** Validate clearance once the stored target enters wrist reach. */
function beginCharacterLedgeGrab(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider, target: LedgeTarget, offset: RAPIER.Vector,
  stepped: boolean,
): LedgeGrabState | null {
  if (!world.colliders.contains(target.support)) return null
  const { wall, forward: { x, z }, radius, half, shoulder, arm, handTarget } = target
  const p = body.translation(), current = collider.translation(), q = collider.rotation()
  const bottom = current.y - half
  const lateral = 2 * half * 0.04
  if (!ledgeTargetInReach(body, collider, target, offset)) return null
  let handTargets: LedgeGrabState['handTargets']
  if (stepped) {
    const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC
    const palm = (side: number): RAPIER.Vector | null => {
      const px = handTarget.x - z * side, pz = handTarget.z + x * side
      const ray = new RAPIER.Ray({ x: px, y: handTarget.y + 0.30, z: pz }, { x: 0, y: -1, z: 0 })
      const top = world.castRayAndGetNormal(ray, 0.60, true, flags, collider.collisionGroups(), collider, body)
      if (!top || top.normal.y < 0.75) return null
      const y = ray.origin.y - top.timeOfImpact
      if (Math.abs(y - handTarget.y) > 0.26) return null
      const faceRay = new RAPIER.Ray({ x: px - x * (radius + 0.16), y: y - 0.06,
        z: pz - z * (radius + 0.16) }, { x, y: 0, z })
      const face = world.castRayAndGetNormal(faceRay, radius + 0.22, true, flags, collider.collisionGroups(), collider, body)
      if (!face || face.collider.handle !== top.collider.handle || face.normal.x * x + face.normal.z * z > -0.65 ||
        Math.abs(face.timeOfImpact - (radius + 0.10)) > 0.06) return null
      return { x: px, y, z: pz }
    }
    const left = palm(-0.17), right = palm(0.17)
    if (!left || !right || Math.abs(left.y - right.y) > 0.32) return null
    handTargets = { left, right }
  }
  const gripY = handTargets ? Math.max(handTargets.left.y, handTargets.right.y) : handTarget.y
  const anchor = handTargets ? { ...handTarget, y: (handTargets.left.y + handTargets.right.y) / 2 } : handTarget
  const hangDistance = radius + 0.025
  const verticalReach = Math.sqrt(Math.max(0, arm * arm - (hangDistance + 0.06) ** 2 - lateral ** 2)) * 0.92
  const hangCenter = { x: wall.x - x * hangDistance, y: gripY - shoulder - verticalReach + half, z: wall.z - z * hangDistance }
  const landingX = target.landing?.x ?? wall.x + x * (radius + 0.10)
  const landingZ = target.landing?.z ?? wall.z + z * (radius + 0.10)
  const hang = { x: p.x + hangCenter.x - current.x, y: p.y + hangCenter.y - current.y, z: p.z + hangCenter.z - current.z }
  const end = { x: p.x + landingX - current.x, y: p.y + (target.landingY ?? handTarget.y) + half + 0.025 - current.y, z: p.z + landingZ - current.z }
  const climb: MantleState = {
    start: hang, end, height: handTarget.y - bottom, elapsed: 0, duration: Math.max(0.65, Math.min(1.15, 0.55 + (end.y - hang.y) * 0.32)),
    support: target.landingSupport ?? target.support, handTarget: anchor, approachFraction: 0,
  }
  const clear = (origin: RAPIER.Vector, delta: RAPIER.Vector) => !world.castShape(origin, q, delta, collider.shape, 0, 1, false,
    RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, collider.collisionGroups(), collider, body)
  const lift = end.y - hang.y
  const raised = { x: hangCenter.x, y: hangCenter.y + lift, z: hangCenter.z }
  if (!clear(current, { x: hang.x - p.x, y: hang.y - p.y, z: hang.z - p.z }) ||
    !clear(hangCenter, { x: 0, y: lift, z: 0 }) ||
    !clear(raised, { x: end.x - hang.x, y: 0, z: end.z - hang.z })) return null
  return { phase: 'catch', elapsed: 0, start: { x: p.x, y: p.y, z: p.z }, hang, climb,
    ...(target.reverse ? { rotation: yawQuaternion(Math.atan2(-x, -z)) } : {}),
    ...(handTargets ? { handTargets } : {}) }
}

const smooth = (t: number) => t * t * (3 - 2 * t)
const clamp = (t: number) => Math.max(0, Math.min(1, t))

/**
 * Largest lip height difference a shimmy will carry around a corner, in meters.
 * The transfer is committed (the player cannot steer out of it), so a higher or
 * lower perpendicular lip is a different ledge: pull up and walk, or drop and
 * re-grab. 0.12 m stays inside the 0.17 m palm spacing on both lips.
 */
export const CORNER_HEIGHT_TOLERANCE = 0.12
/** A corner turn is a weight transfer, not a frame step: 0.70 s of eased yaw. */
const CORNER_SECONDS = 0.70
/** The lead hand plants this far along the new lip before the body swings round. */
const CORNER_HAND_RUN = 0.32
const LEDGE_FLAGS = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS |
  RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC

/** Flat support directly under a palm while hanging. */
function ledgeTopAt(world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  x: number, z: number, y: number): { x: number; z: number; y: number; support: number } | null {
  const ray = new RAPIER.Ray({ x, y: y + 0.60, z }, { x: 0, y: -1, z: 0 })
  const hit = world.castRayAndGetNormal(ray, 1.20, true, LEDGE_FLAGS, collider.collisionGroups(), collider, body)
  if (!hit || hit.normal.y < 0.75) return null
  return { x, z, y: ray.origin.y - hit.timeOfImpact, support: hit.collider.handle }
}

/** Yaw of a body quaternion: the controller's forward is (-sin, -cos). */
function bodyYaw(rotation: { x: number; y: number; z: number; w: number }): number {
  const fx = -2 * (rotation.x * rotation.z + rotation.w * rotation.y)
  const fz = -(1 - 2 * (rotation.x * rotation.x + rotation.y * rotation.y))
  return Math.atan2(-fx, -fz)
}

function yawQuaternion(yaw: number): { x: number; y: number; z: number; w: number } {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }
}

/** Body position around a convex corner: a quarter circle at the hang distance from the corner.
 * A convex edge only needs the corner itself kept clear, so the body never bulges off the wall.
 */
function cornerHangPosition(corner: RAPIER.Vector, yaw: number, distance: number, y: number,
  side = 1, along = 0): RAPIER.Vector {
  // The lip the hands hold turns with the body, so the along-lip slide does too.
  const lateral = { x: Math.cos(yaw) * side, z: -Math.sin(yaw) * side }
  return { x: corner.x + Math.sin(yaw) * distance + lateral.x * along, y,
    z: corner.z + Math.cos(yaw) * distance + lateral.z * along }
}

/**
 * Look for a perpendicular lip that continues an exhausted one around the
 * outside of a corner. Returns a fully validated transfer, or null to leave the
 * lip end exactly as it is: hold the last support and do not invent a grip.
 */
function findCornerTransfer(world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  grab: LedgeGrabState, radius: number, half: number, direction: number): CornerState | null {
  const old = grab.climb.handTarget
  const toEnd = { x: grab.climb.end.x - grab.hang.x, z: grab.climb.end.z - grab.hang.z }
  const length = Math.hypot(toEnd.x, toEnd.z)
  if (length < 1e-6) return null
  const fx = toEnd.x / length, fz = toEnd.z / length // facing, into the held wall
  const tx = -fz * direction, tz = fx * direction // travel along the lip
  const groups = collider.collisionGroups()
  // Probe for a face that turns away at the lip end.
  const reach = radius + 0.60
  const probe = new RAPIER.Ray({ x: old.x + tx * reach, y: old.y - 0.06, z: old.z + tz * reach },
    { x: -tx, y: 0, z: -tz })
  const face = world.castRayAndGetNormal(probe, reach + 0.02, true, LEDGE_FLAGS, groups, collider, body)
  if (!face || face.normal.x * tx + face.normal.z * tz < 0.65) return null
  // The corner has to be within one grip of the last hold, not across a gap.
  // The shimmy usually stops a landing footprint short of the lip end.
  const ahead = reach - face.timeOfImpact
  if (ahead < -0.10 || ahead > radius + 0.20) return null
  const wall = probe.pointAt(face.timeOfImpact)
  const nx = -tx, nz = -tz // facing into the new wall
  if (Math.abs(fx * nx + fz * nz) > 0.25) return null // the faces must meet near a right angle
  const oldWall = { x: old.x - fx * 0.06, z: old.z - fz * 0.06 }
  const alongOld = oldWall.x * fx + oldWall.z * fz, alongNew = wall.x * nx + wall.z * nz
  const corner = { x: alongOld * fx + alongNew * nx, y: old.y, z: alongOld * fz + alongNew * nz }
  // Both palms grip the new lip, which carries the same kind of face below it.
  const hand = { x: corner.x + fx * CORNER_HAND_RUN + nx * 0.06, y: old.y,
    z: corner.z + fz * CORNER_HAND_RUN + nz * 0.06 }
  const left = ledgeTopAt(world, body, collider, hand.x - fx * 0.17, hand.z - fz * 0.17, old.y)
  const right = ledgeTopAt(world, body, collider, hand.x + fx * 0.17, hand.z + fz * 0.17, old.y)
  const center = ledgeTopAt(world, body, collider, hand.x, hand.z, old.y)
  if (!left || !right || !center) return null
  if (left.support !== center.support || right.support !== center.support) return null
  if (Math.abs(center.y - old.y) > CORNER_HEIGHT_TOLERANCE ||
    Math.abs(left.y - old.y) > CORNER_HEIGHT_TOLERANCE ||
    Math.abs(right.y - old.y) > CORNER_HEIGHT_TOLERANCE) return null
  if (Math.abs(left.y - right.y) > 0.32) return null
  const palmFace = (palm: { x: number; z: number; y: number }) => {
    const ray = new RAPIER.Ray({ x: palm.x - nx * (radius + 0.16), y: palm.y - 0.06,
      z: palm.z - nz * (radius + 0.16) }, { x: nx, y: 0, z: nz })
    const hit = world.castRayAndGetNormal(ray, radius + 0.22, true, LEDGE_FLAGS, groups, collider, body)
    return !!hit && hit.collider.handle === center.support &&
      hit.normal.x * nx + hit.normal.z * nz <= -0.65 &&
      Math.abs(hit.timeOfImpact - (radius + 0.10)) <= 0.06
  }
  if (!palmFace(left) || !palmFace(right)) return null
  // The new lip must also carry the pull-up footprint the shimmy expects.
  const landing = { x: hand.x + nx * radius, z: hand.z + nz * radius }
  let landingY = -Infinity, lowest = Infinity, support = -1
  const footprint = radius * 0.98
  for (const [along, side] of [[0, 0], [footprint, 0], [-footprint, 0], [0, footprint], [0, -footprint]]) {
    const top = ledgeTopAt(world, body, collider, landing.x + nx * along! + fx * side!,
      landing.z + nz * along! + fz * side!, old.y)
    if (!top) return null
    lowest = Math.min(lowest, top.y)
    if (top.y > landingY) { landingY = top.y; support = top.support }
  }
  if (landingY - lowest > 0.52) return null
  const p = body.translation(), c = collider.translation()
  const bodyOffset = { x: p.x - c.x, y: p.y - c.y, z: p.z - c.z }
  const hangDistance = radius + 0.025
  const base = { x: corner.x + fx * CORNER_HAND_RUN, z: corner.z + fz * CORNER_HAND_RUN }
  const endHang = { x: base.x - nx * hangDistance + bodyOffset.x,
    y: grab.hang.y + (center.y - old.y), z: base.z - nz * hangDistance + bodyOffset.z }
  const from = { yaw: bodyYaw(body.rotation()), x: corner.x + bodyOffset.x, y: corner.y + bodyOffset.y, z: corner.z + bodyOffset.z }
  const toYaw = Math.atan2(-nx, -nz)
  const delta = ((toYaw - from.yaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI
  // The body slides from its grip position to the corner and on along the new lip,
  // so the turn never teleports: at the eased start it sits exactly where it hangs.
  const lateral = { x: Math.cos(from.yaw) * direction, z: -Math.sin(from.yaw) * direction }
  const along = { from: (grab.hang.x - from.x) * lateral.x + (grab.hang.z - from.z) * lateral.z,
    to: CORNER_HAND_RUN }
  // Sweep the whole swing up front: a committed turn may never be blocked midway.
  let sweepFrom: RAPIER.Vector = { x: p.x, y: p.y, z: p.z }
  for (const sample of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1]) {
    const eased = smooth(sample)
    const yaw = from.yaw + delta * eased
    const next = cornerHangPosition(from, yaw, hangDistance,
      grab.hang.y + (endHang.y - grab.hang.y) * eased, direction,
      along.from + (along.to - along.from) * eased)
    const sweep = { x: next.x - sweepFrom.x, y: next.y - sweepFrom.y, z: next.z - sweepFrom.z }
    if (world.castShape(sweepFrom, body.rotation(), sweep, collider.shape, 0, 1, false,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups, collider, body)) return null
    sweepFrom = next
  }
  const previous = grab.handTargets
  const startPalms = {
    left: previous?.left ?? { x: old.x - fx * 0.17, y: old.y, z: old.z - fz * 0.17 },
    right: previous?.right ?? { x: old.x + fx * 0.17, y: old.y, z: old.z + fz * 0.17 },
  }
  const run = direction
  return {
    elapsed: 0, duration: CORNER_SECONDS,
    corner: { x: from.x, y: from.y, z: from.z },
    yaw: { from: from.yaw, to: from.yaw + delta, delta },
    startHang: { ...grab.hang }, endHang,
    from: startPalms,
    to: { left: { x: left.x, y: left.y, z: left.z }, right: { x: right.x, y: right.y, z: right.z } },
    grip: { x: corner.x, y: old.y, z: corner.z },
    lead: direction > 0 ? 'right' : 'left', side: direction, along, hangDistance,
    settle: { end: { x: p.x + landing.x - c.x, y: p.y + landingY + half + 0.025 - c.y, z: p.z + landing.z - c.z },
      hand: { ...hand, y: center.y }, support, split: Math.abs(left.y - right.y) / 2,
      run: run * Math.hypot(hand.x - old.x, hand.z - old.z) },
  }
}

/** Find a reachable, supported top in front of an upright character. */
function findCharacterMantle(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  maxHeight: number, stepHeight: number,
  step?: { minHeight: number; travel: RAPIER.Vector },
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
  // An automatic step starts only when this frame's forward motion reaches the
  // face.  The small margin accommodates the controller's contact offset.
  const faceReach = step ? radius + Math.hypot(step.travel.x, step.travel.z) + 0.02 : radius + 0.42
  const face = world.castRayAndGetNormal(faceRay, faceReach, true, flags, groups, collider, body)
  if (!face || face.normal.x * forward.x + face.normal.z * forward.z > -0.65) return null
  const wall = faceRay.pointAt(face.timeOfImpact)
  const topX = wall.x + forward.x * (radius + 0.10)
  const topZ = wall.z + forward.z * (radius + 0.10)
  const topRay = new RAPIER.Ray({ x: topX, y: bottom + maxHeight + 0.05, z: topZ }, { x: 0, y: -1, z: 0 })
  const top = world.castRayAndGetNormal(topRay, maxHeight + 0.05, true, flags, groups, collider, body)
  if (!top || top.normal.y < 0.75) return null
  // A floor finish lies on top of the structural box, so the walkable surface
  // and the blocking face below it can be separate colliders. The face only
  // has to be present at foot height. Palms, the lip and the landing patch
  // below are all measured against this top surface.
  const surface = top.collider.handle
  const height = maxHeight + 0.05 - top.timeOfImpact
  // Contact resolution can leave the capsule a few millimetres below the
  // support plane. Measure the riser from that plane for the height limit.
  const floorRay = new RAPIER.Ray({ x: c.x, y: bottom + 0.1, z: c.z }, { x: 0, y: -1, z: 0 })
  const floor = step ? world.castRayAndGetNormal(floorRay, 0.25, true, flags, groups, collider, body) : null
  const riserHeight = floor && floor.normal.y >= 0.75
    ? bottom + height - (floorRay.origin.y - floor.timeOfImpact) : height
  if (riserHeight <= Math.max(stepHeight + 0.04, step?.minHeight ?? 0) || riserHeight > maxHeight + (step ? 1e-4 : 0)) return null
  // Require a patch of the same top under the landing footprint.
  for (const [along, side] of [[radius * 0.5, 0], [-radius * 0.5, 0], [0, radius * 0.5], [0, -radius * 0.5]]) {
    const sample = world.castRayAndGetNormal(new RAPIER.Ray({
      x: topX + forward.x * along! - forward.z * side!, y: bottom + maxHeight + 0.05,
      z: topZ + forward.z * along! + forward.x * side!,
    }, { x: 0, y: -1, z: 0 }), maxHeight + 0.05, true, flags, groups, collider, body)
    if (!sample || sample.collider.handle !== top.collider.handle || sample.normal.y < 0.75 ||
      Math.abs(sample.timeOfImpact - top.timeOfImpact) > 0.08) return null
  }
  let handTargets: MantleState['handTargets']
  if (step) {
    const palm = (side: number): RAPIER.Vector | null => {
      const x = wall.x + forward.x * 0.1 - forward.z * side
      const z = wall.z + forward.z * 0.1 + forward.x * side
      const ray = new RAPIER.Ray({ x, y: bottom + height + 0.05, z }, { x: 0, y: -1, z: 0 })
      const top = world.castRayAndGetNormal(ray, 0.10, true, flags, groups, collider, body)
      if (!top || top.collider.handle !== surface || top.normal.y < 0.75) return null
      const y = ray.origin.y - top.timeOfImpact
      if (Math.abs(y - (bottom + height)) > 0.04) return null
      // Check the lip directly beneath each palm, including on an angled face.
      const faceRay = new RAPIER.Ray({ x: x - forward.x * 0.4, y: y - 0.06, z: z - forward.z * 0.4 },
        { x: forward.x, y: 0, z: forward.z })
      const lip = world.castRayAndGetNormal(faceRay, 0.4, true, flags, groups, collider, body)
      // The lip sits where the finish meets the face, so it may be either.
      if (!lip || (lip.collider.handle !== face.collider.handle && lip.collider.handle !== surface) ||
        lip.normal.x * forward.x + lip.normal.z * forward.z > -0.65 || lip.timeOfImpact < 0.15 || lip.timeOfImpact > 0.38) return null
      return { x, y, z }
    }
    const left = palm(-0.17), right = palm(0.17)
    if (!left || !right) return null
    handTargets = { left, right }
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
    // At speed the face can enter the probe before contact. Hold horizontal
    // position while rising so a grounded step never drifts into the riser.
    approachFraction: step ? 0 : Math.min(0.18, Math.max(0, face.timeOfImpact - radius - 0.035)) / Math.hypot(dx, dz),
    ...(step ? { style: 'step' as const, landingTarget: { x: topX, y: bottom + height, z: topZ }, handTargets } : {}),
  }
}

/** Lift first, then transfer weight over the lip with zero endpoint velocity. */
function mantlePosition(mantle: MantleState, progress: number): RAPIER.Vector {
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
function mantleStepClear(world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider, next: RAPIER.Vector): boolean {
  const p = body.translation(), c = collider.translation()
  const delta = { x: next.x - p.x, y: next.y - p.y, z: next.z - p.z }
  if (Math.hypot(delta.x, delta.y, delta.z) < 1e-7) return true
  return !world.castShape(c, collider.rotation(), delta, collider.shape, 0, 1, false,
    RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, collider.collisionGroups(), collider, body)
}

/** Reach first, then rise and transfer as soon as the capsule clears the lip. */
function hipStepPosition(world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  mantle: MantleState, progress: number): RAPIER.Vector {
  const lift = smooth(clamp((progress - 0.16) / 0.54))
  const transfer = smooth(clamp((progress - 0.46) / 0.54))
  const { start, end } = mantle
  const next = { x: start.x + (end.x - start.x) * transfer,
    y: start.y + (end.y - start.y) * lift, z: start.z + (end.z - start.z) * transfer }
  // Once lifted, the full transfer must be clear. Let the caller abort on
  // a new obstruction instead of reporting a partial transfer as grounded.
  if (progress >= 0.70 || mantleStepClear(world, body, collider, next)) return next
  const current = body.translation()
  // Hold the current horizontal position until the rising capsule can move
  // farther. Sweep the diagonal motion as well as the final position.
  const held = { x: current.x, y: next.y, z: current.z }
  if (!mantleStepClear(world, body, collider, held)) return next
  let low = 0, high = 1
  for (let i = 0; i < 10; i++) {
    const t = (low + high) / 2
    const candidate = { x: current.x + (next.x - current.x) * t, y: next.y,
      z: current.z + (next.z - current.z) * t }
    if (mantleStepClear(world, body, collider, candidate)) low = t
    else high = t
  }
  return { x: current.x + (next.x - current.x) * low, y: next.y,
    z: current.z + (next.z - current.z) * low }
}

/** Palms during a corner turn: the lead hand reaches the corner before the body swings. */
function cornerPalms(corner: CornerState, progress: number): { left: RAPIER.Vector; right: RAPIER.Vector } {
  const blend = (a: RAPIER.Vector, b: RAPIER.Vector, u: number, rise: number): RAPIER.Vector => ({
    x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u + rise, z: a.z + (b.z - a.z) * u })
  const hand = (name: 'left' | 'right', from: number, to: number, via?: RAPIER.Vector) => {
    const t = clamp((progress - from) / (to - from))
    const rise = 0.05 * Math.sin(Math.PI * t)
    if (via && t < 0.5) return blend(corner.from[name], via, smooth(t / 0.5), rise)
    if (via) return blend(via, corner.to[name], smooth((t - 0.5) / 0.5), rise)
    return blend(corner.from[name], corner.to[name], smooth(t), rise)
  }
  const trail = corner.lead === 'left' ? 'right' : 'left'
  return { [corner.lead]: hand(corner.lead, 0, 0.55, corner.grip),
    [trail]: hand(trail, 0.30, 0.85) } as { left: RAPIER.Vector; right: RAPIER.Vector }
}

/** Eased body swing: hands plant first, the yaw follows, the body stays off both faces. */
function cornerPose(corner: CornerState, progress: number): { position: RAPIER.Vector; rotation: { x: number; y: number; z: number; w: number } } {
  const eased = smooth(clamp((progress - 0.12) / 0.74))
  const yaw = corner.yaw.from + corner.yaw.delta * eased
  const y = corner.startHang.y + (corner.endHang.y - corner.startHang.y) * eased
  // The slide along the lip is steady: easing both axes would peak the body speed.
  const along = corner.along.from + (corner.along.to - corner.along.from) * clamp(progress)
  return { position: cornerHangPosition(corner.corner, yaw, corner.hangDistance, y, corner.side, along),
    rotation: yawQuaternion(yaw) }
}

function commitCorner(grab: LedgeGrabState, corner: CornerState): void {
  const rise = corner.settle.hand.y - grab.climb.handTarget.y
  grab.hang = { ...corner.endHang }
  grab.climb.end = { ...corner.settle.end }
  grab.climb.handTarget = { ...corner.settle.hand }
  grab.climb.support = corner.settle.support
  grab.climb.height += rise
  grab.shimmy = (grab.shimmy ?? 0) + corner.settle.run
  grab.shimmySplit = corner.settle.split
  grab.handTargets = { left: { ...corner.to.left }, right: { ...corner.to.right } }
  grab.gripMoves = {}
  grab.swing = 0
  grab.swingVelocity = 0
}

/** Advance along the lip in short increments so a gap cannot be skipped.
 * Each palm and the eventual standing footprint must have solid support.
 */
function shimmyLedge(world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  grab: LedgeGrabState, distance: number, dt: number, corner: boolean): void {
  const shape = collider.shape
  if (!(shape instanceof RAPIER.Capsule) && !(shape instanceof RAPIER.Cuboid)) return
  const radius = shape instanceof RAPIER.Capsule ? shape.radius : Math.max(shape.halfExtents.x, shape.halfExtents.z)
  const half = shape instanceof RAPIER.Capsule ? shape.halfHeight + shape.radius : shape.halfExtents.y
  const dx = grab.climb.end.x - grab.hang.x, dz = grab.climb.end.z - grab.hang.z
  const length = Math.hypot(dx, dz)
  if (length < 1e-6) return
  const fx = dx / length, fz = dz / length, rx = -fz, rz = fx
  // Keep some elbow bend available for the extra lateral reach of a moving grip.
  grab.shimmyHeightOffset ??= grab.hang.y - grab.climb.handTarget.y + (grab.shimmySplit ?? 0) + 0.01
  const maxRise = 1.6 * Math.max(0, dt)
  if (Math.abs(distance) < 1e-6) {
    const palmHeight = grab.handTargets
      ? Math.max(grab.handTargets.left.y, grab.handTargets.right.y) : -Infinity
    const currentHeight = Math.max(grab.climb.handTarget.y + (grab.shimmySplit ?? 0), palmHeight) + grab.shimmyHeightOffset
    const settleY = grab.hang.y + Math.max(-maxRise, Math.min(maxRise, currentHeight - grab.hang.y))
    const settled = { ...grab.hang, y: settleY }
    if (mantleStepClear(world, body, collider, settled)) grab.hang = settled
    return
  }
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC
  const groups = collider.collisionGroups(), palmOffset = 0.17
  const topAt = (x: number, z: number, y: number) => {
    const ray = new RAPIER.Ray({ x, y: y + 0.60, z }, { x: 0, y: -1, z: 0 })
    const hit = world.castRayAndGetNormal(ray, 1.20, true, flags, groups, collider, body)
    if (!hit || hit.normal.y < 0.75) return null
    return { y: ray.origin.y - hit.timeOfImpact, support: hit.collider.handle }
  }
  const count = Math.max(1, Math.ceil(Math.abs(distance) / 0.025))
  const step = distance / count
  const direction = step > 0 ? 1 : -1
  let endOfLip = false
  for (let i = 0; i < count; i++) {
    const old = grab.climb.handTarget
    const target = { x: old.x + rx * step, y: old.y, z: old.z + rz * step }
    const palms = [-palmOffset, palmOffset].map(side => {
      const x = target.x + rx * side, z = target.z + rz * side
      const top = topAt(x, z, old.y)
      if (!top) return null
      // Confirm the lip belongs to the same face and lies on the held wall.
      const faceRay = new RAPIER.Ray({ x: x - fx * (radius + 0.16), y: top.y - 0.06,
        z: z - fz * (radius + 0.16) }, { x: fx, y: 0, z: fz })
      const face = world.castRayAndGetNormal(faceRay, radius + 0.22, true, flags, groups, collider, body)
      if (!face || face.collider.handle !== top.support || face.normal.x * fx + face.normal.z * fz > -0.65 ||
        Math.abs(face.timeOfImpact - (radius + 0.10)) > 0.06) return null
      return { x, y: top.y, z }
    })
    const left = palms[0], right = palms[1]
    if (!left || !right || Math.abs(left.y - right.y) > 0.32) { endOfLip = true; break }
    const centerTop = topAt(target.x, target.z, old.y)
    if (!centerTop) { endOfLip = true; break }
    const landingX = target.x + fx * (radius + 0.04), landingZ = target.z + fz * (radius + 0.04)
    let landing: { y: number; support: number } | null = null
    let lowest = Infinity
    const footprint = radius * 0.98
    for (const [along, side] of [[0, 0], [footprint, 0], [-footprint, 0], [0, footprint], [0, -footprint]]) {
      const top = topAt(landingX + fx * along! + rx * side!, landingZ + fz * along! + rz * side!, old.y)
      if (!top) { landing = null; break }
      lowest = Math.min(lowest, top.y)
      if (!landing || top.y > landing.y) landing = top
    }
    if (!landing || landing.y - lowest > 0.52) { endOfLip = true; break }
    const average = (left.y + right.y) / 2
    const split = Math.abs(left.y - right.y) / 2
    // A trailing palm can still be on the higher tread during a descent.
    const palmHeight = grab.handTargets
      ? Math.max(grab.handTargets.left.y, grab.handTargets.right.y) : -Infinity
    const desiredY = Math.max(average + split, palmHeight) + grab.shimmyHeightOffset
    // Lift toward the higher grip before reaching it. The next frame retries
    // the lateral step after the body has risen into reach.
    if (desiredY > grab.hang.y + maxRise + 0.001) {
      const raised = { ...grab.hang, y: grab.hang.y + maxRise }
      if (mantleStepClear(world, body, collider, raised)) grab.hang = raised
      endOfLip = true
      break
    }
    const nextY = Math.max(grab.hang.y - maxRise, Math.min(grab.hang.y + maxRise, desiredY))
    const hang = { x: grab.hang.x + rx * step, y: nextY, z: grab.hang.z + rz * step }
    if (!mantleStepClear(world, body, collider, hang)) { endOfLip = true; break }
    const p = body.translation(), c = collider.translation()
    grab.hang = hang
    grab.climb.end = { x: p.x + landingX - c.x, y: p.y + landing.y + half + 0.025 - c.y, z: p.z + landingZ - c.z }
    grab.climb.support = landing.support
    grab.climb.handTarget = { ...target, y: average }
    grab.climb.height += average - old.y
    grab.shimmy = (grab.shimmy ?? 0) + step
    grab.shimmySplit = split
    // Keep each palm planted until its reach calls for the next grip.
    const previous = grab.handTargets
    const moves = grab.gripMoves ??= {}
    const grip = (name: 'left' | 'right', _side: number, desired: RAPIER.Vector, planted: RAPIER.Vector) => {
      let move = moves[name]
      const leading = step > 0 ? name === 'right' : name === 'left'
      const gap = Math.hypot(planted.x - desired.x, planted.z - desired.z)
      const other = name === 'left' ? 'right' : 'left'
      const otherPlanted = previous?.[other]
      const otherDesired = other === 'left' ? left : right
      const otherGap = otherPlanted ? Math.hypot(otherPlanted.x - otherDesired.x, otherPlanted.z - otherDesired.z) : -Infinity
      if (!move && !moves.left && !moves.right && gap > (leading ? 0.07 : 0.13) && gap + 1e-4 >= otherGap) {
        move = moves[name] = { from: planted, to: desired, progress: 0 }
      }
      if (!move) return planted
      return grab.handTargets?.[name] ?? planted
    }
    const leftPlanted = previous?.left ?? { x: old.x - rx * palmOffset, y: old.y, z: old.z - rz * palmOffset }
    const rightPlanted = previous?.right ?? { x: old.x + rx * palmOffset, y: old.y, z: old.z + rz * palmOffset }
    let leftGrip: RAPIER.Vector, rightGrip: RAPIER.Vector
    if (step > 0) {
      rightGrip = grip('right', palmOffset, right, rightPlanted)
      leftGrip = grip('left', -palmOffset, left, leftPlanted)
    } else {
      leftGrip = grip('left', -palmOffset, left, leftPlanted)
      rightGrip = grip('right', palmOffset, right, rightPlanted)
    }
    grab.handTargets = { left: leftGrip, right: rightGrip }
  }
  // An exhausted lip turns into the corner transfer when one is offered here.
  // Otherwise the hold simply stays on the last support.
  if (endOfLip && corner && !grab.corner) {
    grab.corner = findCornerTransfer(world, body, collider, grab, radius, half, direction) ?? undefined
  }
}

/** Finish a hand transfer even when the movement key is released. */
function advanceGripMoves(grab: LedgeGrabState, dt: number): void {
  if (!grab.gripMoves || !grab.handTargets) return
  for (const name of ['left', 'right'] as const) {
    const move = grab.gripMoves[name]
    if (!move) continue
    // Keep a transfer visible for a few physics frames.  Besides making the
    // hand-off stable at 60 Hz, this prevents the leading hand from snapping
    // to the next grip while the trailing hand is still being planted.
    move.progress = Math.min(1, move.progress + Math.max(0, dt) / 0.10)
    const t = move.progress
    const across = smooth(clamp((t - 0.25) / 0.5))
    const lift = smooth(clamp(t / 0.25)), lower = smooth(clamp((t - 0.75) / 0.25))
    const high = Math.max(move.from.y, move.to.y) + 0.04
    grab.handTargets[name] = {
      x: move.from.x + (move.to.x - move.from.x) * across,
      y: move.from.y + (high - move.from.y) * lift + (move.to.y - high) * lower,
      z: move.from.z + (move.to.z - move.from.z) * across,
    }
    if (t >= 1) delete grab.gripMoves[name]
  }
}

export type CharacterMantleMotion = {
  progress: number
  height: number
  handTarget: RAPIER.Vector
  phase?: LedgeGrabState['phase']
  /** Signed pendulum angle in radians while holding an opt-in traversal ledge. */
  swing?: number
  /** Signed distance along the ledge, in meters. */
  shimmy?: number
  /** World-space palm contact points. */
  handTargets?: { left: RAPIER.Vector; right: RAPIER.Vector }
  /** Grounded, hand-assisted step onto a hip- to shoulder-height ledge. */
  style?: 'step'
  /** World-space centre of the landing footprint, at its top surface. */
  landingTarget?: RAPIER.Vector
}

type MantleStepInput = {
  dt: number
  delta: RAPIER.Vector
  /** Requested movement can release a held ledge without steering free flight. */
  controlDelta?: RAPIER.Vector
  jumpPressed: boolean
  jumpHeld?: boolean
  hipStep?: boolean
  grounded: boolean
  crouch: boolean
  crouchAmount: number
  gravityScale: number
}

type MantleStep = {
  completedHipStep?: boolean
  position?: RAPIER.Vector
  grounded: boolean
  /** Eased turn applied while the body swings around a lip corner. */
  rotation?: { x: number; y: number; z: number; w: number }
}

/** Owns both ledge catches and direct mantles, including the target search and phase timing. */
export class CharacterMantle {
  private direct?: MantleState
  private grab?: LedgeGrabState
  private target?: LedgeTarget
  private searchActive = false

  constructor(private readonly vertical: CharacterVerticalMotionSettings, private readonly stepHeight: number) {}

  /** A rear overhead lip takes priority over the default forward jump impulse. */
  get reverseJumpDirection(): { x: number; z: number } | undefined {
    return this.target?.reverse ? this.target.forward : undefined
  }

  get motionState(): CharacterMantleMotion | undefined {
    const grab = this.grab
    if (grab) return { phase: grab.phase,
      progress: Math.min(1, grab.elapsed / ledgePhaseDuration(grab)),
      height: grab.climb.height, handTarget: grab.climb.handTarget,
      ...(grab.swing === undefined ? {} : { swing: grab.swing }),
      ...(grab.shimmy === undefined ? {} : { shimmy: grab.shimmy }),
      ...(grab.handTargets === undefined ? {} : { handTargets: grab.handTargets }) }
    const mantle = this.direct
    if (mantle) return { progress: Math.min(1, mantle.elapsed / mantle.duration),
      height: mantle.height, handTarget: mantle.handTarget,
      ...(mantle.style ? { style: mantle.style, landingTarget: mantle.landingTarget, handTargets: mantle.handTargets } : {}) }
    return undefined
  }

  reset(): void {
    this.direct = undefined
    this.grab = undefined
    this.clearSearch()
  }

  removeSupport(handle: number): void {
    if (this.direct?.support === handle) this.direct = undefined
    if (this.grab?.climb.support === handle) this.grab = undefined
    if (this.target?.support === handle) this.target = undefined
  }

  startJump(): void {
    if (this.vertical.ledgeGrab) this.searchActive = true
  }

  clearSearch(): void {
    this.target = undefined
    this.searchActive = false
  }

  /** A returned position consumes this movement step. A release only updates grounded/velocity state. */
  step(world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider, input: MantleStepInput): MantleStep | undefined {
    const { dt, delta, jumpPressed, crouch, crouchAmount, gravityScale } = input
    const controlDelta = input.controlDelta ?? delta
    let grounded = input.grounded
    let aborted = false
    const vertical = this.vertical
    const rig = vertical.ledgeGrab
    if (rig && jumpPressed && grounded && !this.grab && !this.direct &&
      !crouch && crouchAmount < 0.1) {
      const q = body.rotation()
      const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
      const forwardSpeed = Math.max(0, (delta.x * fx + delta.z * fz) / dt)
      const jumpSpeed = Number.isFinite(vertical.jumpSpeed) && vertical.jumpSpeed! > 0 ? vertical.jumpSpeed! : 5.2
      const gravityY = -world.gravity.y * gravityScale
      const jumpHeight = gravityY > 0 ? jumpSpeed * jumpSpeed / (2 * gravityY) : 0
      const flightTime = gravityY > 0 ? 2 * jumpSpeed / gravityY : 0
      this.target = findCharacterLedgeTarget(world, body, collider, rig,
        this.stepHeight, jumpHeight, forwardSpeed * flightTime, undefined, false, vertical.traversal === true) ?? undefined
      if (!this.target && vertical.traversal === true) {
        this.target = findCharacterLedgeTarget(world, body, collider, rig,
          this.stepHeight, jumpHeight, 0, undefined, false, true, true) ?? undefined
      }
    }
    if (this.target && !this.grab) {
      const target = this.target
      const toward = delta.x * target.forward.x + delta.z * target.forward.z
      if (crouch || toward < -0.005 || !world.colliders.contains(target.support)) {
        this.target = undefined
      } else {
        const intercept = ledgeReachOffset(body, collider, target, delta)
        if (intercept) {
          this.grab = beginCharacterLedgeGrab(world, body, collider, target, intercept, vertical.traversal === true) ?? undefined
          // Clearance is checked once when the stored target enters reach.
          this.target = undefined
        }
      }
    }
    // Refresh only the nearby reach window in flight. This also discovers
    // opposite ledges that were outside the takeoff search or appeared later.
    if (rig && (this.searchActive || vertical.traversal === true) && !grounded && !this.grab && !this.direct &&
      !crouch && crouchAmount < 0.1) {
      const q = body.rotation()
      const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
      if (delta.x * fx + delta.z * fz >= -0.005) {
        for (const t of [0, 0.5, 1]) {
          const offset = { x: delta.x * t, y: delta.y * t, z: delta.z * t }
          const nearby = findCharacterLedgeTarget(world, body, collider, rig, this.stepHeight, 0, 0, offset, true, vertical.traversal === true)
          if (!nearby) continue
          this.grab = beginCharacterLedgeGrab(world, body, collider, nearby, offset, vertical.traversal === true) ?? undefined
          if (this.grab) { this.target = undefined; break }
        }
      }
    }
    if (this.grab) {
      const grab = this.grab
      advanceGripMoves(grab, dt)
      const toward = controlDelta.x * (grab.climb.end.x - grab.hang.x) + controlDelta.z * (grab.climb.end.z - grab.hang.z)
      const traversalHang = vertical.traversal === true && grab.phase === 'hang'
      if (crouch || (!traversalHang && toward < -0.005) || !world.colliders.contains(grab.climb.support)) {
        this.grab = undefined
        this.clearSearch()
        grounded = false
        aborted = true
      } else {
        if (traversalHang) {
          const dx = grab.climb.end.x - grab.hang.x, dz = grab.climb.end.z - grab.hang.z
          const length = Math.hypot(dx, dz) || 1
          const towardStep = (controlDelta.x * dx + controlDelta.z * dz) / length
          const sidewaysStep = (controlDelta.x * -dz + controlDelta.z * dx) / length
          // A sustained move into the wall pulls up. The walking stage may
          // continue to request motion briefly while braking after release.
          const stillMovingIn = towardStep > 0.3 * dt && Math.abs(sidewaysStep) < towardStep * 0.3 &&
            (grab.previousTowardStep === undefined || towardStep >= grab.previousTowardStep - 0.01 * dt)
          grab.previousTowardStep = towardStep
          grab.elapsed = input.jumpHeld || stillMovingIn ? grab.elapsed + dt : 0
          if (jumpPressed || grab.elapsed >= 0.18) {
            // Return to the neutral hang pose before transferring weight over the lip.
            const start = body.translation()
            grab.climb.start = { ...start }
            const dx = grab.climb.end.x - start.x, dz = grab.climb.end.z - start.z
            const lengthSquared = dx * dx + dz * dz
            grab.climb.approachFraction = lengthSquared > 1e-8 ? clamp(
              ((grab.hang.x - start.x) * dx + (grab.hang.z - start.z) * dz) / lengthSquared) : 0
            grab.phase = 'climb'
            grab.elapsed = 0
          } else {
            const forwardX = grab.climb.end.x - grab.hang.x, forwardZ = grab.climb.end.z - grab.hang.z
            const forwardLength = Math.hypot(forwardX, forwardZ) || 1
            const lateral = controlDelta.x * (-forwardZ / forwardLength) + controlDelta.z * (forwardX / forwardLength)
            // A committed corner turn owns the hang until the new lip is in hand.
            if (grab.corner) {
              const corner = grab.corner
              corner.elapsed = Math.min(corner.duration, corner.elapsed + dt)
              const progress = corner.elapsed / corner.duration
              const pose = cornerPose(corner, progress)
              grab.handTargets = cornerPalms(corner, progress)
              if (mantleStepClear(world, body, collider, pose.position)) {
                grab.hang = pose.position
                if (progress >= 1) { commitCorner(grab, corner); grab.corner = undefined }
                return { position: pose.position, grounded: false, rotation: pose.rotation }
              }
              // The swing is validated before it commits, so a blocked frame only holds the turn.
              return { position: { ...body.translation() }, grounded: false, rotation: pose.rotation }
            }
            if (Math.abs(lateral) > 1e-6 || grab.shimmyHeightOffset !== undefined) {
              shimmyLedge(world, body, collider, grab, lateral, dt, vertical.cornerTransfer === true)
            }
            const dx = grab.climb.end.x - grab.hang.x, dz = grab.climb.end.z - grab.hang.z
            const length = Math.hypot(dx, dz) || 1
            const fx = dx / length, fz = dz / length
            const inputSpeed = (controlDelta.x * fx + controlDelta.z * fz) / Math.max(dt, 1e-6)
            const angle = grab.swing ?? 0
            const speed = (grab.swingVelocity ?? 0) +
              (-Math.max(-3, Math.min(3, inputSpeed)) * 6 - 7 * angle - 3 * (grab.swingVelocity ?? 0)) * dt
            grab.swingVelocity = speed
            grab.swing = Math.max(-0.65, Math.min(0.65, angle + speed * dt))
            const anchor = grab.climb.handTarget
            const u = (grab.hang.x - anchor.x) * fx + (grab.hang.z - anchor.z) * fz
            const v = grab.hang.y - anchor.y
            const rotatedU = u * Math.cos(grab.swing) + v * Math.sin(grab.swing)
            const rotatedV = -u * Math.sin(grab.swing) + v * Math.cos(grab.swing)
            const next = {
              x: grab.hang.x + fx * (rotatedU - u),
              y: anchor.y + rotatedV,
              z: grab.hang.z + fz * (rotatedU - u),
            }
            if (mantleStepClear(world, body, collider, next)) return { position: next, grounded: false }
            grab.swing = 0
            grab.swingVelocity = 0
            return { position: { ...body.translation() }, grounded: false }
          }
        }
        const duration = ledgePhaseDuration(grab)
        grab.elapsed = Math.min(duration, grab.elapsed + dt)
        const t = grab.elapsed / duration
        const eased = smooth(t)
        const next = grab.phase === 'catch' ? {
          x: grab.start.x + (grab.hang.x - grab.start.x) * eased,
          y: grab.start.y + (grab.hang.y - grab.start.y) * eased,
          z: grab.start.z + (grab.hang.z - grab.start.z) * eased,
        } : grab.phase === 'hang' ? grab.hang : mantlePosition(grab.climb, t)
        if (mantleStepClear(world, body, collider, next)) {
          grounded = false
          if (t >= 1) {
            if (grab.phase === 'catch') { grab.phase = 'hang'; grab.elapsed = 0
              if (vertical.traversal === true) { grab.swing = 0; grab.swingVelocity = 0 } }
            else if (grab.phase === 'hang') { grab.phase = 'climb'; grab.elapsed = 0 }
            else { this.grab = undefined; this.clearSearch(); grounded = true }
          }
          const rotation = grab.rotation
          grab.rotation = undefined
          return { position: next, grounded, ...(rotation ? { rotation } : {}) }
        }
        this.grab = undefined
        this.clearSearch()
        grounded = false
        aborted = true
      }
    }
    // Holding down against a wall brakes the fall. The sweep still respects
    // floors and other obstacles, and releasing down restores normal gravity.
    if (vertical.traversal === true && !grounded && crouch && !jumpPressed && !this.grab) {
      const shape = collider.shape
      const radius = shape instanceof RAPIER.Capsule ? shape.radius
        : shape instanceof RAPIER.Cuboid ? Math.max(shape.halfExtents.x, shape.halfExtents.z) : 0
      const q = body.rotation(), c = collider.translation(), p = body.translation()
      const x = -2 * (q.x * q.z + q.w * q.y), z = -(1 - 2 * (q.x * q.x + q.y * q.y))
      const wall = radius > 0 && world.castRayAndGetNormal(
        new RAPIER.Ray(c, { x, y: 0, z }), radius + 0.22, true,
        RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC |
          RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC, collider.collisionGroups(), collider, body)
      if (wall && wall.normal.x * x + wall.normal.z * z < -0.65) {
        const next = { x: p.x, y: p.y - 1.5 * dt, z: p.z }
        if (mantleStepClear(world, body, collider, next)) return { position: next, grounded: false }
      }
    }
    // Forward motion can request a supported hip step without consuming Up.
    const mantleHeight = vertical.mantleHeight
    if (input.hipStep && !this.direct && !this.grab && grounded && !jumpPressed &&
      !crouch && crouchAmount < 0.1) {
      const q = body.rotation()
      const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
      const distance = Math.hypot(controlDelta.x, controlDelta.z)
      // Sideways and backward input must continue through normal collision resolution.
      if (distance > 1e-5 && controlDelta.x * fx + controlDelta.z * fz >= distance * 0.75) {
        const minHeight = Number.isFinite(vertical.climbHeight) ? vertical.climbHeight! : 0.85
        // The 1.85 m Explorer can brace on a shoulder-high surface with
        // arms reaching just above the shoulder joint.
        this.direct = findCharacterMantle(world, body, collider, 1.55, this.stepHeight,
          { minHeight, travel: delta }) ?? undefined
      }
    }
    if (!this.direct && jumpPressed && grounded &&
      crouchAmount < 0.1 && mantleHeight !== undefined &&
      Number.isFinite(mantleHeight) && mantleHeight > 0) {
      this.direct = findCharacterMantle(world, body, collider,
        Math.min(2.5, mantleHeight), this.stepHeight) ?? undefined
    }
    if (this.direct) {
      const mantle = this.direct
      const toward = controlDelta.x * (mantle.end.x - mantle.start.x) + controlDelta.z * (mantle.end.z - mantle.start.z)
      if (toward < -0.005 || crouch) {
        this.direct = undefined
        grounded = false
        aborted = true
      }
    }
    if (this.direct) {
      const mantle = this.direct
      mantle.elapsed = Math.min(mantle.duration, mantle.elapsed + dt)
      const progress = mantle.elapsed / mantle.duration
      const next = mantle.style === 'step' ? hipStepPosition(world, body, collider, mantle, progress) : mantlePosition(mantle, progress)
      if (world.colliders.contains(mantle.support) && mantleStepClear(world, body, collider, next)) {
        grounded = false
        if (mantle.elapsed >= mantle.duration) {
          this.direct = undefined
          grounded = true
          if (mantle.style === 'step') return { position: next, grounded, completedHipStep: true }
        }
        return { position: next, grounded }
      }
      // A newly blocked path or removed support returns control to gravity.
      this.direct = undefined
      grounded = false
      aborted = true
    }
    return aborted ? { grounded } : undefined
  }
}

function ledgePhaseDuration(grab: LedgeGrabState): number {
  return grab.phase === 'catch' ? LEDGE_CATCH_SECONDS : grab.phase === 'hang' ? LEDGE_HANG_SECONDS : grab.climb.duration
}
