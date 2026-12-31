import RAPIER from '@dimforge/rapier3d-compat'
import type { CharacterMotionInput, CharacterState } from './characterMovement'

type Ladder = NonNullable<CharacterState['ladders']>[number]
const attached = new WeakMap<CharacterState, Ladder>()
const CLIMB_SPEED = 2.2
// The first rung sits 20 cm above the foot of the ladder. A complete
// alternating stride spans two rungs in either direction.
const RUNG_SPACING = 0.3
export function ladderContactGeometry(character: CharacterState) {
  const ladder = attached.get(character)
  if (character.ladderPhase === undefined || !ladder) return undefined
  const { x, y, z, height } = ladder
  return { x, y, z, height, spacing: RUNG_SPACING, firstRung: y - height / 2 + 0.2 }
}

function sameLadder(a: Ladder, b: Ladder): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z && a.width === b.width && a.height === b.height
}

/** Resolve ladder movement before ordinary character movement. */
export function stepLadder(world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  character: CharacterState, motion: CharacterMotionInput | undefined, dt: number): boolean {
  const detach = () => { attached.delete(character); character.ladderPhase = undefined }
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
    ladder = character.ladders?.find(l => {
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
  let nx = moveToward(c.x, ladder.x, CLIMB_SPEED * dt)
  let ny = c.y
  let nz = moveToward(c.z, ladder.z + radius + 0.06, CLIMB_SPEED * dt)
  let exiting = false
  if (c.y - half >= top - 0.04 && speed < 0 && c.z < ladder.z + radius + 0.05) {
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
    // Keep the attachment when a rung/lip blocks this tick. Returning true
    // prevents ordinary movement from treating the blocked climb as a mantle.
    character.velocity.x = character.velocity.y = character.velocity.z = 0
    character.grounded = false
    character.target = undefined
    character.targetRotation = undefined
    return true
  }
  character.ladderPhase = ((ny - half - bottom) * Math.PI / RUNG_SPACING) % (2 * Math.PI)
  if (exiting) detach()
  character.velocity.x = character.velocity.y = character.velocity.z = 0
  character.grounded = false
  character.jumpHeld = motion?.jump === true
  character.target = undefined
  character.targetRotation = undefined
  character.angularVelocity = { x: 0, y: 0, z: 0 }
  body.setNextKinematicRotation(q)
  body.setNextKinematicTranslation({ x: p.x + delta.x, y: p.y + delta.y, z: p.z + delta.z })
  return true
}
