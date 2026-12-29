import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three'
import type { LoadedEntity } from '@/loader/loadWorld'
import type { RennWorld, Entity, ScriptDef, WorldSleepingSettings } from '@/types/world'
import type { Rotation, Vec3 } from '@/types/world'
import { DEFAULT_GRAVITY, DEFAULT_ROTATION } from '@/types/world'
import { ensureMeshoptSimplifierReady } from '@/utils/meshSimplifier'
import { eulerToRapierQuaternion } from '@/utils/rotationUtils'
import { computeColliderVolume, createColliderDesc } from '@/physics/colliderDescBuilder'
import type { CollisionImpact } from '@/scripts/scriptCtx'
import { suspensionValue } from './vehicleSuspensionSettings'
import { updateVehicleRecoveryTime, updateVehicleInstabilityTime, VEHICLE_RECOVERY_SECONDS, VEHICLE_INSTABILITY_SECONDS } from './vehicleRecoveryState'
import { findVehicleRecoveryTarget } from './vehicleRecoveryTarget'
import { CharacterController } from './characterController'
import type { CharacterControllerSettings, CharacterVerticalMotionSettings } from './characterController'
import { CharacterPosture } from './characterPosture'
import { beginCharacterLedgeGrab, findCharacterLedgeTarget, ledgeReachOffset, findCharacterMantle, mantlePosition, mantleStepClear, LEDGE_CATCH_SECONDS, LEDGE_HANG_SECONDS, type LedgeGrabState, type LedgeTarget, type MantleState } from './characterMantle'
import { resolveCollisionGroups } from './collisionGroups'

export type CollisionPair = { entityIdA: string; entityIdB: string; impact?: CollisionImpact }

export type CharacterMotionInput = { jump: boolean; crouch: boolean }
export type CharacterMotionState = {
  grounded: boolean
  airborne: boolean
  crouch: number
  verticalVelocity: number
  mantle?: { progress: number; height: number; handTarget: { x: number; y: number; z: number }; phase?: 'catch' | 'hang' | 'climb' }
}

export interface RaycastResult {
  hit: boolean
  /** Distance along the ray to the hit point. 0 when no hit. */
  distance: number
  /** Id of the hit entity. Empty string when no hit. */
  entityId: string
}

function pairKey(handle1: number, handle2: number): string {
  const lo = Math.min(handle1, handle2)
  const hi = Math.max(handle1, handle2)
  return `${lo},${hi}`
}

/** Chamfer the ends of vehicle chassis so a glancing post contact can slide
 * along the body. Tire traction is handled separately by the wheel controller. */
function createVehicleAwareColliderDesc(entity: Entity, mesh: THREE.Mesh, dynamic: boolean): RAPIER.ColliderDesc | null {
  if (entity.colliderEnabled === false) return null
  if (!dynamic || !entity.vehicleSuspension || entity.shape?.type !== 'box') {
    return createColliderDesc(entity.shape, entity, mesh)
  }
  const scale = entity.scale ?? [1, 1, 1]
  const x = entity.shape.width * Math.abs(scale[0]) / 2
  const y = entity.shape.height * Math.abs(scale[1]) / 2
  const z = entity.shape.depth * Math.abs(scale[2]) / 2
  const cutX = x * 0.98
  const cutZ = Math.min(z * 0.8, x * 1.8)
  const outline = [[-x, -z + cutZ], [-x + cutX, -z], [x - cutX, -z], [x, -z + cutZ],
    [x, z - cutZ], [x - cutX, z], [-x + cutX, z], [-x, z - cutZ]]
  const points = new Float32Array(outline.flatMap(([px, pz]) => [px, -y, pz, px, y, pz]))
  return RAPIER.ColliderDesc.convexHull(points) ?? createColliderDesc(entity.shape, entity, mesh)
}

/** Mass contribution of extra model-node colliders (kg/m³). They add collision, not weight. */
const MODEL_COLLIDER_DENSITY = 0.05

export type CachedTransform = {
  position: { x: number; y: number; z: number }
  rotation: { x: number; y: number; z: number; w: number }
  linvel: { x: number; y: number; z: number }
  angvel: { x: number; y: number; z: number }
  isKinematic: boolean
  isSleeping: boolean
}

export class PhysicsWorld {
  private readonly world: RAPIER.World
  private readonly bodyMap: Map<string, RAPIER.RigidBody> = new Map()
  /** Dynamic bodies are the only bodies that can retain user forces. */
  private readonly dynamicBodyIds = new Set<string>()
  private readonly movingBodyIds = new Set<string>()
  private readonly grabs = new Map<string, { targetId: string; joint: RAPIER.ImpulseJoint }>()
  private readonly colliderMap: Map<string, RAPIER.Collider> = new Map()
  /** Extra colliders that follow model nodes (see {@link Entity.modelColliders}). */
  private readonly modelColliderMap: Map<string, RAPIER.Collider[]> = new Map()
  private readonly characters = new Map<string, {
    controller: CharacterController
    key: string
    gravityScale: number
    velocity: { x: number; y: number; z: number }
    target?: { x: number; y: number; z: number }
    targetYaw?: number
    vehicleTurnRate?: number
    grounded: boolean
    verticalMotion?: CharacterVerticalMotionSettings
    posture?: CharacterPosture
    motion?: CharacterMotionInput
    jumpHeld?: boolean
    pendingJumpTime?: number
    mantle?: MantleState
    ledgeGrab?: LedgeGrabState
    ledgeTarget?: LedgeTarget
    ledgeSearchActive?: boolean
    stepHeight: number
  }>()
  private readonly characterControllers = new Map<string, { controller: CharacterController; users: number }>()
  /** Rapier updates its query broad phase during step, after collider edits. */
  private characterQueriesReady = false
  private readonly vehicles = new Map<string, {
    controller: RAPIER.DynamicRayCastVehicleController
    entity: Entity
    control?: { throttle: number; steering: number; power: number; brakeForce?: number }
    tireFriction: number
    overturnedTime?: number
    instabilityTime?: number
    hungUpTime?: number
    hungUpCooldown?: number
  }>()
  private readonly colliderHandleToEntityId: Map<number, string> = new Map()
  private lastCollisions: CollisionPair[] = []
  private disposed: boolean = false
  private scratchRay: RAPIER.Ray | null = null
  private stepping: boolean = false
  private readonly cachedTransforms: Map<string, CachedTransform> = new Map()
  /** Reused each step in drainContactForceEvents; cleared before fill. */
  private readonly contactForceByPair: Map<string, CollisionImpact> = new Map()
  private eventQueue: RAPIER.EventQueue | null = null
  /** When set from world JSON, per-body timers advance toward `body.sleep()`. */
  private readonly sleepingConfig: WorldSleepingSettings | undefined
  private readonly customSleepTimers: Map<string, number> = new Map()

  /**
   * Per-entity touching/support cache, rebuilt once per step() from narrow-phase.
   * Avoids N separate contactPairsWith+contactPair calls during executeTransformers,
   * which otherwise create thousands of temporary WASM wrapper objects per frame
   * (each triggering FinalizationRegistry register/unregister overhead).
   */
  private readonly touchingCache: Map<string, { touching: boolean; touchingSide?: boolean; supportVelocity?: [number, number, number] }> = new Map()
  /** Entity ids that need touching cache rebuilt each step (set by caller). */
  private readonly touchingCacheEntityIds: Set<string> = new Set()
  /** Bodies disabled via distance-culling sleep (Rapier `setEnabled(false)`). */
  private readonly culledForDistance: Set<string> = new Set()

  constructor(gravity: [number, number, number] = DEFAULT_GRAVITY, sleeping?: WorldSleepingSettings) {
    this.world = new RAPIER.World({ x: gravity[0], y: gravity[1], z: gravity[2] })
    this.eventQueue = new RAPIER.EventQueue(true)
    this.sleepingConfig = sleeping
  }

  setGravity(gravity: [number, number, number]): void {
    const current = this.world.gravity
    if (current.x === gravity[0] && current.y === gravity[1] && current.z === gravity[2]) return
    this.world.gravity = { x: gravity[0], y: gravity[1], z: gravity[2] }
    for (const [id, vehicle] of Array.from(this.vehicles)) this.configureVehicle(id, vehicle.entity)
  }

  addEntity(entity: Entity, mesh: THREE.Mesh, scriptDefs?: Record<string, ScriptDef>): void {
    this.characterQueriesReady = false
    const bodyType = entity.bodyType ?? 'static'
    const position = entity.position ?? [0, 0, 0]
    const rotation = entity.rotation ?? DEFAULT_ROTATION

    // Create rigid body description
    let rigidBodyDesc: RAPIER.RigidBodyDesc
    switch (bodyType) {
      case 'dynamic':
        rigidBodyDesc = RAPIER.RigidBodyDesc.dynamic()
        if (this.sleepingConfig) {
          rigidBodyDesc.setCanSleep(true)
        }
        break
      case 'kinematic':
        rigidBodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
        break
      case 'static':
      default:
        rigidBodyDesc = RAPIER.RigidBodyDesc.fixed()
        break
    }

    // Set position
    rigidBodyDesc.setTranslation(position[0], position[1], position[2])
    
    // Convert Euler angles to quaternion for Rapier
    const quat = eulerToRapierQuaternion(rotation)
    // Rapier quaternions are already normalized by eulerToRapierQuaternion
    rigidBodyDesc.setRotation(quat)

    // Create the rigid body
    const rigidBody = this.world.createRigidBody(rigidBodyDesc)
    this.bodyMap.set(entity.id, rigidBody)
    if (bodyType === 'dynamic') this.dynamicBodyIds.add(entity.id)
    if (bodyType === 'dynamic' || bodyType === 'kinematic') this.movingBodyIds.add(entity.id)

    // Set damping for dynamic bodies to provide natural friction-like behavior
    if (bodyType === 'dynamic') {
      // Linear damping: resists linear motion (like air/rolling resistance)
      rigidBody.setLinearDamping(entity.linearDamping ?? 0.3)
      // Angular damping: resists rotation
      rigidBody.setAngularDamping(entity.angularDamping ?? 0.3)
    }

    // Create collider for the shape (pass mesh for trimesh extraction)
    const colliderDesc = createVehicleAwareColliderDesc(entity, mesh, bodyType === 'dynamic')
    if (colliderDesc) {
      colliderDesc.setCollisionGroups(resolveCollisionGroups(entity))
      colliderDesc.setSensor(entity.colliderSensor ?? false)
      if (entity.colliderSensor) colliderDesc.setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.ALL)
      // Set physics properties
      colliderDesc.setRestitution(entity.restitution ?? 0)
      const frictionValue = entity.friction ?? 0.5
      colliderDesc.setFriction(entity.vehicleSuspension ? Math.min(frictionValue, 0.05) : frictionValue)

      // Enable collision events for entities with onCollision scripts
      const hasCollisionScript =
        scriptDefs &&
        entity.scripts &&
        entity.scripts.some((id) => {
          const d = scriptDefs[id]
          return d && typeof d === 'object' && 'event' in d && d.event === 'onCollision'
        })
      if (hasCollisionScript || entity.colliderSensor) {
        colliderDesc.setActiveEvents(
          RAPIER.ActiveEvents.COLLISION_EVENTS | RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS
        )
      }

      if (bodyType === 'dynamic' && entity.vehicleSuspension && entity.shape?.type === 'box') {
        colliderDesc.setMass(entity.mass ?? computeColliderVolume(entity.shape, entity.scale))
      } else if (bodyType === 'dynamic' && entity.mass !== undefined) {
        const volume = computeColliderVolume(entity.shape, entity.scale)
        if (volume > 0) {
          colliderDesc.setDensity(entity.mass / volume)
        } else {
          colliderDesc.setMass(entity.mass) // trimesh, plane when dynamic
        }
      }

      const collider = this.world.createCollider(colliderDesc, rigidBody)
      this.colliderMap.set(entity.id, collider)
      this.colliderHandleToEntityId.set(collider.handle, entity.id)
    }
    this.addModelColliders(entity, rigidBody)
    this.configureCharacter(entity.id, entity)
    this.configureVehicle(entity.id, entity)
  }

  /** Extra colliders that track model nodes; the render loop rewrites their parent-relative pose each frame. */
  private addModelColliders(entity: Entity, rigidBody: RAPIER.RigidBody): void {
    const specs = entity.modelColliders
    if (!specs?.length || entity.colliderEnabled === false) return
    const colliders: RAPIER.Collider[] = []
    for (const spec of specs) {
      const desc = createColliderDesc(spec.shape, { ...entity, scale: [1, 1, 1] })
      if (!desc) continue
      desc.setCollisionGroups(resolveCollisionGroups(entity))
      desc.setRestitution(entity.restitution ?? 0)
      desc.setFriction(entity.friction ?? 0.5)
      // A model part is a hull around visible geometry, not extra chassis: keep its density low so
      // `entity.mass` stays the mass the drive stages are tuned against.
      desc.setDensity(MODEL_COLLIDER_DENSITY)
      if (spec.offset) desc.setTranslation(spec.offset[0], spec.offset[1], spec.offset[2])
      if (spec.rotation) {
        const q = eulerToRapierQuaternion(spec.rotation)
        desc.setRotation(q)
      }
      const extra = this.world.createCollider(desc, rigidBody)
      this.colliderHandleToEntityId.set(extra.handle, entity.id)
      colliders.push(extra)
    }
    if (colliders.length) this.modelColliderMap.set(entity.id, colliders)
  }

  /**
   * Move a model collider within its body. Called after the model animates so the physical part
   * tracks the visual joint (arm, bucket) instead of sweeping through geometry.
   */
  setModelColliderPose(
    entityId: string,
    index: number,
    translation: { x: number; y: number; z: number },
    rotation: { x: number; y: number; z: number; w: number },
  ): void {
    const collider = this.modelColliderMap.get(entityId)?.[index]
    if (!collider) return
    collider.setTranslationWrtParent(translation)
    collider.setRotationWrtParent(rotation)
  }

  /** Reconfigure an opt-in controller after body or collider edits. */
  configureCharacter(id: string, entity: Entity): void {
    const previous = this.characters.get(id)
    if (previous) {
      previous.posture?.restore()
      const shared = this.characterControllers.get(previous.key)
      if (shared && --shared.users === 0) {
        shared.controller.dispose()
        this.characterControllers.delete(previous.key)
      }
      this.characters.delete(id)
    }
    const settings = entity.kinematicVehicleController ?? entity.characterController
    if (this.bodyMap.get(id)?.isKinematic() && this.colliderMap.has(id) && settings) {
      const controllerSettings: CharacterControllerSettings = {
        offset: settings.offset, maxStepHeight: settings.maxStepHeight ?? (entity.kinematicVehicleController ? 0 : undefined),
        minStepWidth: settings.minStepWidth, maxSlopeAngle: settings.maxSlopeAngle ?? (entity.kinematicVehicleController ? Math.PI / 6 : undefined),
        snapToGroundDistance: settings.snapToGroundDistance, slide: settings.slide,
        collideWithDynamicBodies: settings.collideWithDynamicBodies,
      }
      const key = JSON.stringify(controllerSettings)
      let shared = this.characterControllers.get(key)
      if (!shared) {
        shared = { controller: new CharacterController(this.world, controllerSettings), users: 0 }
        this.characterControllers.set(key, shared)
      }
      shared.users++
      const verticalMotion = entity.kinematicVehicleController ? undefined : entity.characterController?.verticalMotion
      const collider = this.colliderMap.get(id)!
      this.characters.set(id, {
        controller: shared.controller, key,
        gravityScale: Number.isFinite(settings.gravityScale) ? settings.gravityScale! : 1,
        vehicleTurnRate: entity.kinematicVehicleController
          ? Math.max(0, Number.isFinite(entity.kinematicVehicleController.maxTurnRate)
            ? entity.kinematicVehicleController.maxTurnRate! : Math.PI / 2)
          : undefined,
        velocity: { x: 0, y: 0, z: 0 }, grounded: false,
        verticalMotion,
        stepHeight: entity.characterController?.maxStepHeight ?? 0.3,
        posture: verticalMotion ? CharacterPosture.create(collider,
          Number.isFinite(verticalMotion.crouchHeightRatio) ? verticalMotion.crouchHeightRatio! : 0.6) ?? undefined : undefined,
      })
    }
  }

  /** Input lasts one physics step; an absent command releases both controls. */
  setCharacterMotion(id: string, input: CharacterMotionInput): void {
    const character = this.characters.get(id)
    if (character?.verticalMotion) character.motion = { jump: input.jump === true, crouch: input.crouch === true }
  }

  getCharacterMotionState(id: string): CharacterMotionState | null {
    const character = this.characters.get(id)
    if (!character?.verticalMotion) return null
    const grab = character.ledgeGrab
    return {
      grounded: character.grounded,
      airborne: !character.grounded,
      crouch: character.posture?.crouch ?? 0,
      verticalVelocity: character.velocity.y,
      ...(grab ? { mantle: { phase: grab.phase,
        progress: Math.min(1, grab.elapsed / (grab.phase === 'catch' ? LEDGE_CATCH_SECONDS : grab.phase === 'hang' ? LEDGE_HANG_SECONDS : grab.climb.duration)),
        height: grab.climb.height, handTarget: grab.climb.handTarget } }
        : character.mantle ? { mantle: { progress: Math.min(1, character.mantle.elapsed / character.mantle.duration),
        height: character.mantle.height, handTarget: character.mantle.handTarget } } : {}),
    }
  }

  /** Recreate wheel geometry when the body or its dimensions change. */
  configureVehicle(entityId: string, entity: Entity): void {
    const previous = this.vehicles.get(entityId)
    if (previous) {
      this.world.removeVehicleController(previous.controller)
      this.vehicles.delete(entityId)
    }
    const body = this.bodyMap.get(entityId)
    if (entity.colliderEnabled === false || !entity.vehicleSuspension || !body?.isDynamic()) return
    const shape = entity.shape
    const scale = entity.scale ?? [1, 1, 1]
    const width = Math.max(0.01, (shape?.type === 'box' ? shape.width : 2) * Math.abs(scale[0]))
    const height = Math.max(0.01, (shape?.type === 'box' ? shape.height : 1) * Math.abs(scale[1]))
    const length = Math.max(0.01, (shape?.type === 'box' ? shape.depth : 4) * Math.abs(scale[2]))
    const settings = entity.vehicleSuspensionSettings
    const radius = Math.min(width * 0.18, length * 0.15) * suspensionValue(settings, 'scale')
    const controller = this.world.createVehicleController(body)
    controller.indexUpAxis = 1
    controller.setIndexForwardAxis = 2
    const gravity = Math.max(1, Math.hypot(this.world.gravity.x, this.world.gravity.y, this.world.gravity.z))
    for (const z of [-length * 0.32, length * 0.32]) {
      for (const x of [-width * 0.4, width * 0.4]) {
        const i = controller.numWheels()
        controller.addWheel(
          { x, y: -height / 2 + radius * 0.5, z },
          { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, radius * 0.85, radius,
        )
        controller.setWheelSuspensionStiffness(i, gravity / (0.72 * radius) * suspensionValue(settings, 'stiffness'))
        controller.setWheelSuspensionCompression(i, suspensionValue(settings, 'compression'))
        controller.setWheelSuspensionRelaxation(i, suspensionValue(settings, 'rebound'))
        controller.setWheelMaxSuspensionTravel(i, radius * suspensionValue(settings, 'travel'))
        controller.setWheelMaxSuspensionForce(i, Math.max(1, body.mass()) * gravity * 2)
        controller.setWheelFrictionSlip(i, suspensionValue(settings, 'grip'))
      }
    }
    this.vehicles.set(entityId, { controller, entity, control: previous?.control,
      tireFriction: previous?.tireFriction ?? entity.friction ?? 0.5 })
    body.wakeUp()
  }

  setVehicleControl(entityId: string, control: { throttle: number; steering: number; power: number; brakeForce?: number }): void {
    const vehicle = this.vehicles.get(entityId)
    if (!vehicle) return
    if (this.isGrabbed(entityId)) {
      vehicle.control = undefined
      return
    }
    vehicle.control = control
    if (control.throttle !== 0 || control.steering !== 0) this.bodyMap.get(entityId)?.wakeUp()
  }

  getGrabbedEntityId(ownerId: string): string | undefined {
    return this.grabs.get(ownerId)?.targetId
  }

  isGrabbed(entityId: string): boolean {
    if (this.grabs.size === 0) return false
    for (const grab of this.grabs.values()) if (grab.targetId === entityId) return true
    return false
  }

  /** Closest dynamic body whose origin is within `reach` of `point`, skipping the owner and bodies already held. */
  nearestFreeDynamicBodyId(ownerId: string, point: THREE.Vector3, reach: number): string | undefined {
    if (!(reach > 0)) return undefined
    let nearestId: string | undefined
    let nearestDistance = reach
    for (const [entityId, body] of this.bodyMap) {
      if (entityId === ownerId || !body.isDynamic() || this.isGrabbed(entityId)) continue
      const translation = body.translation()
      const distance = Math.hypot(translation.x - point.x, translation.y - point.y, translation.z - point.z)
      if (distance > nearestDistance) continue
      nearestDistance = distance
      nearestId = entityId
    }
    return nearestId
  }

  /** Attach a dynamic body to a moving socket in the owner's local coordinates. */
  updateGrab(ownerId: string, request?: { targetId: string; localPoint: THREE.Vector3; reach: number; preserveContact?: boolean }): void {
    const existing = this.grabs.get(ownerId)
    if (existing && (!request || request.targetId !== existing.targetId)) {
      this.world.removeImpulseJoint(existing.joint, true)
      this.grabs.delete(ownerId)
    }
    if (!request) return
    const owner = this.bodyMap.get(ownerId)
    const target = this.bodyMap.get(request.targetId)
    if (!owner || !target || owner === target || !target.isDynamic()) return
    if (![request.localPoint.x, request.localPoint.y, request.localPoint.z, request.reach].every(Number.isFinite) || request.reach < 0) return
    const anchor = { x: request.localPoint.x, y: request.localPoint.y, z: request.localPoint.z }
    const active = this.grabs.get(ownerId)
    if (active) {
      active.joint.setAnchor1(anchor)
      target.wakeUp()
      return
    }
    for (const grab of this.grabs.values()) if (grab.targetId === request.targetId) return
    const oq = owner.rotation()
    const ownerQ = new THREE.Quaternion(oq.x, oq.y, oq.z, oq.w)
    const point = request.localPoint.clone().applyQuaternion(ownerQ)
    const op = owner.translation()
    point.add(new THREE.Vector3(op.x, op.y, op.z))
    const tp = target.translation()
    const targetPosition = new THREE.Vector3(tp.x, tp.y, tp.z)
    if (point.distanceTo(targetPosition) > request.reach) return
    const tq = target.rotation()
    const targetQ = new THREE.Quaternion(tq.x, tq.y, tq.z, tq.w)
    const frame = ownerQ.invert().multiply(targetQ)
    const contact = request.preserveContact
      ? point.sub(targetPosition).applyQuaternion(targetQ.invert())
      : new THREE.Vector3()
    const joint = this.world.createImpulseJoint(
      RAPIER.JointData.fixed(anchor, frame, contact, { x: 0, y: 0, z: 0, w: 1 }),
      owner, target, true
    )
    joint.setContactsEnabled(false)
    this.grabs.set(ownerId, { targetId: request.targetId, joint })
    this.clearVehicleControl(request.targetId)
    target.resetForces(true)
    target.resetTorques(true)
    target.wakeUp()
  }

  /** Release only the body's current owner and launch it with an authored world-space velocity. */
  throwGrab(ownerId: string, targetId: string, velocity: Vec3): void {
    if (this.getGrabbedEntityId(ownerId) !== targetId || !velocity.every(Number.isFinite)) return
    const target = this.bodyMap.get(targetId)
    this.updateGrab(ownerId)
    if (!target) return
    this.clearVehicleControl(targetId)
    target.resetForces(true)
    target.resetTorques(true)
    target.setLinvel({ x: velocity[0], y: velocity[1], z: velocity[2] }, true)
  }

  clearVehicleControl(entityId: string): void {
    const vehicle = this.vehicles.get(entityId)
    if (vehicle) vehicle.control = undefined
  }

  isVehicleGrounded(entityId: string): boolean {
    const controller = this.vehicles.get(entityId)?.controller
    const body = this.bodyMap.get(entityId)
    if (!controller || !body) return false
    const rotation = body.rotation()
    if (1 - 2 * (rotation.x * rotation.x + rotation.z * rotation.z) < 0.65) return false
    for (let i = 0; i < 4; i++) if (controller.wheelIsInContact(i)) return true
    return false
  }

  /** Remove rigid body, collider, and cached state for an entity. */
  removeEntity(entityId: string): void {
    this.characterQueriesReady = false
    const character = this.characters.get(entityId)
    if (character) {
      const shared = this.characterControllers.get(character.key)
      if (shared && --shared.users === 0) {
        shared.controller.dispose()
        this.characterControllers.delete(character.key)
      }
      this.characters.delete(entityId)
    }
    for (const [ownerId, grab] of this.grabs) {
      if (ownerId === entityId || grab.targetId === entityId) this.updateGrab(ownerId)
    }
    const vehicle = this.vehicles.get(entityId)
    if (vehicle) {
      this.world.removeVehicleController(vehicle.controller)
      this.vehicles.delete(entityId)
    }
    const collider = this.colliderMap.get(entityId)
    if (collider) {
      for (const other of this.characters.values()) {
        if (other.mantle?.support === collider.handle) other.mantle = undefined
        if (other.ledgeGrab?.climb.support === collider.handle) other.ledgeGrab = undefined
        if (other.ledgeTarget?.support === collider.handle) other.ledgeTarget = undefined
      }
      this.colliderHandleToEntityId.delete(collider.handle)
      this.colliderMap.delete(entityId)
    }
    for (const modelCollider of this.modelColliderMap.get(entityId) ?? []) {
      this.colliderHandleToEntityId.delete(modelCollider.handle)
    }
    this.modelColliderMap.delete(entityId)
    const body = this.bodyMap.get(entityId)
    if (body) {
      this.world.removeRigidBody(body)
      this.bodyMap.delete(entityId)
    }
    this.dynamicBodyIds.delete(entityId)
    this.movingBodyIds.delete(entityId)
    this.cachedTransforms.delete(entityId)
    this.customSleepTimers.delete(entityId)
    this.culledForDistance.delete(entityId)
    this.touchingCache.delete(entityId)
    this.touchingCacheEntityIds.delete(entityId)
  }

  /**
   * After Rapier step, optional custom sleep: if `world.sleeping` is set, bodies whose linear/angular
   * speed stay below thresholds for `timeUntilSleep` seconds call `body.sleep()`.
   */
  private applyCustomSleeping(dt: number): void {
    const cfg = this.sleepingConfig
    if (!cfg || cfg.timeUntilSleep < 0) {
      return
    }

    const { linearThreshold, angularThreshold, timeUntilSleep } = cfg

    for (const entityId of this.dynamicBodyIds) {
      const body = this.bodyMap.get(entityId)
      if (!body) continue
      if (this.culledForDistance.has(entityId)) {
        continue
      }

      if (body.isSleeping()) {
        this.customSleepTimers.delete(entityId)
        continue
      }

      const ct = this.cachedTransforms.get(entityId)
      const lv = ct ? ct.linvel : body.linvel()
      const av = ct ? ct.angvel : body.angvel()
      const linMag = Math.hypot(lv.x, lv.y, lv.z)
      const angMag = Math.hypot(av.x, av.y, av.z)

      const linearOk = linearThreshold < 0 || linMag < linearThreshold
      const angularOk = angularThreshold < 0 || angMag < angularThreshold

      if (linearOk && angularOk) {
        const prev = this.customSleepTimers.get(entityId) ?? 0
        const next = prev + dt
        if (next >= timeUntilSleep) {
          body.sleep()
          this.customSleepTimers.delete(entityId)
        } else {
          this.customSleepTimers.set(entityId, next)
        }
      } else {
        this.customSleepTimers.set(entityId, 0)
      }
    }
  }

  step(dt: number): void {
    if (this.disposed || this.stepping) {
      return
    }
    if (!this.eventQueue) {
      return
    }
    
    this.stepping = true
    try {
      this.world.timestep = dt
      // Newly created colliders are not in Rapier's query index until its next
      // step. Keep pending targets for that step so the first move cannot tunnel.
      if (this.characterQueriesReady) this.moveCharacters(dt)
      for (const [id, vehicle] of this.vehicles) {
        const body = this.bodyMap.get(id)
        if (!body || this.culledForDistance.has(id) || this.isGrabbed(id)) continue
        const rotation = body.rotation()
        const upY = 1 - 2 * (rotation.x * rotation.x + rotation.z * rotation.z)
        const velocity = body.linvel()
        const angularVelocity = body.angvel()
        const slow = Math.hypot(velocity.x, velocity.y, velocity.z) < 1 &&
          Math.hypot(angularVelocity.x, angularVelocity.y, angularVelocity.z) < 1
        // A wedged chassis can rock and briefly lose contact every solver
        // frame. Accumulate evidence of sustained side contact instead of
        // requiring low angular and vertical velocities on every frame.
        const tiltedContact = upY < 0.65 && this.getContactSummary(id).length > 0
        vehicle.overturnedTime = updateVehicleRecoveryTime(
          vehicle.overturnedTime ?? 0, dt, upY,
          Math.hypot(velocity.x, velocity.z), tiltedContact,
        )
        const angularSpeed = Math.hypot(angularVelocity.x, angularVelocity.y, angularVelocity.z)
        const horizontalSpeed = Math.hypot(velocity.x, velocity.z)
        const suspectRocking = horizontalSpeed < 3 && (angularSpeed > 1.25 || Math.abs(velocity.y) > 1.8)
        const sideContact = suspectRocking && this.getContactSummary(id).some(c => Math.abs(c.normal[1]) < 0.65)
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
          const collider = this.colliderMap.get(id)
          const target = collider && findVehicleRecoveryTarget(
            this.world, body, collider, upright, Math.max(width, height) * 0.5 + 0.4,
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
            continue
          }
        }
        // Wheel rays follow the chassis. On a rolled chassis they can hit
        // walls or the ground sideways and keep injecting suspension forces.
        // Leave the chassis to the rigid-body solver until it is upright.
        if (upY < 0.65) continue
        if (body.isSleeping()) continue
        const { throttle = 0, steering = 0, power = 0, brakeForce = 0 } = vehicle.control ?? {}
        const tireGrip = suspensionValue(vehicle.entity.vehicleSuspensionSettings, 'grip')
        const rollingResistance = suspensionValue(vehicle.entity.vehicleSuspensionSettings, 'rollingResistance')
        const carFriction = Math.max(0, vehicle.tireFriction)
        const gravity = Math.hypot(this.world.gravity.x, this.world.gravity.y, this.world.gravity.z)
        const contacts = Array.from({ length: 4 }, (_, i) => vehicle.controller.wheelIsInContact(i))
        const contactCount = contacts.filter(Boolean).length
        vehicle.hungUpCooldown = Math.max(0, (vehicle.hungUpCooldown ?? 0) - dt)
        // A chassis balanced on an obstacle can lose all wheel contact. Under
        // sustained throttle, give it a small upward impulse to regain contact.
        // This is a physical impulse, so walls continue to block the vehicle.
        if (upY > 0.6 && contactCount === 0 && Math.abs(throttle) > 0.1 && slow &&
            this.getContactSummary(id).length > 0 && vehicle.hungUpCooldown === 0) {
          vehicle.hungUpTime = (vehicle.hungUpTime ?? 0) + dt
          if (vehicle.hungUpTime >= 1.5) {
            body.applyImpulse({ x: 0, y: body.mass() * 1.5, z: 0 }, true)
            vehicle.hungUpTime = 0
            vehicle.hungUpCooldown = 2
          }
        } else {
          vehicle.hungUpTime = 0
        }
        const frontContact = contacts[0] || contacts[1]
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
          const share = contacts[i] ? 1 / contactCount : 0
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
      this.world.step(this.eventQueue)
      this.characterQueriesReady = true

      // Cache transforms + velocities AFTER step to avoid WASM aliasing errors.
      // Reuse CachedTransform structs per entity to avoid per-frame allocation / GC.
      for (const entityId of this.movingBodyIds) {
        if (this.culledForDistance.has(entityId)) {
          continue
        }
        const body = this.bodyMap.get(entityId)
        if (!body) continue
        this.syncCachedTransformFromBody(entityId, body, false)
      }

      this.applyCustomSleeping(dt)

      if (this.touchingCacheEntityIds.size > 0) {
        this.rebuildTouchingCache()
      }

      this.lastCollisions.length = 0
      this.contactForceByPair.clear()
      this.eventQueue.drainContactForceEvents((event: RAPIER.TempContactForceEvent) => {
        const h1 = event.collider1()
        const h2 = event.collider2()
        const key = pairKey(h1, h2)
        const tf = event.totalForce()
        const mfd = event.maxForceDirection()
        this.contactForceByPair.set(key, {
          totalForce: [tf.x, tf.y, tf.z],
          totalForceMagnitude: event.totalForceMagnitude(),
          maxForceMagnitude: event.maxForceMagnitude(),
          maxForceDirection: [mfd.x, mfd.y, mfd.z],
        })
      })
      this.eventQueue.drainCollisionEvents((handle1: number, handle2: number, started: boolean) => {
        if (!started) return
        const entityIdA = this.colliderHandleToEntityId.get(handle1)
        const entityIdB = this.colliderHandleToEntityId.get(handle2)
        if (entityIdA && entityIdB) {
          const impact = this.contactForceByPair.get(pairKey(handle1, handle2))
          this.lastCollisions.push({ entityIdA, entityIdB, impact })
        }
      })
    } finally {
      this.stepping = false
    }
  }

  /**
   * Mark entity ids whose touching/support data should be cached after each step.
   * Called once when transformer set changes, not per frame.
   */
  setTouchingCacheEntityIds(ids: Iterable<string>): void {
    this.touchingCacheEntityIds.clear()
    for (const id of ids) {
      this.touchingCacheEntityIds.add(id)
    }
  }

  /**
   * Read cached touching/support state for an entity (from last step).
   * Falls back to live query if entity is not in the cache set.
   */
  getCachedTouching(entityId: string): { touching: boolean; touchingSide?: boolean; supportVelocity?: [number, number, number] } | undefined {
    return this.touchingCache.get(entityId)
  }

  /**
   * Diagnostics (Builder snapshot): every collider currently in contact with `entityId` — which entity, deepest
   * penetration (negative contactDist = overlap), contact normal. Not used in the simulation loop.
   */
  getContactSummary(entityId: string): { entityId: string; minDist: number; normal: [number, number, number]; points: number }[] {
    const collider = this.colliderMap.get(entityId)
    if (!collider) return []
    const out: { entityId: string; minDist: number; normal: [number, number, number]; points: number }[] = []
    this.world.contactPairsWith(collider, (other) => {
      const otherId = this.colliderHandleToEntityId.get(other.handle)
      if (!otherId || otherId === entityId) return
      this.world.contactPair(collider, other, (manifold, flipped) => {
        const n = manifold.numContacts()
        if (n === 0) return
        let minDist = Infinity
        for (let i = 0; i < n; i++) minDist = Math.min(minDist, manifold.contactDist(i))
        const nr = manifold.normal()
        const k = flipped ? -1 : 1
        out.push({ entityId: otherId, minDist, normal: [nr.x * k, nr.y * k, nr.z * k], points: n })
      })
    })
    return out
  }

  /**
   * Rebuild touching cache for all registered entity ids in one pass.
   * Replaces per-entity contactPairsWith+contactPair calls, dramatically reducing
   * WASM wrapper object churn (FinalizationRegistry overhead).
   */
  private rebuildTouchingCache(): void {
    for (const entityId of this.touchingCacheEntityIds) {
      const collider = this.colliderMap.get(entityId)
      if (!collider) {
        const entry = this.touchingCache.get(entityId)
        if (entry) {
          entry.touching = false
          entry.supportVelocity = undefined
        }
        continue
      }

      let touching = false
      let side = false
      let sx = 0, sy = 0, sz = 0, n = 0

      this.world.contactPairsWith(collider, (other) => {
        const otherEntityId = this.colliderHandleToEntityId.get(other.handle)
        if (!otherEntityId || otherEntityId === entityId) return
        this.world.contactPair(collider, other, (manifold, _flipped) => {
          if (manifold.numContacts() > 0 && Math.abs(manifold.normal().y) < 0.5) side = true
          const ns = manifold.numSolverContacts()
          if (ns > 0) {
            touching = true
            const otherBody = other.parent()
            if (otherBody) {
              for (let i = 0; i < ns; i++) {
                const p = manifold.solverContactPoint(i)
                const v = otherBody.velocityAtPoint(p)
                sx += v.x; sy += v.y; sz += v.z
                n++
              }
            }
          } else if (manifold.numContacts() > 0) {
            touching = true
            const otherBody = other.parent()
            if (otherBody) {
              const v = otherBody.linvel()
              sx += v.x; sy += v.y; sz += v.z
              n++
            }
          }
        })
      })

      let entry = this.touchingCache.get(entityId)
      if (!entry) {
        entry = { touching: false }
        this.touchingCache.set(entityId, entry)
      }
      entry.touching = touching
      entry.touchingSide = side
      if (n > 0) {
        if (!entry.supportVelocity) {
          entry.supportVelocity = [sx / n, sy / n, sz / n]
        } else {
          entry.supportVelocity[0] = sx / n
          entry.supportVelocity[1] = sy / n
          entry.supportVelocity[2] = sz / n
        }
      } else {
        entry.supportVelocity = undefined
      }
    }
  }

  getCollisions(): CollisionPair[] {
    return this.lastCollisions
  }

  getBody(entityId: string): RAPIER.RigidBody | undefined {
    return this.bodyMap.get(entityId)
  }

  /** Bodies whose poses can be cached after a physics step. */
  getMovingBodyIds(): ReadonlySet<string> {
    return this.movingBodyIds
  }

  getCachedTransform(entityId: string): CachedTransform | undefined {
    return this.cachedTransforms.get(entityId)
  }

  /**
   * Manually update the cached transform for an entity from its current rigid body state.
   * Call this after manual teleports (e.g. gizmo) so subsequent `getPosition` calls
   * in the same frame see the new pose.
   */
  syncBodyToCache(entityId: string): void {
    const body = this.bodyMap.get(entityId)
    if (body) {
      this.syncCachedTransformFromBody(entityId, body, true)
    }
  }

  /**
   * Returns true if the entity's collider has at least one contact with another collider.
   * Uses narrow-phase contact (manifold.numContacts() > 0), not broad-phase pairs.
   * Ignores pairs where the other collider belongs to the same entity. Uses contact state from the last physics step.
   */
  isEntityTouchingAny(entityId: string): boolean {
    const collider = this.colliderMap.get(entityId)
    if (!collider) return false
    let touching = false
    this.world.contactPairsWith(collider, (other) => {
      if (touching) return
      const otherEntityId = this.colliderHandleToEntityId.get(other.handle)
      if (otherEntityId === entityId) return
      this.world.contactPair(collider, other, (manifold, _flipped) => {
        if (manifold.numContacts() > 0) touching = true
      })
    })
    return touching
  }

  /**
   * Entity ids with at least one narrow-phase contact to this entity's collider.
   * Same rules as {@link isEntityTouchingAny}; each other entity appears once.
   */
  getTouchingEntityIds(entityId: string): string[] {
    const collider = this.colliderMap.get(entityId)
    if (!collider) return []
    const seen = new Set<string>()
    this.world.contactPairsWith(collider, (other) => {
      const otherEntityId = this.colliderHandleToEntityId.get(other.handle)
      if (!otherEntityId || otherEntityId === entityId) return
      this.world.contactPair(collider, other, (manifold, _flipped) => {
        if (manifold.numContacts() > 0) seen.add(otherEntityId)
      })
    })
    return [...seen]
  }

  /**
   * Average world-space linear velocity of contacting **other** bodies at solver contact points.
   * Used so transformers (e.g. car2) can use velocity relative to the surface. Undefined if no samples.
   */
  getAverageSupportVelocity(entityId: string): [number, number, number] | undefined {
    const collider = this.colliderMap.get(entityId)
    if (!collider) return undefined
    let sx = 0
    let sy = 0
    let sz = 0
    let n = 0
    this.world.contactPairsWith(collider, (other) => {
      const otherEntityId = this.colliderHandleToEntityId.get(other.handle)
      if (!otherEntityId || otherEntityId === entityId) return
      const otherBody = other.parent()
      if (!otherBody) return
      this.world.contactPair(collider, other, (manifold, _flipped) => {
        const ns = manifold.numSolverContacts()
        if (ns > 0) {
          for (let i = 0; i < ns; i++) {
            const p = manifold.solverContactPoint(i)
            const v = otherBody.velocityAtPoint(p)
            sx += v.x
            sy += v.y
            sz += v.z
            n++
          }
        } else if (manifold.numContacts() > 0) {
          const v = otherBody.linvel()
          sx += v.x
          sy += v.y
          sz += v.z
          n++
        }
      })
    })
    if (n === 0) return undefined
    return [sx / n, sy / n, sz / n]
  }

  /**
   * Call once per frame before applying transformer forces so that
   * addForce/addTorque do not accumulate across steps.
   */
  resetAllForces(): void {
    for (const entityId of this.dynamicBodyIds) {
      if (this.culledForDistance.has(entityId)) continue
      const body = this.bodyMap.get(entityId)
      if (body && !body.isSleeping()) {
        body.resetForces(true)
        body.resetTorques(true)
      }
    }
  }

  /** Disable rigid body + colliders for distance culling (no simulation cost). Idempotent. */
  disableBodyForCulling(entityId: string): void {
    const body = this.bodyMap.get(entityId)
    if (!body || this.culledForDistance.has(entityId)) return
    body.setEnabled(false)
    this.culledForDistance.add(entityId)
  }

  /** Re-enable body after distance culling; wakes dynamic bodies. Idempotent. */
  enableBodyFromCulling(entityId: string): void {
    if (!this.culledForDistance.has(entityId)) return
    const body = this.bodyMap.get(entityId)
    if (body) {
      body.setEnabled(true)
      if (body.isDynamic()) {
        body.wakeUp()
      }
      this.customSleepTimers.delete(entityId)
      this.syncCachedTransformFromBody(entityId, body, true)
    }
    this.culledForDistance.delete(entityId)
  }

  /**
   * Wake a dynamic body and refresh {@link cachedTransforms} with a full sync so
   * the registry’s transformer pass does not skip the entity on stale `isSleeping`.
   * Used for the play-controlled avatar before `RenderItemRegistry.executeTransformers`.
   */
  wakeDynamicAndRefreshTransformCache(entityId: string): void {
    const body = this.bodyMap.get(entityId)
    if (!body) return
    if (body.isDynamic()) {
      body.wakeUp()
      this.customSleepTimers.delete(entityId)
    }
    if (body.isDynamic() || body.isKinematic()) {
      this.syncCachedTransformFromBody(entityId, body, true)
    }
  }

  /**
   * Copy rigid-body pose/velocities into {@link cachedTransforms}.
   * @param entityId - entity id for the cache entry
   * @param body - rigid body to read pose and velocities from
   * @param full - if true, always write pose/vel (e.g. after distance-cull re-enable so transformers
   *   do not read stale `isSleeping` from before `setEnabled(false)`). If false, matches post-step
   *   behaviour: skip pose/velocity when sleeping to avoid churn.
   */
  private syncCachedTransformFromBody(
    entityId: string,
    body: RAPIER.RigidBody,
    full: boolean,
  ): void {
    const isDynamic = body.isDynamic()
    const isKin = body.isKinematic()
    if (!isDynamic && !isKin) return

    const sleeping = body.isSleeping()
    const pos = body.translation()
    const rot = body.rotation()
    const lv = body.linvel()
    const av = body.angvel()
    let ct = this.cachedTransforms.get(entityId)
    if (!ct) {
      ct = {
        position: { x: pos.x, y: pos.y, z: pos.z },
        rotation: { x: rot.x, y: rot.y, z: rot.z, w: rot.w },
        linvel: { x: lv.x, y: lv.y, z: lv.z },
        angvel: { x: av.x, y: av.y, z: av.z },
        isKinematic: isKin,
        isSleeping: sleeping,
      }
      this.cachedTransforms.set(entityId, ct)
      return
    }

    ct.isSleeping = sleeping
    ct.isKinematic = isKin
    if (full || !sleeping) {
      const p = ct.position
      p.x = pos.x
      p.y = pos.y
      p.z = pos.z
      const r = ct.rotation
      r.x = rot.x
      r.y = rot.y
      r.z = rot.z
      r.w = rot.w
      const clv = ct.linvel
      clv.x = lv.x
      clv.y = lv.y
      clv.z = lv.z
      const cav = ct.angvel
      cav.x = av.x
      cav.y = av.y
      cav.z = av.z
    }
  }

  setPosition(entityId: string, x: number, y: number, z: number): void {
    const body = this.bodyMap.get(entityId)
    if (body) {
      body.setTranslation({ x, y, z }, true)
    }
  }

  /**
   * Pose for kinematic bodies, to run **before** {@link PhysicsWorld.step}.
   * Uses Rapier’s next-kinematic APIs so interacting dynamic bodies get correct
   * contact friction (see `RigidBody.setNextKinematicTranslation` in Rapier).
   * Do not use {@link setPosition} / {@link setRotation} for the same frame on kinematic movers.
   */
  setNextKinematicPose(entityId: string, x: number, y: number, z: number, rotation: Rotation): void {
    const body = this.bodyMap.get(entityId)
    if (!body || !body.isKinematic()) return
    const quat = eulerToRapierQuaternion(rotation)
    const character = this.characters.get(entityId)
    if (character) character.target = { x, y, z }
    else body.setNextKinematicTranslation({ x, y, z })
    if (character?.vehicleTurnRate !== undefined) character.targetYaw = rotation[1]
    else body.setNextKinematicRotation(quat)
  }

  /** Resolve movement before each fixed physics step, including gravity when no transformer runs. */
  private moveCharacters(dt: number): void {
    const gravity = this.world.gravity
    for (const [id, character] of this.characters) {
      const motion = character.motion
      character.motion = undefined
      if (this.culledForDistance.has(id) || this.isGrabbed(id)) {
        character.jumpHeld = false
        character.mantle = undefined
        character.ledgeGrab = undefined
        character.ledgeTarget = undefined
        character.ledgeSearchActive = false
        continue
      }
      const body = this.bodyMap.get(id)
      const collider = this.colliderMap.get(id)
      if (!body || !collider) continue
      const position = body.translation()
      const vertical = character.verticalMotion
      if (vertical) {
        const rate = Number.isFinite(vertical.crouchRate) && vertical.crouchRate! > 0 ? vertical.crouchRate! : 8
        character.posture?.update(motion?.crouch === true, dt, rate, this.world, body)
      }
      const velocity = character.velocity
      velocity.x += gravity.x * character.gravityScale * dt
      velocity.y += gravity.y * character.gravityScale * dt
      velocity.z += gravity.z * character.gravityScale * dt
      const target = character.target
      const delta = {
        x: (target ? target.x - position.x : 0) + velocity.x * dt,
        y: (target ? target.y - position.y : 0) + velocity.y * dt,
        z: (target ? target.z - position.z : 0) + velocity.z * dt,
      }
      if (character.vehicleTurnRate !== undefined) {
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
      }
      const filter = { filterGroups: collider.collisionGroups() }
      const jumpPressed = motion?.jump === true && !character.jumpHeld
      const rig = vertical?.ledgeGrab
      if (rig && jumpPressed && character.grounded && !character.ledgeGrab && !character.mantle &&
        !motion?.crouch && (character.posture?.crouch ?? 0) < 0.1) {
        const q = body.rotation()
        const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
        const forwardSpeed = Math.max(0, (delta.x * fx + delta.z * fz) / dt)
        const jumpSpeed = Number.isFinite(vertical?.jumpSpeed) && vertical!.jumpSpeed! > 0 ? vertical!.jumpSpeed! : 5.2
        const gravityY = -gravity.y * character.gravityScale
        const jumpHeight = gravityY > 0 ? jumpSpeed * jumpSpeed / (2 * gravityY) : 0
        const flightTime = gravityY > 0 ? 2 * jumpSpeed / gravityY : 0
        character.ledgeTarget = findCharacterLedgeTarget(this.world, body, collider, rig,
          character.stepHeight, jumpHeight, forwardSpeed * flightTime) ?? undefined
      }
      if (character.ledgeTarget && !character.ledgeGrab) {
        const target = character.ledgeTarget
        const toward = delta.x * target.forward.x + delta.z * target.forward.z
        if (motion?.crouch || toward < -0.005 || !this.world.colliders.contains(target.support)) {
          character.ledgeTarget = undefined
        } else {
          const intercept = ledgeReachOffset(body, collider, target, delta)
          if (intercept) {
            character.ledgeGrab = beginCharacterLedgeGrab(this.world, body, collider, target, intercept) ?? undefined
            // Clearance is checked once when the stored target enters reach.
            character.ledgeTarget = undefined
          }
        }
      }
      // Refresh only the nearby reach window in flight. This also discovers
      // opposite ledges that were outside the takeoff search or appeared later.
      if (rig && character.ledgeSearchActive && !character.grounded && !character.ledgeGrab &&
        !motion?.crouch && (character.posture?.crouch ?? 0) < 0.1) {
        const q = body.rotation()
        const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
        if (delta.x * fx + delta.z * fz >= -0.005) {
          for (const t of [0, 0.5, 1]) {
            const offset = { x: delta.x * t, y: delta.y * t, z: delta.z * t }
            const nearby = findCharacterLedgeTarget(this.world, body, collider, rig, character.stepHeight, 0, 0, offset, true)
            if (!nearby) continue
            character.ledgeGrab = beginCharacterLedgeGrab(this.world, body, collider, nearby, offset) ?? undefined
            if (character.ledgeGrab) { character.ledgeTarget = undefined; break }
          }
        }
      }
      if (character.ledgeGrab) {
        const grab = character.ledgeGrab
        const toward = delta.x * (grab.climb.end.x - grab.hang.x) + delta.z * (grab.climb.end.z - grab.hang.z)
        if (motion?.crouch || toward < -0.005 || !this.world.colliders.contains(grab.climb.support)) {
          character.ledgeGrab = undefined
          character.ledgeTarget = undefined
          character.ledgeSearchActive = false
          velocity.x = velocity.y = velocity.z = 0
          character.grounded = false
        } else {
          const duration = grab.phase === 'catch' ? LEDGE_CATCH_SECONDS : grab.phase === 'hang' ? LEDGE_HANG_SECONDS : grab.climb.duration
          grab.elapsed = Math.min(duration, grab.elapsed + dt)
          const t = grab.elapsed / duration
          const eased = t * t * (3 - 2 * t)
          const next = grab.phase === 'catch' ? {
            x: grab.start.x + (grab.hang.x - grab.start.x) * eased,
            y: grab.start.y + (grab.hang.y - grab.start.y) * eased,
            z: grab.start.z + (grab.hang.z - grab.start.z) * eased,
          } : grab.phase === 'hang' ? grab.hang : mantlePosition(grab.climb, t)
          if (mantleStepClear(this.world, body, collider, next)) {
            body.setNextKinematicRotation(body.rotation())
            body.setNextKinematicTranslation(next)
            velocity.x = velocity.y = velocity.z = 0
            character.grounded = false
            character.jumpHeld = motion?.jump === true
            character.target = undefined
            if (t >= 1) {
              if (grab.phase === 'catch') { grab.phase = 'hang'; grab.elapsed = 0 }
              else if (grab.phase === 'hang') { grab.phase = 'climb'; grab.elapsed = 0 }
              else { character.ledgeGrab = undefined; character.ledgeTarget = undefined; character.ledgeSearchActive = false; character.grounded = true }
            }
            continue
          }
          character.ledgeGrab = undefined
          character.ledgeTarget = undefined
          character.ledgeSearchActive = false
          velocity.x = velocity.y = velocity.z = 0
          character.grounded = false
        }
      }
      // Direct mantles remain available to controllers that explicitly request them.
      const mantleHeight = vertical?.mantleHeight
      if (!character.mantle && jumpPressed && character.grounded &&
        (character.posture?.crouch ?? 0) < 0.1 && mantleHeight !== undefined &&
        Number.isFinite(mantleHeight) && mantleHeight > 0) {
        character.mantle = findCharacterMantle(this.world, body, collider,
          Math.min(2.5, mantleHeight), character.stepHeight) ?? undefined
      }
      if (character.mantle) {
        const mantle = character.mantle
        const toward = delta.x * (mantle.end.x - mantle.start.x) + delta.z * (mantle.end.z - mantle.start.z)
        if (toward < -0.005 || motion?.crouch) {
          character.mantle = undefined
          velocity.x = velocity.y = velocity.z = 0
          character.grounded = false
        }
      }
      if (character.mantle) {
        const mantle = character.mantle
        mantle.elapsed = Math.min(mantle.duration, mantle.elapsed + dt)
        const next = mantlePosition(mantle, mantle.elapsed / mantle.duration)
        if (this.world.colliders.contains(mantle.support) && mantleStepClear(this.world, body, collider, next)) {
          // Keep the body aligned with the measured hand contacts until transfer ends.
          body.setNextKinematicRotation(body.rotation())
          body.setNextKinematicTranslation(next)
          velocity.x = velocity.y = velocity.z = 0
          character.grounded = false
          character.jumpHeld = motion?.jump === true
          character.target = undefined
          if (mantle.elapsed >= mantle.duration) {
            character.mantle = undefined
            character.grounded = true
          }
          continue
        }
        // A newly blocked path or removed support returns control to gravity.
        character.mantle = undefined
        velocity.x = velocity.y = velocity.z = 0
        character.grounded = false
      }
      let result = character.controller.computeMovement(collider, delta, filter)
      let climbed = false
      let nearLedge = false
      const climbHeight = vertical?.climbHeight
      const automaticClimb = vertical?.automaticClimb === true
      if (vertical && ((automaticClimb || rig) ? !jumpPressed : motion?.jump) && character.grounded && climbHeight !== undefined &&
        Number.isFinite(climbHeight) && climbHeight > 0 && Math.hypot(delta.x, delta.z) > 1e-5) {
        const distance = Math.hypot(delta.x, delta.z)
        const probeScale = Math.max(1, 0.5 / distance)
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
      if (automaticClimb || rig || !motion?.jump || !character.grounded || climbed) character.pendingJumpTime = undefined
      else if (!character.jumpHeld) character.pendingJumpTime = 0
      else if (character.pendingJumpTime !== undefined) character.pendingJumpTime += dt
      const jumpReady = (automaticClimb || rig) ? jumpPressed
        : character.pendingJumpTime !== undefined && (!nearLedge || character.pendingJumpTime >= 0.15)
      if (vertical && motion?.jump && jumpReady && character.grounded && !climbed &&
        (character.posture?.crouch ?? 0) < 0.1) {
        const jumpSpeed = Number.isFinite(vertical.jumpSpeed) && vertical.jumpSpeed! > 0 ? vertical.jumpSpeed! : 5.2
        velocity.y = jumpSpeed
        if (rig) character.ledgeSearchActive = true
        delta.y += jumpSpeed * dt
        result = character.controller.computeMovement(collider, delta, filter)
        character.pendingJumpTime = undefined
      }
      character.jumpHeld = motion?.jump === true
      if (vertical && velocity.y > 0 && result.movement.y < delta.y - 0.005) velocity.y = 0
      character.grounded = result.grounded && (!vertical || velocity.y <= 0)
      if (character.grounded) { character.ledgeTarget = undefined; character.ledgeSearchActive = false }
      if (result.grounded && velocity.y < 0) velocity.x = velocity.y = velocity.z = 0
      body.setNextKinematicTranslation({
        x: position.x + result.movement.x,
        y: position.y + result.movement.y,
        z: position.z + result.movement.z,
      })
      character.target = undefined
    }
  }

  isCharacterGrounded(entityId: string): boolean {
    return this.characters.get(entityId)?.grounded ?? false
  }

  setRotation(entityId: string, rotation: [number, number, number]): void {
    const body = this.bodyMap.get(entityId)
    if (body) {
      const quat = eulerToRapierQuaternion(rotation)
      body.setRotation(quat, true)
    }
  }

  /** Set linear velocity of a body (e.g. zero it after a script-driven position change). */
  setLinearVelocity(entityId: string, x: number, y: number, z: number): void {
    const body = this.bodyMap.get(entityId)
    if (body) body.setLinvel({ x, y, z }, true)
  }

  /**
   * Writes world-space linear velocity for a dynamic body into `out`.
   * @returns false if the body is missing or not dynamic.
   */
  getLinearVelocityInto(
    entityId: string,
    out: [number, number, number],
  ): boolean {
    const ct = this.cachedTransforms.get(entityId)
    if (ct) {
      out[0] = ct.linvel.x
      out[1] = ct.linvel.y
      out[2] = ct.linvel.z
      return true
    }
    const body = this.bodyMap.get(entityId)
    if (!body || !body.isDynamic()) return false
    const v = body.linvel()
    out[0] = v.x
    out[1] = v.y
    out[2] = v.z
    return true
  }

  /** World-space linear velocity for a dynamic body; null if missing or not dynamic. */
  getLinearVelocity(entityId: string): [number, number, number] | null {
    const ct = this.cachedTransforms.get(entityId)
    if (ct) {
      return [ct.linvel.x, ct.linvel.y, ct.linvel.z]
    }
    const body = this.bodyMap.get(entityId)
    if (!body || !body.isDynamic()) return null
    const v = body.linvel()
    return [v.x, v.y, v.z]
  }

  /** Set angular velocity of a body (e.g. zero it when applying direct rotation from transformer). */
  setAngularVelocity(entityId: string, x: number, y: number, z: number): void {
    const body = this.bodyMap.get(entityId)
    if (body) body.setAngvel({ x, y, z }, true)
  }

  setLinearDamping(entityId: string, value: number): void {
    const body = this.bodyMap.get(entityId)
    if (body) body.setLinearDamping(value)
  }

  setAngularDamping(entityId: string, value: number): void {
    const body = this.bodyMap.get(entityId)
    if (body) body.setAngularDamping(value)
  }

  setRestitution(entityId: string, value: number): void {
    const collider = this.colliderMap.get(entityId)
    if (collider) collider.setRestitution(value)
  }

  /** Temporarily make an actor non-blocking while it occupies a vehicle. */
  setColliderSensor(entityId: string, sensor: boolean): void {
    this.colliderMap.get(entityId)?.setSensor(sensor)
  }

  setFriction(entityId: string, value: number): void {
    const collider = this.colliderMap.get(entityId)
    const vehicle = this.vehicles.get(entityId)
    if (vehicle) vehicle.tireFriction = value
    if (collider) collider.setFriction(vehicle ? Math.min(value, 0.05) : value)
  }

  setMass(entityId: string, mass: number, shape?: import('@/types/world').Shape, scale?: [number, number, number]): void {
    const body = this.bodyMap.get(entityId)
    const collider = this.colliderMap.get(entityId)
    if (!body || !collider) return
    if (!body.isDynamic()) return
    if (this.vehicles.has(entityId)) {
      collider.setMass(mass)
      return
    }
    const volume = computeColliderVolume(shape, scale)
    if (volume > 0) {
      collider.setDensity(mass / volume)
    } else {
      collider.setMass(mass)
    }
  }

  /**
   * Rebuild the collider for an entity with a new shape (e.g. box→sphere or dimension change).
   * The rigid body is kept; only the collider is removed and recreated.
   * Physics properties (restitution, friction, mass) are re-applied from the entity.
   * Active collision events are preserved from the old collider.
   */
  updateShape(entityId: string, entity: Entity, mesh: THREE.Mesh): void {
    const body = this.bodyMap.get(entityId)
    if (!body) return
    this.characterQueriesReady = false
    const oldCollider = this.colliderMap.get(entityId)
    const hadActiveEvents = oldCollider ? (oldCollider.activeEvents() !== 0) : false
    if (oldCollider) {
      this.colliderHandleToEntityId.delete(oldCollider.handle)
      this.world.removeCollider(oldCollider, true)
      this.colliderMap.delete(entityId)
    }
    const colliderDesc = createVehicleAwareColliderDesc(entity, mesh, body.isDynamic())
    if (!colliderDesc) {
      this.configureVehicle(entityId, entity)
      return
    }
    colliderDesc.setCollisionGroups(resolveCollisionGroups(entity))
    colliderDesc.setSensor(entity.colliderSensor ?? false)
    if (entity.colliderSensor) colliderDesc.setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.ALL)
    colliderDesc.setRestitution(entity.restitution ?? 0)
    colliderDesc.setFriction(entity.vehicleSuspension ? Math.min(entity.friction ?? 0.5, 0.05) : entity.friction ?? 0.5)
    if (hadActiveEvents) {
      colliderDesc.setActiveEvents(
        RAPIER.ActiveEvents.COLLISION_EVENTS | RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS
      )
    }
    if (body.isDynamic() && entity.vehicleSuspension && entity.shape?.type === 'box') {
      colliderDesc.setMass(entity.mass ?? computeColliderVolume(entity.shape, entity.scale))
    } else if (body.isDynamic() && entity.mass !== undefined) {
      const volume = computeColliderVolume(entity.shape, entity.scale)
      if (volume > 0) {
        colliderDesc.setDensity(entity.mass / volume)
      } else {
        colliderDesc.setMass(entity.mass)
      }
    }
    const newCollider = this.world.createCollider(colliderDesc, body)
    this.colliderMap.set(entityId, newCollider)
    this.colliderHandleToEntityId.set(newCollider.handle, entityId)
    this.configureVehicle(entityId, entity)
  }

  setBodyType(entityId: string, type: 'static' | 'dynamic' | 'kinematic', linearDamping?: number, angularDamping?: number): void {
    const body = this.bodyMap.get(entityId)
    if (!body) return
    let rapierType: RAPIER.RigidBodyType
    switch (type) {
      case 'dynamic':
        rapierType = RAPIER.RigidBodyType.Dynamic
        break
      case 'kinematic':
        rapierType = RAPIER.RigidBodyType.KinematicPositionBased
        break
      case 'static':
      default:
        rapierType = RAPIER.RigidBodyType.Fixed
        break
    }
    body.setBodyType(rapierType, true)
    if (type === 'static') this.movingBodyIds.delete(entityId)
    else this.movingBodyIds.add(entityId)
    if (type === 'dynamic') {
      this.dynamicBodyIds.add(entityId)
      body.setLinearDamping(linearDamping ?? 0.3)
      body.setAngularDamping(angularDamping ?? 0.3)
    } else {
      this.dynamicBodyIds.delete(entityId)
      body.setLinvel({ x: 0, y: 0, z: 0 }, true)
      body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    }
  }

  applyImpulse(entityId: string, x: number, y: number, z: number): void {
    // a zero vector changes nothing but would wake a sleeping body every frame
    if (x === 0 && y === 0 && z === 0) return
    const body = this.bodyMap.get(entityId)
    if (body && body.isDynamic()) {
      if (body.isSleeping()) {
        body.wakeUp()
        this.customSleepTimers.delete(entityId)
      }
      body.applyImpulse({ x, y, z }, true)
    }
  }

  applyForce(entityId: string, x: number, y: number, z: number): void {
    // a zero vector changes nothing but would wake a sleeping body every frame
    if (x === 0 && y === 0 && z === 0) return
    const body = this.bodyMap.get(entityId)
    if (body && body.isDynamic()) {
      if (body.isSleeping()) {
        body.wakeUp()
        this.customSleepTimers.delete(entityId)
      }
      body.addForce({ x, y, z }, true)
    }
  }

  /**
   * Apply force from transformer output.
   * Convenience method that accepts Vec3.
   */
  applyForceFromTransformer(entityId: string, force: [number, number, number]): void {
    this.applyForce(entityId, force[0], force[1], force[2])
  }

  /**
   * Apply impulse from transformer output.
   * Convenience method that accepts Vec3.
   */
  applyImpulseFromTransformer(entityId: string, impulse: [number, number, number]): void {
    this.applyImpulse(entityId, impulse[0], impulse[1], impulse[2])
  }

  /**
   * Apply torque (rotational force).
   */
  applyTorque(entityId: string, x: number, y: number, z: number): void {
    // a zero vector changes nothing but would wake a sleeping body every frame
    if (x === 0 && y === 0 && z === 0) return
    const body = this.bodyMap.get(entityId)
    if (body && body.isDynamic()) {
      if (body.isSleeping()) {
        body.wakeUp()
        this.customSleepTimers.delete(entityId)
      }
      body.addTorque({ x, y, z }, true)
    }
  }

  /**
   * Apply torque from transformer output.
   * Convenience method that accepts Vec3.
   */
  applyTorqueFromTransformer(entityId: string, torque: [number, number, number]): void {
    this.applyTorque(entityId, torque[0], torque[1], torque[2])
  }

  /**
   * Cast a ray from `(originX, originY, originZ)` in direction `(dirX, dirY, dirZ)`.
   * Direction is normalized internally; returns no-hit for zero-length direction.
   * Optionally excludes a collider by entity id (e.g. the emitting entity).
   */
  raycast(
    originX: number,
    originY: number,
    originZ: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    maxDistance = 100,
    excludeEntityId?: string,
    excludeOtherEntityId?: string,
  ): RaycastResult {
    const NO_HIT: RaycastResult = { hit: false, distance: 0, entityId: '' }
    const len = Math.hypot(dirX, dirY, dirZ)
    if (len === 0) return NO_HIT

    const nx = dirX / len
    const ny = dirY / len
    const nz = dirZ / len

    // one reusable Ray (castRay only reads it): saves three object allocations per cast
    let ray = this.scratchRay
    if (!ray) ray = this.scratchRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })
    ray.origin.x = originX
    ray.origin.y = originY
    ray.origin.z = originZ
    ray.dir.x = nx
    ray.dir.y = ny
    ray.dir.z = nz
    const excludeCollider = excludeEntityId ? this.colliderMap.get(excludeEntityId) : undefined
    // Exclude the whole body, not just its primary collider: extra model-node colliders would
    // otherwise self-block rays from an entity that carries them.
    const excludeBody = excludeEntityId ? this.bodyMap.get(excludeEntityId) : undefined
    const hit = this.world.castRay(ray, maxDistance, true, undefined, undefined, excludeCollider, excludeBody,
      excludeOtherEntityId ? collider => this.colliderHandleToEntityId.get(collider.handle) !== excludeOtherEntityId : undefined)
    if (!hit) return NO_HIT

    const entityId = this.colliderHandleToEntityId.get(hit.collider.handle) ?? ''
    return { hit: true, distance: hit.timeOfImpact, entityId }
  }

  /** Surface sample for opt-in character foot placement. Ignore triggers and the actor. */
  sampleGround(point: THREE.Vector3, excludeEntityId: string): {
    point: THREE.Vector3
    normal: THREE.Vector3
    support?: () => { position: THREE.Vector3; rotation: THREE.Quaternion } | null
  } | null {
    const origin = { x: point.x, y: point.y + 0.5, z: point.z }
    const ray = new RAPIER.Ray(origin, { x: 0, y: -1, z: 0 })
    const hit = this.world.castRayAndGetNormal(ray, 1.25, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      undefined, this.colliderMap.get(excludeEntityId), this.bodyMap.get(excludeEntityId))
    if (!hit || hit.normal.y < 0.4) return null
    const id = this.colliderHandleToEntityId.get(hit.collider.handle)
    const body = id ? this.bodyMap.get(id) : undefined
    const support = body && (body.isDynamic() || body.isKinematic()) ? () => {
      if (!id || this.bodyMap.get(id) !== body) return null
      const p = body.translation(), q = body.rotation()
      return {
        position: new THREE.Vector3(p.x, p.y, p.z),
        rotation: new THREE.Quaternion(q.x, q.y, q.z, q.w),
      }
    } : undefined
    return {
      point: new THREE.Vector3(point.x, origin.y - hit.timeOfImpact, point.z),
      normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      support,
    }
  }

  dispose(): void {
    if (this.disposed) {
      console.warn('[PhysicsWorld] Already disposed, skipping')
      return
    }
    
    if (this.stepping) {
      console.warn('[PhysicsWorld] Disposing while step in progress - waiting for step to complete')
      // In a real implementation, you might want to wait for stepping to complete
      // For now, we'll just log and proceed
    }
    
    this.disposed = true
    for (const shared of this.characterControllers.values()) shared.controller.dispose()
    this.characterControllers.clear()
    this.characters.clear()
    this.grabs.clear()
    for (const vehicle of this.vehicles.values()) this.world.removeVehicleController(vehicle.controller)
    this.vehicles.clear()
    
    // Clear maps first to prevent further access
    this.bodyMap.clear()
    this.dynamicBodyIds.clear()
    this.movingBodyIds.clear()
    this.colliderMap.clear()
    this.colliderHandleToEntityId.clear()
    this.lastCollisions = []
    this.cachedTransforms.clear()
    this.contactForceByPair.clear()
    this.customSleepTimers.clear()
    this.culledForDistance.clear()
    
    // Free RAPIER resources
    try {
      if (this.eventQueue) {
        this.eventQueue.free()
        this.eventQueue = null
      }
    } catch (error) {
      console.error('[PhysicsWorld] Error freeing event queue:', error)
    }
    
    try {
      this.world.free()
    } catch (error) {
      console.error('[PhysicsWorld] Error freeing world:', error)
    }
  }
}

let rapierInitialized = false
let rapierInitPromise: Promise<void> | null = null

/** true once `initRapier()` has completed: from then on `new RAPIER.World()` and `PhysicsWorld` construction work
 * synchronously (the sync sim factories, e.g. WorldSimulator.createSync, require this). */
export const rapierReady = (): boolean => rapierInitialized

export async function initRapier(): Promise<void> {
  if (rapierInitialized) return
  if (rapierInitPromise) {
    await rapierInitPromise
    return
  }
  const originalWarn = console.warn
  console.warn = (...args: unknown[]) => {
    const first = args[0]
    if (typeof first === 'string' && first.includes('deprecated parameters for the initialization function')) {
      return
    }
    originalWarn(...args)
  }
  rapierInitPromise = RAPIER.init()
    .then(() => {
      rapierInitialized = true
    })
    .finally(() => {
      console.warn = originalWarn
    })
  await rapierInitPromise
}

export async function createPhysicsWorld(
  world: RennWorld,
  entities: LoadedEntity[]
): Promise<PhysicsWorld> {
  await initRapier()
  await ensureMeshoptSimplifierReady()

  const gravity = world.world.gravity ?? DEFAULT_GRAVITY
  const physicsWorld = new PhysicsWorld(gravity, world.world.sleeping)

  for (const { entity, mesh } of entities) {
    physicsWorld.addEntity(entity, mesh, world.scripts)
  }

  return physicsWorld
}
