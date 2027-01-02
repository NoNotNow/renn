import type RAPIER from '@dimforge/rapier3d-compat'
import { resolveExplorerStairStep } from './explorerStairStep'
import { eulerToRapierQuaternion } from '@/utils/rotationUtils'
import type { CharacterController, CharacterVerticalMotionSettings } from './characterController'
import type { CharacterPosture } from './characterPosture'
import type { CharacterMantle } from './characterMantle'
import { characterAngularVelocity, integrateCharacterRotation } from './characterAngularMotion'
import { distanceToTraversalEdge, trackTraversalFall } from './characterTraversal'
import { clipLadderApproach, ladderControlNear, stepLadder } from './characterLadder'
import { findCharacterSeat, type SeatPose } from './characterSeat'
import { assistExplorerEdge } from './explorerEdgeAssist'
import { runningTakeoff, type RunningApproach } from './explorerRunningTakeoff'
import { aimRunningJump } from './runningJumpAim'
import { prepareStandingLongJump, stepStandingJumpPreparation, type StandingLongJumpState } from './standingLongJumpMotion'

export type CharacterMotionInput = { jump: boolean; crouch: boolean; sit?: boolean; ladderUp?: boolean; ladderDown?: boolean; standingJumpForward?: boolean; explorerAssist?: boolean; explorerDrive?: boolean }

export type CharacterControllerMotionSnapshot = {
  velocity: [number, number, number]
  angularVelocity?: [number, number, number]
  grounded: boolean
  jumpHeld: boolean
  pendingJumpTime?: number
}

export type CharacterState = {
  controller: CharacterController
  key: string
  gravityScale: number
  velocity: { x: number; y: number; z: number }
  angularVelocity: { x: number; y: number; z: number }
  target?: { x: number; y: number; z: number }
  targetRotation?: { x: number; y: number; z: number; w: number }
  targetYaw?: number
  vehicleTurnRate?: number
  grounded: boolean
  verticalMotion?: CharacterVerticalMotionSettings
  posture?: CharacterPosture
  motion?: CharacterMotionInput
  jumpHeld?: boolean
  pendingJumpTime?: number
  mantle?: CharacterMantle
  sitting?: boolean
  /** Stable world-space seat pose exposed for posture/animation consumers. */
  seatPose?: SeatPose
  seatBlockedTime?: number
  sitHeld?: boolean
  ladderPhase?: number
  ladderTransition?: { kind: 'enter' | 'exit'; progress: number; deckY: number; edgeZ: number; face: 1 | -1 }
  fallHeight?: number
  traversalJumpTime?: number
  runningApproach?: RunningApproach
  runOff?: { origin: RAPIER.Vector; vx: number; vz: number; remaining: number }
  explorerFlight?: { queued?: { remaining: number; vx: number; vz: number } }
  traversalPeakY?: number
  standingJump?: StandingLongJumpState
  landingRecovery?: number
  edgeStop?: 'held' | 'released' | 'crossing'
  /** Support retained while the Explorer's capsule crosses a stair lip. */
  explorerStepSupport?: number
  /** Controller step height, shared by mantle and ladder dismount probes. */
  maxStepHeight?: number
  ladders?: { x: number; y: number; z: number; width: number; height: number;
    geometry?: { spacing: number; firstRungOffset: number; transitions?: boolean } }[]
}

/** Resolve one character's requested movement and vertical traversal before the physics step. */
export function stepCharacterMovement(
  world: RAPIER.World,
  body: RAPIER.RigidBody,
  collider: RAPIER.Collider,
  character: CharacterState,
  motion: CharacterMotionInput | undefined,
  gravity: RAPIER.Vector,
  dt: number,
): void {
  const position = body.translation()
  const vertical = character.verticalMotion
  if (vertical) {
    const rate = Number.isFinite(vertical.crouchRate) && vertical.crouchRate! > 0 ? vertical.crouchRate! : 8
    const ladderDown = motion?.ladderDown && ladderControlNear(character, body)
    character.posture?.update(character.ladderPhase === undefined && motion?.crouch === true && !ladderDown,
      dt, rate, world, body)
  }
  const velocity = character.velocity
  const wasGrounded = character.grounded
  if (motion?.crouch || motion?.sit || character.ladderPhase !== undefined || character.sitting) {
    character.explorerFlight = undefined
    character.runOff = undefined
  }
  if (!wasGrounded || motion?.crouch || motion?.sit || character.ladderPhase !== undefined) character.runningApproach = undefined
  const traversal = vertical?.traversal === true
  if (traversal) {
    if (motion?.sit && !character.sitHeld && wasGrounded && character.ladderPhase === undefined) {
      if (character.sitting) {
        character.sitting = false
        character.seatPose = undefined
        character.target = character.targetRotation = undefined
      } else {
        character.seatPose = findCharacterSeat(world, body, collider) ?? undefined
        character.sitting = !!character.seatPose
        character.seatBlockedTime = 0
      }
    }
    character.sitHeld = motion?.sit === true
    if (character.sitting && character.seatPose) {
      const seat = character.seatPose
      const q = body.rotation()
      const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z))
      const turn = Math.atan2(Math.sin(seat.yaw - yaw), Math.cos(seat.yaw - yaw))
      body.setNextKinematicRotation(eulerToRapierQuaternion([0, yaw + Math.max(-6 * dt, Math.min(6 * dt, turn)), 0]))
      const goal = seat
      const dx = goal.x - position.x, dy = goal.y - position.y, dz = goal.z - position.z
      const horizontal = Math.hypot(dx, dz)
      // Rise before crossing a riser. Descend only after moving over the support.
      const delta = dy > 0.025 ? { x: 0, y: Math.min(dy, 2 * dt), z: 0 }
        : horizontal > 0.015 ? { x: dx * Math.min(1, 2 * dt / horizontal), y: 0,
          z: dz * Math.min(1, 2 * dt / horizontal) }
        : { x: dx, y: Math.max(-2 * dt, Math.min(2 * dt, dy)), z: dz }
      const result = character.controller.computeMovement(collider, delta, { filterGroups: collider.collisionGroups() })
      const moved = result.movement
      const requested = Math.hypot(delta.x, delta.y, delta.z)
      const progress = Math.hypot(moved.x, moved.y, moved.z)
      character.seatBlockedTime = requested > 0.001 && progress < requested * 0.1
        ? (character.seatBlockedTime ?? 0) + dt : 0
      if ((character.seatBlockedTime ?? 0) > 0.35) {
        character.sitting = false
        character.seatPose = undefined
        character.seatBlockedTime = 0
      }
      body.setNextKinematicTranslation({ x: position.x + moved.x, y: position.y + moved.y, z: position.z + moved.z })
      velocity.x = velocity.y = velocity.z = 0
      character.angularVelocity = { x: 0, y: 0, z: 0 }
      character.target = character.targetRotation = undefined
      character.traversalJumpTime = undefined
      character.grounded = true
      character.jumpHeld = motion?.jump === true
      return
    } else if (stepLadder(world, body, collider, character, motion, dt)) {
      character.traversalPeakY = undefined
      character.traversalJumpTime = undefined
      return
    }
  }
  let hadRotationChange = false
  if (character.vehicleTurnRate === undefined) {
    const rotation = body.rotation()
    if (wasGrounded) {
      if (character.targetRotation) {
        const requestedVelocity = characterAngularVelocity(rotation, character.targetRotation, dt)
        // A pose may be sent every frame even when its orientation is unchanged.
        // Keep the previous rate until support is resolved so takeoff can carry it.
        hadRotationChange = Math.hypot(requestedVelocity.x, requestedVelocity.y, requestedVelocity.z) * dt > 1e-6
        if (hadRotationChange) character.angularVelocity = requestedVelocity
      }
      if (character.targetRotation) body.setNextKinematicRotation(character.targetRotation)
    } else {
      body.setNextKinematicRotation(integrateCharacterRotation(rotation, character.angularVelocity, dt))
    }
    character.targetRotation = undefined
  }
  velocity.x += gravity.x * character.gravityScale * dt
  velocity.y += gravity.y * character.gravityScale * dt
  velocity.z += gravity.z * character.gravityScale * dt
  // Pose commands cannot accelerate, brake, or redirect an unsupported body.
  const target = wasGrounded ? character.target : undefined
  const delta = {
    x: (target ? target.x - position.x : 0) + velocity.x * dt,
    y: (target ? target.y - position.y : 0) + velocity.y * dt,
    z: (target ? target.z - position.z : 0) + velocity.z * dt,
  }
  if (character.vehicleTurnRate !== undefined && wasGrounded) {
    const q = body.rotation()
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x))
    const difference = character.targetYaw === undefined ? 0
      : Math.atan2(Math.sin(character.targetYaw - yaw), Math.cos(character.targetYaw - yaw))
    const turn = Math.max(-character.vehicleTurnRate * dt, Math.min(character.vehicleTurnRate * dt, difference))
    const nextYaw = yaw + turn
    // A vehicle can reverse, but cannot translate sideways without turning.
    const forwardX = -Math.sin(nextYaw)
    const forwardZ = -Math.cos(nextYaw)
    const travel = delta.x * forwardX + delta.z * forwardZ
    delta.x = forwardX * travel
    delta.z = forwardZ * travel
    body.setNextKinematicRotation(eulerToRapierQuaternion([0, nextYaw, 0]))
    character.targetYaw = undefined
  } else if (character.vehicleTurnRate !== undefined) {
    // Steering cannot rotate the chassis in flight. Preserve world-space drift.
    body.setNextKinematicRotation(body.rotation())
    character.targetYaw = undefined
  }
  const filter = { filterGroups: collider.collisionGroups() }
  const freshJump = motion?.jump === true && !character.jumpHeld
  const late = freshJump && character.runOff && character.runOff.remaining > 0 ? character.runOff : undefined
  if (character.runOff) {
    character.runOff.remaining -= dt
    if (freshJump || character.runOff.remaining <= 0) character.runOff = undefined
  }
  // Capture a new tap on descent before collision resolution clears velocity.
  // Holding the original jump never repeats it.
  const flight = character.explorerFlight
  if (flight && !wasGrounded) {
    if (freshJump && velocity.y < 0) flight.queued = { remaining: 0.2, vx: velocity.x, vz: velocity.z }
    else if (flight.queued) {
      flight.queued.remaining -= dt
      if (flight.queued.remaining <= 0) flight.queued = undefined
    }
  }
  const chain = wasGrounded ? flight?.queued : undefined
  if (wasGrounded) character.explorerFlight = undefined
  if (chain) {
    character.landingRecovery = undefined
    if (Math.hypot(delta.x, delta.z) < Math.hypot(chain.vx, chain.vz) * dt) {
      delta.x = chain.vx * dt
      delta.z = chain.vz * dt
    }
  }
  const jumpPressed = freshJump || !!chain
  const horizontalSpeed = Math.hypot(delta.x, delta.z) / dt
  if (jumpPressed && !late && !chain && motion?.standingJumpForward && character.grounded && !character.sitting &&
    !character.standingJump && (horizontalSpeed <= 0.8 || character.edgeStop === 'held' || character.edgeStop === 'released') && (character.posture?.crouch ?? 0) < 0.1) {
    const jumpSpeed = Number.isFinite(vertical?.jumpSpeed) && vertical!.jumpSpeed! > 0 ? vertical!.jumpSpeed! : 5.2
    const gravityMagnitude = Math.abs(gravity.y * character.gravityScale)
    if (vertical && gravityMagnitude > 0) prepareStandingLongJump(world, body, collider, character, gravityMagnitude, jumpSpeed)
  }
  // The speed command can outlast the key press. Only a fresh press after a
  // stop overrides the guard, and only while crossing this particular lip.
  const driving = motion?.explorerDrive ?? motion?.explorerAssist ?? false
  if (jumpPressed || !wasGrounded) character.edgeStop = undefined
  else if (!driving && character.edgeStop) character.edgeStop = 'released'
  let standingLaunch = false
  const standing = character.standingJump
  if (standing?.phase === 'prepare') {
    if (motion?.crouch || motion?.sit || !character.grounded) character.standingJump = undefined
    else if (standing.elapsed + 1e-8 >= standing.duration) {
      standing.phase = 'flight'
      standing.elapsed = 0
      standing.duration = standing.plan.flightTime
      velocity.x = standing.plan.direction[0] * standing.plan.speed
      velocity.z = standing.plan.direction[1] * standing.plan.speed
      delta.x = velocity.x * dt
      delta.z = velocity.z * dt
      standingLaunch = true
    } else {
      const preparation = stepStandingJumpPreparation(character, collider, dt)
      if (preparation) {
        const q = body.rotation()
        const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y))
        const goal = Math.atan2(-standing.plan.direction[0], -standing.plan.direction[1])
        const difference = Math.atan2(Math.sin(goal - yaw), Math.cos(goal - yaw))
        const nextYaw = yaw + Math.max(-6 * dt, Math.min(6 * dt, difference))
        body.setNextKinematicRotation(eulerToRapierQuaternion([0, nextYaw, 0]))
        character.angularVelocity = { x: 0, y: 0, z: 0 }
        const m = preparation.movement
        body.setNextKinematicTranslation({ x: position.x + m.x, y: position.y + m.y, z: position.z + m.z })
        velocity.x = velocity.y = velocity.z = 0
        character.grounded = true
        character.jumpHeld = motion?.jump === true
        character.target = undefined
        return
      }
    }
  }
  // The walking transformer accelerates during flight. Ignore its braking
  // tail when the player releases forward during the landing, otherwise it
  // can carry the character off the far side of a small platform.
  if (character.landingRecovery !== undefined && character.grounded && !standingLaunch) {
    const recovery = character.landingRecovery
    const q = body.rotation()
    const forwardTravel = -2 * (q.w * q.y + q.x * q.z) * delta.x - (1 - 2 * (q.x * q.x + q.y * q.y)) * delta.z
    const braking = !motion?.standingJumpForward && forwardTravel > 1e-6
    const scale = braking ? 0 : Math.max(0, Math.min(1, (0.2 - recovery) / 0.2))
    delta.x *= scale
    delta.z *= scale
    character.landingRecovery = braking ? 0.2 : recovery - dt > 0 ? recovery - dt : undefined
  }
  let traversalJumpReady = jumpPressed
  const explorerRun = character.runningApproach || chain || (!late && jumpPressed && motion?.explorerAssist && motion.standingJumpForward &&
    wasGrounded && !standingLaunch && !motion.crouch && !character.sitting && horizontalSpeed >= 2.5)
  const approach = explorerRun ? runningTakeoff(world, body, collider, delta, dt,
    character.maxStepHeight ?? 0.45, character.runningApproach, vertical?.climbHeight, !!chain) : undefined
  const lipLaunch = approach === 'launch'
  character.runningApproach = lipLaunch ? undefined : approach
  if (explorerRun || late) {
    character.traversalJumpTime = undefined
    traversalJumpReady = !character.runningApproach
  } else if (traversal) {
    const speed = Math.hypot(delta.x, delta.z) / dt
    if (!character.grounded || character.sitting) {
      character.traversalJumpTime = undefined
      traversalJumpReady = false
    } else if (standingLaunch) {
      traversalJumpReady = true
      character.traversalJumpTime = undefined
    } else if (jumpPressed || character.traversalJumpTime !== undefined) {
      const edge = speed >= 2.5
        ? distanceToTraversalEdge(world, body, collider, delta.x / (speed * dt), delta.z / (speed * dt), speed * 0.18)
        : undefined
      const waiting = edge !== undefined && edge > speed * dt + 0.025 && (character.traversalJumpTime ?? 0) < 0.22
      traversalJumpReady = !waiting
      if (waiting) character.traversalJumpTime = (character.traversalJumpTime ?? 0) + dt
      else character.traversalJumpTime = undefined
    } else traversalJumpReady = false
  }
  const plannedLaunch = !!late || standingLaunch || lipLaunch || (!!chain && !character.runningApproach)
  const effectiveJumpPressed = plannedLaunch || (!character.runningApproach &&
    (traversal && character.grounded ? traversalJumpReady : jumpPressed))
  const rig = vertical?.ledgeGrab
  const mantleStep = character.mantle?.step(world, body, collider, {
    dt, delta, controlDelta: character.target ? {
      x: character.target.x - position.x, y: character.target.y - position.y, z: character.target.z - position.z,
    } : undefined,
    hipStep: motion?.explorerAssist === true && motion.standingJumpForward === true && driving &&
      !character.sitting && !character.runningApproach && !character.standingJump && !motion.jump &&
      character.ladderPhase === undefined && character.landingRecovery === undefined,
    jumpPressed: effectiveJumpPressed && !character.sitting, jumpHeld: motion?.jump === true && !character.sitting,
    grounded: character.grounded, crouch: motion?.crouch === true,
    crouchAmount: character.posture?.crouch ?? 0, gravityScale: character.gravityScale,
  })
  if (mantleStep) {
    velocity.x = velocity.y = velocity.z = 0
    character.grounded = mantleStep.grounded
    // Restore forward drive progressively after the feet take the load.
    if (mantleStep.completedHipStep) character.landingRecovery = 0.28
    if (mantleStep.position) {
      // Keep body alignment fixed until the measured hand contacts release;
      // only an opt-in corner transfer may turn the body while hanging.
      body.setNextKinematicRotation(mantleStep.rotation ?? body.rotation())
      character.angularVelocity = { x: 0, y: 0, z: 0 }
      body.setNextKinematicTranslation(mantleStep.position)
      // A held ledge is support. Its controlled motion is not a ballistic fall.
      if (traversal) character.traversalPeakY = undefined
      character.explorerFlight = undefined
      character.runOff = undefined
      character.runningApproach = undefined
      character.standingJump = undefined
      character.jumpHeld = motion?.jump === true
      character.target = undefined
      return
    }
  }
  if (traversal) clipLadderApproach(collider, character, delta)
  if (motion?.explorerAssist && wasGrounded && !effectiveJumpPressed && !character.standingJump &&
    character.traversalJumpTime === undefined && !character.runningApproach && !mantleStep) {
    const override = driving && (character.edgeStop === 'released' || character.edgeStop === 'crossing')
    const { x, z } = delta
    const blocked = assistExplorerEdge(world, body, collider, delta, dt,
      character.maxStepHeight ?? 0.45, !!character.edgeStop, !driving, vertical?.climbHeight,
      motion.standingJumpForward && !character.runOff ? lip => {
        const c = collider.translation()
        const advance = Math.max(0, lip - 0.008) / Math.hypot(x, z)
        character.runOff = {
          origin: { x: c.x + x * advance, y: c.y, z: c.z + z * advance },
          vx: x / dt, vz: z / dt, remaining: 0.12 - dt * (1 - advance),
        }
      } : undefined)
    if (override && blocked) {
      delta.x = x
      delta.z = z
      character.edgeStop = 'crossing'
    } else if (blocked) {
      character.edgeStop = driving ? 'held' : 'released'
    } else if (horizontalSpeed > 0.001) character.edgeStop = undefined
  }
  let result = character.controller.computeMovement(collider, delta, filter)
  let climbed = false
  let nearLedge = false
  const climbHeight = vertical?.climbHeight
  const automaticClimb = vertical?.automaticClimb === true
  if (vertical && !plannedLaunch && ((automaticClimb || rig) ? !jumpPressed : motion?.jump) && character.grounded && climbHeight !== undefined &&
    Number.isFinite(climbHeight) && climbHeight > 0 && Math.hypot(delta.x, delta.z) > 1e-5) {
    const distance = Math.hypot(delta.x, delta.z)
    // Traversal stairs can have narrow treads. A long probe may reach a
    // subsequent riser and lift the capsule above its current support.
    const probeScale = Math.max(1, (traversal ? 0.1 : 0.5) / distance)
    const climb = character.controller.computeClimbMovement(collider, {
      x: delta.x * probeScale, y: delta.y, z: delta.z * probeScale,
    }, Math.min(2, climbHeight), filter)
    const progress = (m: RAPIER.Vector) => m.x * delta.x + m.z * delta.z
    nearLedge = progress(climb.movement) < distance * distance * probeScale - distance * 0.02 ||
      climb.movement.y > result.movement.y + 0.05
    if (progress(result.movement) < distance * distance * 0.95 &&
      climb.grounded && climb.movement.y > result.movement.y + 0.05 &&
      progress(climb.movement) > progress(result.movement) + Math.hypot(delta.x, delta.z) * 0.005) {
      // Rapier needs enough horizontal travel to detect a top. Limit the
      // probe's horizontal result to this step's requested travel.
      const fraction = Math.min(1, progress(climb.movement) / (distance * distance))
      result = { grounded: true, movement: {
        x: delta.x * fraction, y: climb.movement.y, z: delta.z * fraction,
      } }
      climbed = true
    }
  }
  // Legacy controllers arbitrate Up between climbing and jumping.
  // Automatic stepping leaves the jump press available immediately.
  if (automaticClimb || rig || traversal || !motion?.jump || !character.grounded || climbed) character.pendingJumpTime = undefined
  else if (!character.jumpHeld) character.pendingJumpTime = 0
  else if (character.pendingJumpTime !== undefined) character.pendingJumpTime += dt
  const jumpReady = traversal || automaticClimb || rig ? effectiveJumpPressed
    : character.pendingJumpTime !== undefined && (!nearLedge || character.pendingJumpTime >= 0.15)
  if (vertical && (motion?.jump || plannedLaunch || traversal && jumpReady) && jumpReady && (character.grounded || late) && !climbed && !character.sitting &&
    (character.posture?.crouch ?? 0) < 0.1) {
    const jumpSpeed = Number.isFinite(vertical.jumpSpeed) && vertical.jumpSpeed! > 0 ? vertical.jumpSpeed! : 5.2
    velocity.y = jumpSpeed
    if (late) {
      delta.x = late.vx * dt
      delta.z = late.vz * dt
      delta.y = gravity.y * character.gravityScale * dt * dt
    }
    if (traversal && Math.hypot(delta.x, delta.z) < 0.3 * dt) {
      const q = body.rotation()
      const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z))
      const rear = character.mantle?.reverseJumpDirection
      velocity.x = (rear?.x ?? -Math.sin(yaw)) * 2.4
      velocity.z = (rear?.z ?? -Math.cos(yaw)) * 2.4
      delta.x += velocity.x * dt
      delta.z += velocity.z * dt
    }
    const launchStride = Math.hypot(delta.x, delta.z)
    const landing = !standingLaunch && (late || lipLaunch || motion?.explorerAssist && motion.standingJumpForward)
      ? aimRunningJump(world, body, collider, delta, dt, -gravity.y * character.gravityScale,
        jumpSpeed, lipLaunch || !!late, late?.origin) : undefined
    if (landing?.adjusted) {
      // A deliberately shortened jump needs the same landing pause as a
      // standing jump. The recovery timer only advances on supported steps.
      if (Math.hypot(delta.x, delta.z) < launchStride - 1e-5) character.landingRecovery = 0.38
      body.setNextKinematicRotation(eulerToRapierQuaternion([0, Math.atan2(-delta.x, -delta.z), 0]))
      character.angularVelocity = { x: 0, y: 0, z: 0 }
    }
    if (late) {
      // Solve from the current pose to the original landing, without snapping
      // back to the lip or adding the distance already covered while falling.
      const c = collider.translation()
      const g = -gravity.y * character.gravityScale
      if (g > 0) {
        velocity.y = Math.sqrt(jumpSpeed ** 2 + 2 * g * Math.max(0, late.origin.y - c.y))
        const duration = landing?.flightTime ?? 2 * jumpSpeed / g
        const adjusted = duration + (velocity.y - jumpSpeed) / g
        delta.x = ((late.origin.x - c.x) * dt + delta.x * duration) / adjusted
        delta.z = ((late.origin.z - c.z) * dt + delta.z * duration) / adjusted
        // Never pull back toward a tiny landing already passed during grace.
        if (delta.x * late.vx + delta.z * late.vz < 0) delta.x = delta.z = 0
      }
    }
    character.runOff = undefined
    if (plannedLaunch || motion?.explorerAssist) character.explorerFlight = {}
    character.mantle?.startJump()
    delta.y += velocity.y * dt
    if (traversal) clipLadderApproach(collider, character, delta)
    result = character.controller.computeMovement(collider, delta, filter)
    character.pendingJumpTime = undefined
  }
  if (motion?.explorerAssist && wasGrounded && horizontalSpeed >= 2.5 && !effectiveJumpPressed && !motion.crouch &&
    !motion.sit && character.ladderPhase === undefined && !mantleStep && !character.standingJump) {
    result = resolveExplorerStairStep(world, body, collider, character, delta, result,
      Math.max(character.maxStepHeight ?? 0.45, vertical?.automaticClimb ? vertical.climbHeight ?? 0 : 0))
  } else character.explorerStepSupport = undefined
  character.jumpHeld = motion?.jump === true
  if (vertical && velocity.y > 0 && result.movement.y < delta.y - 0.005) velocity.y = 0
  character.grounded = result.grounded && (!vertical || velocity.y <= 0)
  // Spread a grounded step-down over a few frames while retaining support.
  if (traversal && wasGrounded && character.grounded && result.movement.y < -2.5 * dt) {
    result.movement.y = -2.5 * dt
  }
  if (!character.grounded && dt > 0) {
    // Carry the resolved velocity through flight, including collision clipping.
    velocity.x = result.movement.x / dt
    velocity.z = result.movement.z / dt
  }
  if (character.grounded) character.mantle?.clearSearch()
  if (result.grounded && velocity.y < 0) velocity.x = velocity.y = velocity.z = 0
  if (character.grounded && !wasGrounded) {
    character.runOff = undefined
    velocity.x = velocity.z = 0
  }
  if (character.standingJump?.phase === 'flight') {
    character.standingJump.elapsed += dt
    if (character.grounded && !standingLaunch) {
      character.standingJump = undefined
      character.landingRecovery = 0.38
    }
  }
  if (character.grounded && character.vehicleTurnRate === undefined && (!wasGrounded || !hadRotationChange)) {
    character.angularVelocity = { x: 0, y: 0, z: 0 }
  }
  trackTraversalFall(character, wasGrounded, position.y, position.y + result.movement.y)
  body.setNextKinematicTranslation({
    x: position.x + result.movement.x,
    y: position.y + result.movement.y,
    z: position.z + result.movement.z,
  })
  character.target = undefined
}
