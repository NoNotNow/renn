import RAPIER from '@dimforge/rapier3d-compat'
import type { CharacterMotionInput, CharacterState } from './characterMovement'

type Ladder = NonNullable<CharacterState['ladders']>[number]
const attached = new WeakMap<CharacterState, Ladder>()
/** Lateral exit in progress: the surface top to stand on and the pose to reach. */
const dismounting = new WeakMap<CharacterState, { top: number; x: number; y: number; z: number }>()
/** Ladder a lateral jump left, and the height it left from, until the arc ends. */
const launched = new WeakMap<CharacterState, { ladder: Ladder; y: number }>()
const CLIMB_SPEED = 2.2
// The first rung sits 20 cm above the foot of the ladder. A complete
// alternating stride spans two rungs in either direction.
const RUNG_SPACING = 0.3
/** A sidestep off the rungs stays close to the explorer's strafe speed. */
const SIDESTEP_SPEED = 2.6
/** Lateral probe resolution, the pose intent that starts a probe, and its reach. */
const PROBE_STEP = 0.06
const INTENT_SPEED = 0.05
const SIDESTEP_REACH = 1
const JUMP_REACH = 1.2
/** A walkable top must extend this far to either side of the standing centre. */
const SUPPORT_INSET = 0.2
/** Margin under the measured jump apex, and below a top the feet may drop onto. */
const JUMP_APEX_MARGIN = 0.15
const STEP_DOWN_DEPTH = 0.12
export function ladderContactGeometry(character: CharacterState) {
  const ladder = attached.get(character)
  if (character.ladderPhase === undefined || !ladder) return undefined
  const { x, y, z, height } = ladder
  return { x, y, z, height, spacing: RUNG_SPACING, firstRung: y - height / 2 + 0.2 }
}

function sameLadder(a: Ladder, b: Ladder): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z && a.width === b.width && a.height === b.height
}

type LateralExit = { top: number; x: number; y: number; z: number; launch?: { x: number; y: number } }

/**
 * The ladder owns the body's x line and its z plane, so a pose target is the
 * only lateral request it receives. Forward drive is perpendicular to the
 * body's right axis, so the dot keeps strafe alone, in m/s.
 *
 * Ladders are registered only when the entity is an axis-aligned box with
 * `rotation === 0` (see `PhysicsWorld.addEntity`), and attachment needs the body
 * on the +z side facing -z. The panel therefore always spans x and y, its
 * `width` is the x extent, and the sideways axis is x on both sides.
 */
function lateralIntent(character: CharacterState, c: RAPIER.Vector, fx: number, fz: number, dt: number): number {
  const target = character.target
  if (!target || dt <= 0) return 0
  return ((target.x - c.x) * -fz + (target.z - c.z) * fx) / dt
}

/**
 * Probe one side of the ladder for a walkable top the body can stand on: a
 * step when the rise is inside `maxStepHeight`, a lateral jump when it is
 * inside the measured apex, and nothing at all otherwise.
 */
function findLateralExit(world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  character: CharacterState, ladder: Ladder, side: number, c: RAPIER.Vector, half: number): LateralExit | null {
  const maxStep = Number.isFinite(character.maxStepHeight) && character.maxStepHeight! > 0 ? character.maxStepHeight! : 0.3
  const jumpSpeed = character.verticalMotion?.jumpSpeed
  const gravity = Math.abs(world.gravity.y)
  const apex = Number.isFinite(jumpSpeed) && jumpSpeed! > 0 && gravity > 0
    ? jumpSpeed! * jumpSpeed! / (2 * gravity) - JUMP_APEX_MARGIN : 0
  // A step is inside `maxStep`, a jump inside `apex`; the ray must reach both.
  const ceiling = Math.max(maxStep, apex)
  const feet = c.y - half
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC |
    RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC
  const groups = collider.collisionGroups()
  // Only static walkable tops support a dismount; sensors and movers do not.
  const topAt = (x: number, z: number): number | null => {
    const from = feet + ceiling + 0.02
    const hit = world.castRayAndGetNormal(new RAPIER.Ray({ x, y: from, z }, { x: 0, y: -1, z: 0 }),
      ceiling + 0.02 + STEP_DOWN_DEPTH, true, flags, groups, collider, body)
    return hit && hit.normal.y >= 0.75 ? from - hit.timeOfImpact : null
  }
  const blocked = (from: RAPIER.Vector, to: RAPIER.Vector): boolean => world.castShape(from, collider.rotation(),
    { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z }, collider.shape, 0, 1, false,
    RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups, collider, body) !== null
  // Never step back onto the ladder's own footprint: that would drop a player
  // who caught the ladder while holding a diagonal.
  const first = ladder.width / 2 + 0.02
  let edge = first
  for (let distance = first; distance <= JUMP_REACH; distance += PROBE_STEP) {
    const x = c.x + side * distance
    const top = topAt(x, c.z)
    if (top === null) continue
    const height = top - feet
    // The near face of the surface, for the jump clearance check below.
    if (height > -STEP_DOWN_DEPTH && height <= ceiling) edge = Math.min(edge, distance)
    if (height < -STEP_DOWN_DEPTH || height > ceiling) continue
    // The pelvis needs the same top on both sides of the standing centre.
    const left = topAt(x - SUPPORT_INSET, c.z), right = topAt(x + SUPPORT_INSET, c.z)
    if (left === null || right === null || Math.abs(left - top) > 0.045 || Math.abs(right - top) > 0.045) continue
    const goal = { x, y: top + half + 0.02, z: c.z }
    if (world.intersectionWithShape(goal, collider.rotation(), collider.shape,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups, collider, body)) continue
    if (height <= maxStep && distance <= SIDESTEP_REACH) {
      // Rise clear of the lip first, then cross, so the face never blocks the body.
      if (blocked(c, { x: c.x, y: goal.y, z: c.z }) || blocked({ x: c.x, y: goal.y, z: c.z }, goal)) continue
      return { top, ...goal }
    }
    if (height > apex) continue
    // Lateral jump: land on the same top on the descending branch of the arc.
    const flight = (jumpSpeed! + Math.sqrt(Math.max(0, jumpSpeed! * jumpSpeed! - 2 * gravity * height))) / gravity
    const speed = distance / flight
    const crossing = edge / speed
    if (jumpSpeed! * crossing - 0.5 * gravity * crossing * crossing < height + 0.03) continue
    return { top, ...goal, launch: { x: side * speed, y: jumpSpeed! } }
  }
  return null
}

/** Resolve ladder movement before ordinary character movement. */
export function stepLadder(world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  character: CharacterState, motion: CharacterMotionInput | undefined, dt: number): boolean {
  const detach = () => {
    attached.delete(character)
    dismounting.delete(character)
    character.ladderPhase = undefined
  }
  let ladder = attached.get(character)
  if (character.ladderPhase === undefined || !character.ladders?.some(l => ladder && sameLadder(l, ladder))) {
    detach()
    ladder = undefined
  }
  const shape = collider.shape
  if (!(shape instanceof RAPIER.Capsule) && !(shape instanceof RAPIER.Cuboid)) { detach(); return false }
  const radius = shape instanceof RAPIER.Capsule ? shape.radius : Math.max(shape.halfExtents.x, shape.halfExtents.z)
  const half = shape instanceof RAPIER.Capsule ? shape.halfHeight + shape.radius : shape.halfExtents.y
  const p = body.translation(), c = collider.translation(), q = body.rotation()
  const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
  const target = character.target
  const forward = target ? ((target.x - p.x) * fx + (target.z - p.z) * fz) / Math.max(dt, 1e-6) : 0
  // While attached, Up/Down are ladder controls.  Do not release into a
  // jump/mantle action: the movement caller may still report Up as `jump`.
  if (!ladder) {
    const left = launched.get(character)
    // The arc owns the body until it lands or falls back past its takeoff.
    if (left && (character.grounded || (character.velocity.y < 0 && c.y < left.y))) launched.delete(character)
    ladder = character.ladders?.find(l => {
      if (left?.ladder === l) return false
      const top = l.y + l.height / 2
      const atFront = c.z >= l.z && c.z - l.z <= radius + 0.65 && (forward > 0.05 || motion?.jump)
      const atTop = c.z < l.z && l.z - c.z <= radius + 0.65 && (forward < -0.05 || motion?.crouch) &&
        Math.abs(c.y - half - top) <= 0.2
      return l.width > 0 && l.height > 0 && Math.abs(c.x - l.x) <= l.width / 2 + radius / 2 &&
        (atFront || atTop) && fz < -0.75 &&
        c.y + half >= l.y - l.height / 2 && c.y - half <= top + 0.3
    })
    if (!ladder) return false
    attached.set(character, ladder)
    character.ladderPhase = 0
  }
  const bottom = ladder.y - ladder.height / 2, top = ladder.y + ladder.height / 2
  const speed = motion?.crouch ? -CLIMB_SPEED : motion?.jump ? CLIMB_SPEED : 0
  if (speed < 0 && c.y - half <= bottom + 0.04) { detach(); return false }
  const moveToward = (value: number, goal: number, max: number) => value + Math.max(-max, Math.min(max, goal - value))
  // A probe runs only while no exit is pending, so a started move keeps its goal
  // even when the key is released. No surface found means no change at all: the
  // ladder must never let go of a player by itself.
  if (!dismounting.has(character)) {
    const intent = lateralIntent(character, c, fx, fz, dt)
    if (Math.abs(intent) >= INTENT_SPEED) {
      const exit = findLateralExit(world, body, collider, character, ladder, Math.sign(intent), c, half)
      if (exit?.launch) {
        // Hand the arc to the ordinary controller, which owns flight and landing.
        launched.set(character, { ladder, y: c.y })
        detach()
        character.grounded = false
        character.velocity.x = exit.launch.x
        character.velocity.y = exit.launch.y
        character.velocity.z = 0
        character.angularVelocity = { x: 0, y: 0, z: 0 }
        character.target = character.targetRotation = undefined
        character.jumpHeld = motion?.jump === true
        return false
      }
      if (exit) dismounting.set(character, exit)
    }
  }
  const exit = dismounting.get(character)
  let nx = moveToward(c.x, ladder.x, CLIMB_SPEED * dt)
  let ny = c.y
  let nz = moveToward(c.z, ladder.z + radius + 0.06, CLIMB_SPEED * dt)
  let exiting = false
  if (exit) {
    // Rise clear of the lip before crossing its face, then settle onto the top.
    const step = SIDESTEP_SPEED * dt
    const raised = c.y - half >= exit.top + 0.01
    nx = raised ? moveToward(c.x, exit.x, step) : c.x
    nz = c.z
    ny = moveToward(c.y, exit.y, step)
    exiting = Math.abs(exit.x - c.x) <= step && Math.abs(exit.y - c.y) <= 0.02
  } else if (c.y - half >= top - 0.04 && speed < 0 && c.z < ladder.z + radius + 0.05) {
    // Step backward from the platform to the ladder before lowering the feet.
    ny = Math.max(c.y, top + half + 0.03)
    nz = moveToward(c.z, ladder.z + radius + 0.06, Math.min(-speed, CLIMB_SPEED) * dt)
  } else if (c.y - half >= top + 0.025 && speed > 0) {
    // Move over the lip onto the platform once the feet clear its top.
    ny = top + half + 0.03
    nz = c.z - Math.min(speed, CLIMB_SPEED) * dt
    exiting = nz < ladder.z - radius - 0.15
  } else if (c.y - half >= top - 0.04 && c.z < ladder.z + radius + 0.05) {
    nz = c.z
  } else {
    ny = Math.max(bottom + half + 0.03, Math.min(top + half + 0.03, c.y + speed * dt))
  }
  const delta = { x: nx - c.x, y: ny - c.y, z: nz - c.z }
  if (Math.hypot(delta.x, delta.y, delta.z) > 1e-7 &&
    world.castShape(c, collider.rotation(), delta, collider.shape, 0, 1, false,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, collider.collisionGroups(), collider, body)) {
    // A blocked step cancels the exit and keeps the body on the rungs.
    dismounting.delete(character)
    // Keep the attachment when a rung/lip blocks this tick. Returning true
    // prevents ordinary movement from treating the blocked climb as a mantle.
    character.velocity.x = character.velocity.y = character.velocity.z = 0
    character.grounded = false
    character.target = undefined
    character.targetRotation = undefined
    return true
  }
  // Hold the rung phase still while sidestepping; the arms release at the end.
  if (!exit) character.ladderPhase = ((ny - half - bottom) * Math.PI / RUNG_SPACING) % (2 * Math.PI)
  if (exiting) detach()
  character.velocity.x = character.velocity.y = character.velocity.z = 0
  character.grounded = false
  character.jumpHeld = motion?.jump === true
  character.target = undefined
  character.targetRotation = undefined
  character.angularVelocity = { x: 0, y: 0, z: 0 }
  body.setNextKinematicRotation(q)
  body.setNextKinematicTranslation({ x: p.x + delta.x, y: p.y + delta.y, z: p.z + delta.z })
  if (!exit || !exiting) return true
  // Arrived beside the ladder: stand on the surface and let ordinary movement
  // resolve support, so the landing is not a teleport this frame.
  character.grounded = true
  return false
}
