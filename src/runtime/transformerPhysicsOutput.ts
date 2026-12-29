import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { EnvironmentState, TransformOutput } from '@/types/transformer'
import type { Entity, Rotation } from '@/types/world'

export type TransformerOutputPhysics = Pick<PhysicsWorld,
  'isGrabbed' | 'setCharacterMotion' | 'setVehicleControl' | 'clearVehicleControl' |
  'applyForceFromTransformer' | 'applyImpulseFromTransformer' | 'applyTorqueFromTransformer' |
  'applyRotationFromTransformer' | 'setNextKinematicPose' | 'setPosition' | 'setRotation' |
  'setLinearVelocity' | 'setAngularVelocity'>

function isZeroVec(value: readonly number[] | null | undefined): boolean {
  return !value || (value[0] === 0 && value[1] === 0 && value[2] === 0)
}

function isInertOutput(output: TransformOutput): boolean {
  return isZeroVec(output.force) && isZeroVec(output.impulse) && isZeroVec(output.torque) &&
    isZeroVec(output.addRotation) && !output.setPose && !output.characterMotion
}

/**
 * Apply the chain's physics output in order. A false result skips the caller's
 * color handling for an inert sleeping tick, matching the registry's tick policy.
 */
export function applyTransformerPhysicsOutput(
  physics: TransformerOutputPhysics,
  entity: Pick<Entity, 'id' | 'vehicleSuspension'>,
  output: TransformOutput,
  cached: { isKinematic: boolean },
  env: Pick<EnvironmentState, 'vehicleSuspension' | 'isGrounded'>,
  sleepTick: boolean,
  rotation: Rotation,
  rotationScratch: Rotation,
): boolean {
  // The socket joint owns the held body's motion until release.
  if (physics.isGrabbed(entity.id)) return true
  if (output.characterMotion) physics.setCharacterMotion(entity.id, output.characterMotion)
  if (output.vehicleControl) physics.setVehicleControl(entity.id, output.vehicleControl)
  else if (entity.vehicleSuspension) physics.clearVehicleControl(entity.id)
  if (sleepTick && isInertOutput(output)) return false

  if (output.force) physics.applyForceFromTransformer(entity.id, output.force)
  if (output.impulse) physics.applyImpulseFromTransformer(entity.id, output.impulse)
  if (output.torque) physics.applyTorqueFromTransformer(entity.id, output.torque)
  // A suspended vehicle can steer only through supported wheels.
  if (output.addRotation != null && (!env.vehicleSuspension || env.isGrounded === true)) {
    rotationScratch[0] = rotation[0] + output.addRotation[0]
    rotationScratch[1] = rotation[1] + output.addRotation[1]
    rotationScratch[2] = rotation[2] + output.addRotation[2]
    physics.applyRotationFromTransformer(entity.id, rotationScratch)
  }
  if (output.setPose) {
    const p = output.setPose.position
    const r = output.setPose.rotation
    if (cached.isKinematic) {
      physics.setNextKinematicPose(entity.id, p[0], p[1], p[2], r)
    } else {
      physics.setPosition(entity.id, p[0], p[1], p[2])
      physics.setRotation(entity.id, r)
      physics.setLinearVelocity(entity.id, 0, 0, 0)
      physics.setAngularVelocity(entity.id, 0, 0, 0)
    }
  }
  return true
}
