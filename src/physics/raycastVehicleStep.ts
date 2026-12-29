import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three'
import type { Entity } from '@/types/world'
import { suspensionValue } from './vehicleSuspensionSettings'
import { updateVehicleRecoveryTime, updateVehicleInstabilityTime, VEHICLE_RECOVERY_SECONDS, VEHICLE_INSTABILITY_SECONDS } from './vehicleRecoveryState'
import { findVehicleRecoveryTarget } from './vehicleRecoveryTarget'

export interface RaycastVehicleState {
  controller: RAPIER.DynamicRayCastVehicleController
  entity: Entity
  control?: { throttle: number; steering: number; power: number; brakeForce?: number }
  tireFriction: number
  overturnedTime?: number
  instabilityTime?: number
  hungUpTime?: number
  hungUpCooldown?: number
}

export interface VehicleContactSource {
  getContactSummary(id: string): readonly { normal: [number, number, number] }[]
}

/** Advance one eligible raycast vehicle before the world step. */
export function stepRaycastVehicle(
  world: RAPIER.World, body: RAPIER.RigidBody, vehicle: RaycastVehicleState, id: string, dt: number,
  colliders: ReadonlyMap<string, RAPIER.Collider>, contactSource: VehicleContactSource,
): void {
  const rotation = body.rotation()
  const upY = 1 - 2 * (rotation.x * rotation.x + rotation.z * rotation.z)
  const velocity = body.linvel()
  const angularVelocity = body.angvel()
  const slow = Math.hypot(velocity.x, velocity.y, velocity.z) < 1 &&
    Math.hypot(angularVelocity.x, angularVelocity.y, angularVelocity.z) < 1
  // A wedged chassis can rock and briefly lose contact every solver
  // frame. Accumulate evidence of sustained side contact instead of
  // requiring low angular and vertical velocities on every frame.
  const tiltedContact = upY < 0.65 && contactSource.getContactSummary(id).length > 0
  vehicle.overturnedTime = updateVehicleRecoveryTime(
    vehicle.overturnedTime ?? 0, dt, upY,
    Math.hypot(velocity.x, velocity.z), tiltedContact,
  )
  const angularSpeed = Math.hypot(angularVelocity.x, angularVelocity.y, angularVelocity.z)
  const horizontalSpeed = Math.hypot(velocity.x, velocity.z)
  const suspectRocking = horizontalSpeed < 3 && (angularSpeed > 1.25 || Math.abs(velocity.y) > 1.8)
  const sideContact = suspectRocking && contactSource.getContactSummary(id).some(c => Math.abs(c.normal[1]) < 0.65)
  vehicle.instabilityTime = updateVehicleInstabilityTime(
    vehicle.instabilityTime ?? 0, dt, horizontalSpeed, angularSpeed, velocity.y, sideContact,
  )
  if (vehicle.overturnedTime >= VEHICLE_RECOVERY_SECONDS || vehicle.instabilityTime >= VEHICLE_INSTABILITY_SECONDS) {
    const q = new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w)
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(q)
    const yaw = Math.atan2(-forward.x, -forward.z)
    const upright = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
    const shape = vehicle.entity.shape
    const scale = vehicle.entity.scale ?? [1, 1, 1]
    const width = (shape?.type === 'box' ? shape.width : 2) * Math.abs(scale[0])
    const height = (shape?.type === 'box' ? shape.height : 1) * Math.abs(scale[1])
    const collider = colliders.get(id)
    const target = collider && findVehicleRecoveryTarget(
      world, body, collider, upright, Math.max(width, height) * 0.5 + 0.4,
    )
    // Retry shortly if every nearby pose is obstructed.
    if (!target) {
      vehicle.overturnedTime = Math.min(vehicle.overturnedTime, VEHICLE_RECOVERY_SECONDS - 0.3)
      vehicle.instabilityTime = Math.min(vehicle.instabilityTime, VEHICLE_INSTABILITY_SECONDS - 0.3)
    } else {
      body.setTranslation(target, true)
      body.setRotation(upright, true)
      body.setLinvel({ x: 0, y: 0, z: 0 }, true)
      body.setAngvel({ x: 0, y: 0, z: 0 }, true)
      vehicle.overturnedTime = 0
      vehicle.instabilityTime = 0
      return
    }
  }
  // Wheel rays follow the chassis. On a rolled chassis they can hit
  // walls or the ground sideways and keep injecting suspension forces.
  // Leave the chassis to the rigid-body solver until it is upright.
  if (upY < 0.65) return
  if (body.isSleeping()) return
  const { throttle = 0, steering = 0, power = 0, brakeForce = 0 } = vehicle.control ?? {}
  const tireGrip = suspensionValue(vehicle.entity.vehicleSuspensionSettings, 'grip')
  const rollingResistance = suspensionValue(vehicle.entity.vehicleSuspensionSettings, 'rollingResistance')
  const carFriction = Math.max(0, vehicle.tireFriction)
  const gravity = Math.hypot(world.gravity.x, world.gravity.y, world.gravity.z)
  const contact0 = vehicle.controller.wheelIsInContact(0)
  const contact1 = vehicle.controller.wheelIsInContact(1)
  const contact2 = vehicle.controller.wheelIsInContact(2)
  const contact3 = vehicle.controller.wheelIsInContact(3)
  const contactCount = Number(contact0) + Number(contact1) + Number(contact2) + Number(contact3)
  vehicle.hungUpCooldown = Math.max(0, (vehicle.hungUpCooldown ?? 0) - dt)
  // A chassis balanced on an obstacle can lose all wheel contact. Under
  // sustained throttle, give it a small upward impulse to regain contact.
  // This is a physical impulse, so walls continue to block the vehicle.
  if (upY > 0.6 && contactCount === 0 && Math.abs(throttle) > 0.1 && slow &&
      contactSource.getContactSummary(id).length > 0 && vehicle.hungUpCooldown === 0) {
    vehicle.hungUpTime = (vehicle.hungUpTime ?? 0) + dt
    if (vehicle.hungUpTime >= 1.5) {
      body.applyImpulse({ x: 0, y: body.mass() * 1.5, z: 0 }, true)
      vehicle.hungUpTime = 0
      vehicle.hungUpCooldown = 2
    }
  } else {
    vehicle.hungUpTime = 0
  }
  const frontContact = contact0 || contact1
  for (let i = 0; i < 4; i++) {
    // Ray-cast tires do not automatically inherit collider friction.
    // Normalize the geometric mean so two default (0.5) surfaces retain
    // the configured tire grip. Contacts come from the previous update.
    const groundFriction = Math.max(0, vehicle.controller.wheelGroundObject(i)?.friction() ?? 0.5)
    const grip = tireGrip * Math.sqrt(carFriction * groundFriction) / 0.5
    vehicle.controller.setWheelFrictionSlip(i, grip)
    vehicle.controller.setWheelSideFrictionStiffness(i, grip > 0 ? 1 : 0)
    // Rapier can apply straight-line engine force even at zero slip
    // friction. Bound it by the approximate per-wheel traction load.
    // Share drive and coasting forces among the tires actually on the
    // ground. A single contact can propel the car across an uneven edge.
    const wheelInContact = i === 0 ? contact0 : i === 1 ? contact1 : i === 2 ? contact2 : contact3
    const share = wheelInContact ? 1 / contactCount : 0
    const maxForce = body.mass() * gravity * grip * share
    const requestedForce = -throttle * power * share
    vehicle.controller.setWheelEngineForce(i, Math.max(-maxForce, Math.min(maxForce, requestedForce)))
    // Wheel brakes take an impulse limit. Apply a small rolling
    // resistance only while coasting, and cap it by available traction.
    const coastImpulse = throttle === 0 && brakeForce === 0
      ? body.mass() * gravity * Math.min(rollingResistance, grip) * dt * share : 0
    const brakeImpulse = Math.min(maxForce, Math.max(0, brakeForce) * share) * dt
    vehicle.controller.setWheelBrake(i, coastImpulse + brakeImpulse)
    // Use the rear contact to steer if both front tires are airborne.
    const wheelSteering = i < 2 ? steering * 0.5 : !frontContact ? -steering * 0.5 : 0
    vehicle.controller.setWheelSteering(i, wheelSteering)
  }
  vehicle.controller.updateVehicle(dt, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS)
  // Damp pitch and roll during partial contact. Keep yaw responsive
  // and leave airborne vehicles entirely to rigid-body physics.
  if (contactCount > 0 && contactCount < 4) {
    const q = body.rotation()
    const up = {
      x: 2 * (q.x * q.y - q.w * q.z),
      y: 1 - 2 * (q.x * q.x + q.z * q.z),
      z: 2 * (q.y * q.z + q.w * q.x),
    }
    const angular = body.angvel()
    const yaw = angular.x * up.x + angular.y * up.y + angular.z * up.z
    const damping = Math.exp(-(4 - contactCount) * 1.5 * dt)
    body.setAngvel({
      x: yaw * up.x + (angular.x - yaw * up.x) * damping,
      y: yaw * up.y + (angular.y - yaw * up.y) * damping,
      z: yaw * up.z + (angular.z - yaw * up.z) * damping,
    }, false)
  }
}
