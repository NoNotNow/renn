import { Quaternion } from 'three'
import type { RigidBodyType } from '@dimforge/rapier3d-compat'
import { isSnapshotCharacterControllerMotion, isSnapshotCharacterGetUp, isSnapshotSocketGrabs, type SnapshotEntity } from '../snapshot'
import type { SocketGrabSnapshot } from '@/physics/socketGrabSnapshot'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { quaternionToEuler } from '@/utils/rotationUtils'
import type { Vec3 } from '@/types/world'

const vec = ({ x, y, z }: { x: number; y: number; z: number }): Vec3 => [x, y, z]
// Rapier's public RigidBodyType.KinematicVelocityBased enum value. Keep the WASM
// module lazily loaded by the scene's existing physics bootstrap.
const KINEMATIC_VELOCITY_BASED: RigidBodyType = 3
export const SNAPSHOT_NUMERIC_TOLERANCE = 1e-4
const close = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) <= SNAPSHOT_NUMERIC_TOLERANCE)

/** Empty grab lists are omitted for compatibility with older snapshots. */
export function captureSnapshotGrabs(physics: PhysicsWorld | null): SocketGrabSnapshot[] | undefined {
  const grabs = physics?.captureGameTesterGrabs()
  return grabs?.length ? grabs : undefined
}

export function captureSnapshotEntities(registry: RenderItemRegistry, physics: PhysicsWorld | null): SnapshotEntity[] {
  return Array.from(registry.getAllPoses(), ([id, pose]) => {
    const body = physics?.getBody(id)
    const q = body?.rotation() ?? registry.getRotationAsQuaternion(id) ?? new Quaternion()
    const characterGetUp = registry.get(id)?.characterAnimation?.captureGetUpState()
    const characterControllerMotion = physics?.captureCharacterControllerMotion(id)
    return {
      id, position: body ? vec(body.translation()) : [...pose.position], quaternion: [q.x, q.y, q.z, q.w],
      scale: [...pose.scale], linearVelocity: body ? vec(body.linvel()) : null,
      angularVelocity: body ? vec(body.angvel()) : null,
      sleeping: body?.isDynamic() ? body.isSleeping() : undefined,
      vehicleTransitionLocked: registry.get(id)?.vehicleTransitionLocked,
      colliderSensor: body && body.numColliders() ? body.collider(0).isSensor() : undefined,
      ...(characterGetUp ? { characterGetUp } : {}),
      ...(characterControllerMotion ? { characterControllerMotion } : {}),
    }
  })
}

export interface SnapshotEntityRestoreResult {
  /** False when any requested entity or grab state could not be restored. */
  ok: boolean
  warnings: string[]
}

export function restoreSnapshotEntities(registry: RenderItemRegistry, physics: PhysicsWorld | null, entities: SnapshotEntity[], grabs?: SocketGrabSnapshot[]): SnapshotEntityRestoreResult {
  const warnings: string[] = []
  let ok = true
  const issue = (...messages: string[]): void => {
    if (!messages.length) return
    ok = false
    warnings.push(...messages)
  }
  const live = registry.getAllPoses()
  // Release previous joints and restore target body modes before applying and
  // verifying entity velocities. This also clears grabs for legacy snapshots.
  const validGrabs = grabs === undefined || isSnapshotSocketGrabs(grabs, new Set(live.keys()))
  if (!validGrabs) issue('Invalid socket grab state')
  if (physics) issue(...physics.restoreGameTesterGrabs(validGrabs ? grabs ?? [] : []))
  else if (grabs?.length) issue('Socket grab physics unavailable')
  for (const entity of entities) {
    const current = live.get(entity.id)
    if (!current) { issue(`Missing entity ${entity.id}`); continue }
    if (![...entity.position, ...entity.quaternion, ...entity.scale, ...(entity.linearVelocity ?? []), ...(entity.angularVelocity ?? [])].every(Number.isFinite)) {
      issue(`Invalid pose for ${entity.id}`); continue
    }
    if (!close(current.scale, entity.scale)) registry.setScale(entity.id, entity.scale)
    registry.setPosition(entity.id, entity.position)
    registry.setRotation(entity.id, quaternionToEuler(new Quaternion(...entity.quaternion)))
    const body = physics?.getBody(entity.id)
    const item = registry.get(entity.id)
    if (item && entity.vehicleTransitionLocked !== undefined) item.vehicleTransitionLocked = entity.vehicleTransitionLocked
    if (entity.characterGetUp !== undefined && !isSnapshotCharacterGetUp(entity.characterGetUp)) {
      issue(`Invalid get-up state for ${entity.id}`)
    } else if (item?.characterAnimation) {
      if (!item.characterAnimation.restoreGetUpState(entity.characterGetUp)) issue(`Could not restore get-up state for ${entity.id}`)
    } else if (entity.characterGetUp !== undefined) {
      issue(`Character animation unavailable for ${entity.id}`)
    }
    if (entity.characterControllerMotion !== undefined) {
      if (!isSnapshotCharacterControllerMotion(entity.characterControllerMotion)) {
        issue(`Invalid character controller motion for ${entity.id}`)
      } else if (!physics?.restoreCharacterControllerMotion(entity.id, entity.characterControllerMotion)) {
        issue(`Character controller unavailable for ${entity.id}`)
      }
    }
    if (entity.colliderSensor !== undefined) physics?.setColliderSensor(entity.id, entity.colliderSensor)
    if (body && entity.linearVelocity && entity.angularVelocity) {
      const rotation = new Quaternion(...entity.quaternion)
      body.setRotation(rotation, true)
      if (body.isKinematic()) {
        body.setNextKinematicTranslation({ x: entity.position[0], y: entity.position[1], z: entity.position[2] })
        body.setNextKinematicRotation(rotation)
      }
      // Rapier computes position-driven kinematic velocities during stepping and
      // ignores the public velocity setters on that body type. Set the saved
      // instantaneous velocities in velocity mode, then restore its original mode
      // without stepping the world in between.
      const originalType = body.bodyType()
      const changeKinematicMode = body.isKinematic() && originalType !== KINEMATIC_VELOCITY_BASED
      if (changeKinematicMode) body.setBodyType(KINEMATIC_VELOCITY_BASED, true)
      try {
        body.setLinvel({ x: entity.linearVelocity[0], y: entity.linearVelocity[1], z: entity.linearVelocity[2] }, true)
        body.setAngvel({ x: entity.angularVelocity[0], y: entity.angularVelocity[1], z: entity.angularVelocity[2] }, true)
      } finally {
        if (changeKinematicMode) body.setBodyType(originalType, true)
      }
      if (body.isDynamic() && entity.sleeping !== undefined) {
        if (entity.sleeping) body.sleep()
        else body.wakeUp()
      }
      physics?.syncBodyToCache(entity.id)
    }
    live.delete(entity.id)
  }
  for (const id of live.keys()) issue(`Unexpected runtime entity ${id}`)
  const restored = new Map(captureSnapshotEntities(registry, physics).map(entity => [entity.id, entity]))
  for (const entity of entities) {
    const actual = restored.get(entity.id)
    if (!actual) continue
    const qMatches = close(actual.quaternion, entity.quaternion) || close(actual.quaternion.map(v => -v), entity.quaternion)
    if (!close(actual.position, entity.position) || !qMatches || !close(actual.scale, entity.scale) ||
      (entity.colliderSensor !== undefined && actual.colliderSensor !== entity.colliderSensor) ||
      (entity.sleeping !== undefined && actual.sleeping !== entity.sleeping) ||
      (entity.vehicleTransitionLocked !== undefined && actual.vehicleTransitionLocked !== entity.vehicleTransitionLocked) ||
      (entity.linearVelocity && (!actual.linearVelocity || !close(actual.linearVelocity, entity.linearVelocity))) ||
      (entity.angularVelocity && (!actual.angularVelocity || !close(actual.angularVelocity, entity.angularVelocity)))) issue(`Pose or velocity mismatch for ${entity.id}`)
  }
  return { ok, warnings }
}
