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
}

type LedgeGrabState = {
  phase: 'catch' | 'hang' | 'climb'
  elapsed: number
  start: RAPIER.Vector
  hang: RAPIER.Vector
  climb: MantleState
  swing?: number
  swingVelocity?: number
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
}

/** Search the jump envelope once, at takeoff. Ledges are fixed in world space. */
function findCharacterLedgeTarget(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider, rig: LedgeGrabRig,
  stepHeight: number, jumpHeight: number, forwardTravel: number,
  probeOffset: RAPIER.Vector = { x: 0, y: 0, z: 0 }, reachableOnly = false,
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
  const x = fx / length, z = fz / length
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC
  const groups = collider.collisionGroups()
  const reach = radius + arm + Math.max(0, forwardTravel)
  const ceiling = bottom + shoulder + arm + Math.max(0, jumpHeight) + 0.04
  const floor = bottom + Math.max(stepHeight + 0.04, shoulder - arm)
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
    const handTarget = { x: wall.x + x * 0.06, y: topY, z: wall.z + z * 0.06 }
    if (reachableOnly && (face.timeOfImpact + 0.06 < radius ||
      Math.hypot(handTarget.x - c.x, topY - (bottom + shoulder), handTarget.z - c.z, 2 * half * 0.04) > arm)) continue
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
    nearest = face.timeOfImpact
    best = { handTarget,
      wall, forward: { x, z }, support: top.collider.handle, radius, half, shoulder, arm }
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
  return fx * target.forward.x + fz * target.forward.z >= 0.75 && ahead >= target.radius &&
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
): LedgeGrabState | null {
  if (!world.colliders.contains(target.support)) return null
  const { wall, forward: { x, z }, radius, half, shoulder, arm, handTarget } = target
  const p = body.translation(), current = collider.translation(), q = collider.rotation()
  const bottom = current.y - half
  const lateral = 2 * half * 0.04
  if (!ledgeTargetInReach(body, collider, target, offset)) return null
  const hangDistance = radius + 0.025
  const verticalReach = Math.sqrt(Math.max(0, arm * arm - (hangDistance + 0.06) ** 2 - lateral ** 2)) * 0.92
  const hangCenter = { x: wall.x - x * hangDistance, y: handTarget.y - shoulder - verticalReach + half, z: wall.z - z * hangDistance }
  const landingX = wall.x + x * (radius + 0.10), landingZ = wall.z + z * (radius + 0.10)
  const hang = { x: p.x + hangCenter.x - current.x, y: p.y + hangCenter.y - current.y, z: p.z + hangCenter.z - current.z }
  const end = { x: p.x + landingX - current.x, y: p.y + handTarget.y + half + 0.025 - current.y, z: p.z + landingZ - current.z }
  const climb: MantleState = {
    start: hang, end, height: handTarget.y - bottom, elapsed: 0, duration: Math.max(0.65, Math.min(1.15, 0.55 + (end.y - hang.y) * 0.32)),
    support: target.support, handTarget, approachFraction: 0,
  }
  const clear = (origin: RAPIER.Vector, delta: RAPIER.Vector) => !world.castShape(origin, q, delta, collider.shape, 0, 1, false,
    RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, collider.collisionGroups(), collider, body)
  const lift = end.y - hang.y
  const raised = { x: hangCenter.x, y: hangCenter.y + lift, z: hangCenter.z }
  if (!clear(current, { x: hang.x - p.x, y: hang.y - p.y, z: hang.z - p.z }) ||
    !clear(hangCenter, { x: 0, y: lift, z: 0 }) ||
    !clear(raised, { x: end.x - hang.x, y: 0, z: end.z - hang.z })) return null
  return { phase: 'catch', elapsed: 0, start: { x: p.x, y: p.y, z: p.z }, hang, climb }
}

const smooth = (t: number) => t * t * (3 - 2 * t)
const clamp = (t: number) => Math.max(0, Math.min(1, t))

/** Find a reachable, supported top in front of an upright character. */
function findCharacterMantle(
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

export type CharacterMantleMotion = {
  progress: number
  height: number
  handTarget: RAPIER.Vector
  phase?: LedgeGrabState['phase']
  /** Signed pendulum angle in radians while holding an opt-in traversal ledge. */
  swing?: number
}

type MantleStepInput = {
  dt: number
  delta: RAPIER.Vector
  /** Requested movement can release a held ledge without steering free flight. */
  controlDelta?: RAPIER.Vector
  jumpPressed: boolean
  grounded: boolean
  crouch: boolean
  crouchAmount: number
  gravityScale: number
}

type MantleStep = { position?: RAPIER.Vector; grounded: boolean }

/** Owns both ledge catches and direct mantles, including the target search and phase timing. */
export class CharacterMantle {
  private direct?: MantleState
  private grab?: LedgeGrabState
  private target?: LedgeTarget
  private searchActive = false

  constructor(private readonly vertical: CharacterVerticalMotionSettings, private readonly stepHeight: number) {}

  get motionState(): CharacterMantleMotion | undefined {
    const grab = this.grab
    if (grab) return { phase: grab.phase,
      progress: Math.min(1, grab.elapsed / ledgePhaseDuration(grab)),
      height: grab.climb.height, handTarget: grab.climb.handTarget,
      ...(grab.swing === undefined ? {} : { swing: grab.swing }) }
    const mantle = this.direct
    if (mantle) return { progress: Math.min(1, mantle.elapsed / mantle.duration),
      height: mantle.height, handTarget: mantle.handTarget }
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
        this.stepHeight, jumpHeight, forwardSpeed * flightTime) ?? undefined
    }
    if (this.target && !this.grab) {
      const target = this.target
      const toward = delta.x * target.forward.x + delta.z * target.forward.z
      if (crouch || toward < -0.005 || !world.colliders.contains(target.support)) {
        this.target = undefined
      } else {
        const intercept = ledgeReachOffset(body, collider, target, delta)
        if (intercept) {
          this.grab = beginCharacterLedgeGrab(world, body, collider, target, intercept) ?? undefined
          // Clearance is checked once when the stored target enters reach.
          this.target = undefined
        }
      }
    }
    // Refresh only the nearby reach window in flight. This also discovers
    // opposite ledges that were outside the takeoff search or appeared later.
    if (rig && (this.searchActive || vertical.traversal === true) && !grounded && !this.grab &&
      !crouch && crouchAmount < 0.1) {
      const q = body.rotation()
      const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
      if (delta.x * fx + delta.z * fz >= -0.005) {
        for (const t of [0, 0.5, 1]) {
          const offset = { x: delta.x * t, y: delta.y * t, z: delta.z * t }
          const nearby = findCharacterLedgeTarget(world, body, collider, rig, this.stepHeight, 0, 0, offset, true)
          if (!nearby) continue
          this.grab = beginCharacterLedgeGrab(world, body, collider, nearby, offset) ?? undefined
          if (this.grab) { this.target = undefined; break }
        }
      }
    }
    if (this.grab) {
      const grab = this.grab
      const toward = controlDelta.x * (grab.climb.end.x - grab.hang.x) + controlDelta.z * (grab.climb.end.z - grab.hang.z)
      const traversalHang = vertical.traversal === true && grab.phase === 'hang'
      if (crouch || (!traversalHang && toward < -0.005) || !world.colliders.contains(grab.climb.support)) {
        this.grab = undefined
        this.clearSearch()
        grounded = false
        aborted = true
      } else {
        if (traversalHang) {
          if (jumpPressed) {
            // Return to the neutral hang pose before transferring weight over the lip.
            grab.climb.start = { ...body.translation() }
            grab.climb.approachFraction = 0
            grab.phase = 'climb'
            grab.elapsed = 0
          } else {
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
          return { position: next, grounded }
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
    // Direct mantles remain available to controllers that explicitly request them.
    const mantleHeight = vertical.mantleHeight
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
      const next = mantlePosition(mantle, mantle.elapsed / mantle.duration)
      if (world.colliders.contains(mantle.support) && mantleStepClear(world, body, collider, next)) {
        grounded = false
        if (mantle.elapsed >= mantle.duration) {
          this.direct = undefined
          grounded = true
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
