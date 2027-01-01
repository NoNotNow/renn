import RAPIER from '@dimforge/rapier3d-compat'
import { collectStandingLongJumpGeometry, planStandingLongJump, type StandingLongJumpPlan } from './standingLongJumpPlan'
import type { CharacterState } from './characterMovement'

export type StandingLongJumpState = {
  phase: 'prepare' | 'flight'
  elapsed: number
  duration: number
  plan: StandingLongJumpPlan
}

/** Start only on a fresh forward-jump gesture from rest. */
export function prepareStandingLongJump(
  world: RAPIER.World, body: RAPIER.RigidBody, collider: RAPIER.Collider,
  character: CharacterState, gravity: number, jumpSpeed: number,
): void {
  const shape = collider.shape
  if (!(shape instanceof RAPIER.Capsule) && !(shape instanceof RAPIER.Cuboid)) return
  const radius = shape instanceof RAPIER.Capsule ? shape.radius : Math.max(shape.halfExtents.x, shape.halfExtents.z)
  const half = shape instanceof RAPIER.Capsule ? shape.halfHeight + shape.radius : shape.halfExtents.y
  const c = collider.translation()
  const position: [number, number, number] = [c.x, c.y - half, c.z]
  const q = body.rotation()
  const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y))
  const forward: [number, number] = [-Math.sin(yaw), -Math.cos(yaw)]
  const maxSpeed = 5.04
  const geometry = collectStandingLongJumpGeometry(world, body, collider, position, forward, gravity, maxSpeed, jumpSpeed, radius)
  let plan = geometry && planStandingLongJump({
    position, forward, launchHeight: position[1], gravity, maxSpeed, verticalSpeed: jumpSpeed,
    ...geometry,
  })
  if (!plan) {
    // On open ground a standing jump still has a forward preparatory step.
    // The movement check below aborts it if support or clearance is lost.
    const advance = Math.max(0, (geometry?.lipDistance ?? 0) - 0.025), speed = 4
    const flightTime = 2 * jumpSpeed / gravity
    const takeoff: [number, number, number] = [
      c.x + forward[0] * advance, position[1], c.z + forward[1] * advance,
    ]
    plan = { takeoff, direction: forward, speed, flightTime }
  }
  const distance = Math.hypot(plan.takeoff[0] - c.x, plan.takeoff[2] - c.z)
  character.standingJump = { phase: 'prepare', elapsed: 0, duration: Math.max(0.3, Math.min(0.7, 0.3 + distance * 0.4)), plan }
}

/** Move to the planned lip with a smooth, collision-resolved grounded step. */
export function stepStandingJumpPreparation(
  character: CharacterState, collider: RAPIER.Collider, dt: number,
): { movement: { x: number; y: number; z: number }; grounded: boolean } | null {
  const state = character.standingJump
  if (!state || state.phase !== 'prepare') return null
  const c = collider.translation()
  const remaining = Math.max(0, state.duration - state.elapsed)
  const nextTime = Math.min(state.duration, state.elapsed + dt)
  const smooth = (t: number) => t * t * (3 - 2 * t)
  const fraction = remaining <= dt ? 1 :
    (smooth(nextTime / state.duration) - smooth(state.elapsed / state.duration)) /
    (1 - smooth(state.elapsed / state.duration))
  const dx = (state.plan.takeoff[0] - c.x) * fraction
  const dz = (state.plan.takeoff[2] - c.z) * fraction
  // Include a downward probe so Rapier retains support during the preparation.
  const result = character.controller.computeMovement(collider, { x: dx, y: -0.5 * dt * dt, z: dz },
    { filterGroups: collider.collisionGroups() })
  const error = Math.hypot(result.movement.x - dx, result.movement.z - dz)
  if (!result.grounded || error > 0.015) {
    character.standingJump = undefined
    return null
  }
  state.elapsed = nextTime
  return result
}
