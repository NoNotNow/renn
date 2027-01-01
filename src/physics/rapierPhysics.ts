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
import { stepRaycastVehicle, type RaycastVehicleState } from './raycastVehicleStep'
import { CharacterController } from './characterController'
import type { CharacterControllerSettings } from './characterController'
import { ladderContactGeometry } from './characterLadder'
import { resetTraversal } from './characterTraversal'
import { stepCharacterMovement, type CharacterControllerMotionSnapshot, type CharacterMotionInput, type CharacterState } from './characterMovement'
import { CharacterPosture } from './characterPosture'
import { characterAngularVelocity } from './characterAngularMotion'
import { CharacterMantle, type CharacterMantleMotion } from './characterMantle'
import { resolveCollisionGroups } from './collisionGroups'
import { isSocketGrabSnapshot, type SocketGrabQuaternion, type SocketGrabSnapshot } from './socketGrabSnapshot'
import { createRapierContactSample, sampleRapierContacts } from './rapierContactSampling'

export { isSocketGrabSnapshot, type SocketGrabQuaternion, type SocketGrabSnapshot } from './socketGrabSnapshot'

export type CollisionPair = { entityIdA: string; entityIdB: string; impact?: CollisionImpact }

function resetExplorerMovement(character: CharacterState) {
  character.explorerStepSupport = undefined
  character.explorerFlight = undefined
  character.runOff = undefined
  character.runningApproach = undefined
  character.edgeStop = undefined
  character.standingJump = undefined
  character.landingRecovery = undefined
}

export type { CharacterMotionInput } from './characterMovement'
export type CharacterMotionState = {
  grounded: boolean
  airborne: boolean
  crouch: number
  verticalVelocity: number
  sitting?: boolean
  seatPose?: { x: number; y: number; z: number; yaw: number; surface: { x: number; y: number; z: number } }
  ladderPhase?: number
  traversal?: boolean
  ladder?: ReturnType<typeof ladderContactGeometry>
  fallHeight?: number
  standingJump?: { phase: 'prepare' | 'flight'; progress: number }
  mantle?: CharacterMantleMotion
}

export interface RaycastResult {
  hit: boolean
  /** Distance along the ray to the hit point. 0 when no hit. */
  distance: number
  /** Id of the hit entity. Empty string when no hit. */
  entityId: string
}

export type PunchSweepHit = { entityId: string; point: Vec3 }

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

function createEntityColliderDescs(entity: Entity, mesh: THREE.Mesh, dynamic: boolean): RAPIER.ColliderDesc[] {
  const compound = entity.compoundBoxes
  if (compound?.length && ((entity.bodyType ?? 'static') !== 'static' ||
    (entity.scale ?? [1, 1, 1]).some(s => s !== 1))) {
    throw new Error('Compound boxes require a static body with unit scale')
  }
  if (entity.colliderEnabled === false) return []
  if (compound?.length) return compound.map(box => {
    const desc = RAPIER.ColliderDesc.cuboid(box.width / 2, box.height / 2, box.depth / 2)
    desc.setTranslation(...box.position)
    if (box.rotation) desc.setRotation(eulerToRapierQuaternion(box.rotation))
    return desc
  })
  const desc = createVehicleAwareColliderDesc(entity, mesh, dynamic)
  return desc ? [desc] : []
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

type GrabMotion = {
  originalBodyType: 2 | 3
  position: { x: number; y: number; z: number }
  rotation: { x: number; y: number; z: number; w: number }
  velocity: { x: number; y: number; z: number }
  angularVelocity: { x: number; y: number; z: number }
}

function vectorTuple(vector: { x: number; y: number; z: number }): Vec3 {
  return [vector.x, vector.y, vector.z]
}

function quaternionTuple(rotation: { x: number; y: number; z: number; w: number }): SocketGrabQuaternion {
  return [rotation.x, rotation.y, rotation.z, rotation.w]
}

function tupleVector([x, y, z]: Vec3): { x: number; y: number; z: number } {
  return { x, y, z }
}

function tupleQuaternion([x, y, z, w]: SocketGrabQuaternion): { x: number; y: number; z: number; w: number } {
  const length = Math.hypot(x, y, z, w)
  return { x: x / length, y: y / length, z: z / length, w: w / length }
}

export class PhysicsWorld {
  private readonly world: RAPIER.World
  private readonly bodyMap: Map<string, RAPIER.RigidBody> = new Map()
  /** Dynamic bodies are the only bodies that can retain user forces. */
  private readonly dynamicBodyIds = new Set<string>()
  private readonly movingBodyIds = new Set<string>()
  private readonly grabs = new Map<string, {
    targetId: string
    joint: RAPIER.ImpulseJoint
    motion?: GrabMotion
  }>()
  private readonly colliderMap: Map<string, RAPIER.Collider> = new Map()
  /** All colliders of a compound body, including the representative in colliderMap. */
  private readonly compoundColliderMap = new Map<string, RAPIER.Collider[]>()
  /** Extra colliders that follow model nodes (see {@link Entity.modelColliders}). */
  private readonly modelColliderMap: Map<string, RAPIER.Collider[]> = new Map()
  private readonly ladders: { id: string; x: number; y: number; z: number; width: number; height: number;
    geometry?: Entity['ladderGeometry'] }[] = []
  private readonly characters = new Map<string, CharacterState>()
  private readonly characterControllers = new Map<string, { controller: CharacterController; users: number }>()
  /** Rapier updates its query broad phase during step, after collider edits. */
  private characterQueriesReady = false
  /** Collider poses edited since Rapier last rebuilt its query index. */
  private readonly punchQueryDirty = new Set<string>()
  private readonly vehicles = new Map<string, RaycastVehicleState>()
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
  private readonly touchingCache: Map<string, { touching: boolean; touchingSide?: boolean; supported?: boolean; supportVelocity?: [number, number, number]; groundVelocity?: [number, number, number] }> = new Map()
  private readonly contactSample = createRapierContactSample()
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
    this.punchQueryDirty.add(entity.id)
    const bodyType = entity.bodyType ?? 'static'
    const position = entity.position ?? [0, 0, 0]
    const rotation = entity.rotation ?? DEFAULT_ROTATION
    const compound = entity.compoundBoxes
    const colliderDescs = createEntityColliderDescs(entity, mesh, bodyType === 'dynamic')

    if (entity.ladder && entity.colliderSensor && entity.colliderEnabled !== false &&
      bodyType === 'static' && entity.shape?.type === 'box' && rotation.every(angle => angle === 0)) {
      const [x, y, z] = position
      this.ladders.push({ id: entity.id, x, y, z, width: entity.shape.width * (entity.scale?.[0] ?? 1),
        height: entity.shape.height * (entity.scale?.[1] ?? 1),
        ...(entity.ladderGeometry ? { geometry: {
          ...entity.ladderGeometry,
          spacing: entity.ladderGeometry.spacing * (entity.scale?.[1] ?? 1),
          firstRungOffset: entity.ladderGeometry.firstRungOffset * (entity.scale?.[1] ?? 1),
        } } : {}) })
    }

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
    const compoundColliders: RAPIER.Collider[] = []
    for (const colliderDesc of colliderDescs) {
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
      if (!this.colliderMap.has(entity.id)) this.colliderMap.set(entity.id, collider)
      if (compound?.length) compoundColliders.push(collider)
      this.colliderHandleToEntityId.set(collider.handle, entity.id)
    }
    if (compoundColliders.length) this.compoundColliderMap.set(entity.id, compoundColliders)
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
    this.punchQueryDirty.add(entityId)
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
        velocity: { x: 0, y: 0, z: 0 }, angularVelocity: { x: 0, y: 0, z: 0 }, grounded: false,
        verticalMotion,
        maxStepHeight: entity.characterController?.maxStepHeight ?? 0.3,
        ladders: verticalMotion?.traversal ? this.ladders : undefined,
        mantle: verticalMotion ? new CharacterMantle(verticalMotion, entity.characterController?.maxStepHeight ?? 0.3) : undefined,
        posture: verticalMotion ? CharacterPosture.create(collider,
          Number.isFinite(verticalMotion.crouchHeightRatio) ? verticalMotion.crouchHeightRatio! : 0.6) ?? undefined : undefined,
      })
    }
  }

  /** Input lasts one physics step; an absent command releases both controls. */
  setCharacterMotion(id: string, input: CharacterMotionInput): void {
    const character = this.characters.get(id)
    if (character?.verticalMotion) character.motion = {
      jump: input.jump === true, crouch: input.crouch === true, sit: input.sit === true,
      ladderUp: input.ladderUp === true, ladderDown: input.ladderDown === true,
      explorerAssist: input.explorerAssist === true,
      explorerDrive: input.explorerDrive,
      standingJumpForward: input.standingJumpForward === true,
    }
  }

  getCharacterMotionState(id: string): CharacterMotionState | null {
    const character = this.characters.get(id)
    if (!character?.verticalMotion) return null
    const mantle = character.mantle?.motionState
    return {
      grounded: character.grounded,
      airborne: !character.grounded,
      crouch: character.posture?.crouch ?? 0,
      verticalVelocity: character.velocity.y,
      ...(character.standingJump ? { standingJump: {
        phase: character.standingJump.phase,
        progress: Math.min(1, character.standingJump.elapsed / character.standingJump.duration),
      } } : {}),
      ...(character.verticalMotion.traversal ? {
        traversal: true, sitting: character.sitting, seatPose: character.seatPose, ladderPhase: character.ladderPhase, ladder: ladderContactGeometry(character),
        fallHeight: character.fallHeight,
      } : {}),
      ...(mantle ? { mantle } : {}),
    }
  }

  /** Position-based kinematic bodies do not retain the controller's ballistic velocity. */
  captureCharacterControllerMotion(id: string): CharacterControllerMotionSnapshot | undefined {
    const character = this.characters.get(id)
    if (!character) return undefined
    const { velocity, angularVelocity, grounded, jumpHeld, pendingJumpTime } = character
    return {
      velocity: [velocity.x, velocity.y, velocity.z], grounded, jumpHeld: jumpHeld === true,
      angularVelocity: [angularVelocity.x, angularVelocity.y, angularVelocity.z],
      ...(pendingJumpTime === undefined ? {} : { pendingJumpTime }),
    }
  }

  restoreCharacterControllerMotion(id: string, saved: CharacterControllerMotionSnapshot): boolean {
    const character = this.characters.get(id)
    if (!character || !saved.velocity.every(Number.isFinite)) return false
    const [x, y, z] = saved.velocity
    character.velocity = { x, y, z }
    const [ax, ay, az] = saved.angularVelocity ?? [0, 0, 0]
    character.angularVelocity = { x: ax, y: ay, z: az }
    character.grounded = saved.grounded
    character.jumpHeld = saved.jumpHeld
    character.pendingJumpTime = saved.pendingJumpTime
    resetExplorerMovement(character)
    character.target = undefined
    character.targetRotation = undefined
    character.targetYaw = undefined
    return true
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

  /** Capture the actual local joint frames, including contact offsets and release motion. */
  captureGameTesterGrabs(): SocketGrabSnapshot[] {
    const snapshots: SocketGrabSnapshot[] = []
    for (const [ownerId, { targetId, joint, motion }] of this.grabs) {
      if (!joint.isValid()) continue
      snapshots.push({
        ownerId,
        targetId,
        anchor1: vectorTuple(joint.anchor1()),
        anchor2: vectorTuple(joint.anchor2()),
        frame1: quaternionTuple(joint.frameX1()),
        frame2: quaternionTuple(joint.frameX2()),
        contactsEnabled: joint.contactsEnabled(),
        ...(motion ? { motion: {
          originalBodyType: motion.originalBodyType,
          position: vectorTuple(motion.position),
          rotation: quaternionTuple(motion.rotation),
          velocity: vectorTuple(motion.velocity),
          angularVelocity: vectorTuple(motion.angularVelocity),
        } } : {}),
      })
    }
    return snapshots
  }

  /** Replace the current grabs using saved local frames, without testing current reach. */
  restoreGameTesterGrabs(grabs: SocketGrabSnapshot[]): string[] {
    for (const ownerId of Array.from(this.grabs.keys())) this.releaseGrab(ownerId)
    const warnings: string[] = []
    if (!Array.isArray(grabs)) return ['Invalid socket grab snapshots']
    for (const grab of grabs) {
      if (!isSocketGrabSnapshot(grab)) {
        warnings.push('Invalid socket grab snapshot')
        continue
      }
      const owner = this.bodyMap.get(grab.ownerId)
      const target = this.bodyMap.get(grab.targetId)
      if (!owner || !target || this.grabs.has(grab.ownerId) || this.isGrabbed(grab.targetId)
        || (!target.isDynamic() && !(grab.motion && target.isKinematic()))) {
        warnings.push(`Cannot restore socket grab ${grab.ownerId} → ${grab.targetId}`)
        continue
      }
      const joint = this.world.createImpulseJoint(RAPIER.JointData.fixed(
        tupleVector(grab.anchor1), tupleQuaternion(grab.frame1),
        tupleVector(grab.anchor2), tupleQuaternion(grab.frame2),
      ), owner, target, true)
      joint.setContactsEnabled(grab.contactsEnabled)
      if (grab.motion) this.prepareBorrowedGrab(grab.targetId)
      const motion: GrabMotion | undefined = grab.motion ? {
        originalBodyType: grab.motion.originalBodyType,
        position: tupleVector(grab.motion.position),
        rotation: tupleQuaternion(grab.motion.rotation),
        velocity: tupleVector(grab.motion.velocity),
        angularVelocity: tupleVector(grab.motion.angularVelocity),
      } : undefined
      this.grabs.set(grab.ownerId, { targetId: grab.targetId, joint, motion })
      this.clearVehicleControl(grab.targetId)
      target.resetForces(true)
      target.resetTorques(true)
      target.wakeUp()
    }
    return warnings
  }

  /** Suspend a kinematic character controller while its body is held by a joint. */
  private prepareBorrowedGrab(targetId: string): void {
    const target = this.bodyMap.get(targetId)
    if (target?.isKinematic()) this.setBodyType(targetId, 'dynamic')
    const character = this.characters.get(targetId)
    if (!character) return
    character.grounded = false
    character.target = character.targetRotation = character.targetYaw = undefined
    character.motion = undefined
    character.pendingJumpTime = undefined
    resetExplorerMovement(character)
    character.mantle?.reset()
    if (character.verticalMotion?.traversal) resetTraversal(character)
  }

  /** Attach a body to a moving socket. Kinematic targets require explicit opt-in. */
  updateGrab(ownerId: string, request?: { targetId: string; localPoint: THREE.Vector3; reach: number; preserveContact?: boolean; allowKinematic?: boolean }): void {
    const existing = this.grabs.get(ownerId)
    if (existing && (!request || request.targetId !== existing.targetId)) {
      this.releaseGrab(ownerId)
    }
    if (!request) return
    const owner = this.bodyMap.get(ownerId)
    const target = this.bodyMap.get(request.targetId)
    if (!owner || !target || owner === target ||
      (!target.isDynamic() && !(request.allowKinematic && target.isKinematic()))) return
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
    const restoreKinematic = target.isKinematic()
    const originalBodyType: 2 | 3 = target.bodyType() === RAPIER.RigidBodyType.KinematicVelocityBased ? 3 : 2
    if (restoreKinematic) this.prepareBorrowedGrab(request.targetId)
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
    const motion: GrabMotion | undefined = restoreKinematic ? {
      originalBodyType,
      position: { x: tp.x, y: tp.y, z: tp.z },
      rotation: { x: tq.x, y: tq.y, z: tq.z, w: tq.w },
      velocity: { x: 0, y: 0, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 },
    } : undefined
    this.grabs.set(ownerId, { targetId: request.targetId, joint, motion })
    this.clearVehicleControl(request.targetId)
    target.resetForces(true)
    target.resetTorques(true)
    target.wakeUp()
  }

  /** Release the joint and restore any borrowed character controller with its world-space momentum. */
  private releaseGrab(ownerId: string, velocity?: Vec3): void {
    const grab = this.grabs.get(ownerId)
    if (!grab) return
    this.world.removeImpulseJoint(grab.joint, true)
    this.grabs.delete(ownerId)
    const target = this.bodyMap.get(grab.targetId)
    if (!grab.motion || !target) return
    const position = target.translation()
    const rotation = target.rotation()
    // Joint position corrections can move a body without changing its reported
    // velocity. Use the measured socket motion when returning to the controller.
    const linear = grab.motion.velocity
    const angular = grab.motion.angularVelocity
    this.setBodyType(grab.targetId, 'kinematic')
    if (grab.motion.originalBodyType === RAPIER.RigidBodyType.KinematicVelocityBased) {
      target.setBodyType(RAPIER.RigidBodyType.KinematicVelocityBased, true)
      target.setLinvel(velocity ? tupleVector(velocity) : linear, true)
      target.setAngvel(angular, true)
    } else {
      target.setNextKinematicTranslation(position)
      target.setNextKinematicRotation(rotation)
    }
    const character = this.characters.get(grab.targetId)
    if (character) {
      character.velocity = velocity
        ? { x: velocity[0], y: velocity[1], z: velocity[2] }
        : { x: linear.x, y: linear.y, z: linear.z }
      character.angularVelocity = { x: angular.x, y: angular.y, z: angular.z }
      character.grounded = false
      character.target = character.targetRotation = character.targetYaw = undefined
      character.motion = undefined
      character.jumpHeld = false
      character.pendingJumpTime = undefined
      resetExplorerMovement(character)
      character.mantle?.reset()
      if (character.verticalMotion?.traversal) resetTraversal(character)
    }
    this.syncCachedTransformFromBody(grab.targetId, target, true)
  }

  /** Release only the body's current owner and launch it with an authored world-space velocity. */
  throwGrab(ownerId: string, targetId: string, velocity: Vec3): void {
    if (this.getGrabbedEntityId(ownerId) !== targetId || !velocity.every(Number.isFinite)) return
    const target = this.bodyMap.get(targetId)
    this.releaseGrab(ownerId, velocity)
    if (!target) return
    this.clearVehicleControl(targetId)
    target.resetForces(true)
    target.resetTorques(true)
    if (target.isDynamic()) target.setLinvel({ x: velocity[0], y: velocity[1], z: velocity[2] }, true)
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
    this.punchQueryDirty.delete(entityId)
    const ladder = this.ladders.findIndex(entry => entry.id === entityId)
    if (ladder >= 0) this.ladders.splice(ladder, 1)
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
      const colliders = this.compoundColliderMap.get(entityId) ?? [collider]
      for (const other of this.characters.values()) {
        for (const part of colliders) other.mantle?.removeSupport(part.handle)
      }
      for (const part of colliders) this.colliderHandleToEntityId.delete(part.handle)
      this.compoundColliderMap.delete(entityId)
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
        stepRaycastVehicle(this.world, body, vehicle, id, dt, this.colliderMap, this)
      }
      this.world.step(this.eventQueue)
      this.characterQueriesReady = true
      this.punchQueryDirty.clear()

      // A fixed joint may correct position without reporting a matching velocity.
      // Measure borrowed kinematic bodies here so release preserves their motion.
      if (dt > 0) for (const grab of this.grabs.values()) {
        const motion = grab.motion
        const body = motion && this.bodyMap.get(grab.targetId)
        if (!motion || !body) continue
        const position = body.translation()
        const rotation = body.rotation()
        motion.velocity = {
          x: (position.x - motion.position.x) / dt,
          y: (position.y - motion.position.y) / dt,
          z: (position.z - motion.position.z) / dt,
        }
        motion.angularVelocity = characterAngularVelocity(motion.rotation, rotation, dt)
        motion.position = { x: position.x, y: position.y, z: position.z }
        motion.rotation = { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w }
      }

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
  getCachedTouching(entityId: string): { touching: boolean; touchingSide?: boolean; supported?: boolean; supportVelocity?: [number, number, number]; groundVelocity?: [number, number, number] } | undefined {
    return this.touchingCache.get(entityId)
  }

  /** Distance from a world point to the solid collider, including rotated shapes. */
  getColliderPointDistance(entityId: string, point: [number, number, number]): number | null {
    if (!point.every(Number.isFinite)) return null
    const collider = this.colliderMap.get(entityId)
    if (!collider) return null
    let distance = Infinity
    for (const part of this.compoundColliderMap.get(entityId) ?? [collider]) {
      const projection = part.projectPoint({ x: point[0], y: point[1], z: point[2] }, true)
      if (!projection) continue
      distance = Math.min(distance, Math.hypot(
        point[0] - projection.point.x, point[1] - projection.point.y, point[2] - projection.point.z,
      ))
    }
    return distance
  }

  /**
   * Diagnostics (Builder snapshot): every collider currently in contact with `entityId` — which entity, deepest
   * penetration (negative contactDist = overlap), contact normal. Not used in the simulation loop.
   */
  getContactSummary(entityId: string): { entityId: string; minDist: number; normal: [number, number, number]; points: number }[] {
    const collider = this.colliderMap.get(entityId)
    if (!collider) return []
    const out: { entityId: string; minDist: number; normal: [number, number, number]; points: number }[] = []
    for (const part of this.compoundColliderMap.get(entityId) ?? [collider]) this.world.contactPairsWith(part, (other) => {
      const otherId = this.colliderHandleToEntityId.get(other.handle)
      if (!otherId || otherId === entityId) return
      this.world.contactPair(part, other, (manifold, flipped) => {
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
          entry.touchingSide = false
          entry.supported = false
          entry.supportVelocity = undefined
          entry.groundVelocity = undefined
        }
        continue
      }

      const sample = this.contactSample
      sampleRapierContacts(this.world, collider, entityId, this.colliderHandleToEntityId, 'cache', sample)

      let entry = this.touchingCache.get(entityId)
      if (!entry) {
        entry = { touching: false }
        this.touchingCache.set(entityId, entry)
      }
      entry.touching = sample.touching
      entry.touchingSide = sample.side
      entry.supported = sample.supported
      const gn = sample.groundVelocityCount
      entry.groundVelocity = gn > 0 ? [sample.groundVelocityX / gn, sample.groundVelocityY / gn, sample.groundVelocityZ / gn] : undefined
      const n = sample.velocityCount
      if (n > 0) {
        if (!entry.supportVelocity) {
          entry.supportVelocity = [sample.velocityX / n, sample.velocityY / n, sample.velocityZ / n]
        } else {
          entry.supportVelocity[0] = sample.velocityX / n
          entry.supportVelocity[1] = sample.velocityY / n
          entry.supportVelocity[2] = sample.velocityZ / n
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
    const sample = this.contactSample
    sampleRapierContacts(this.world, collider, entityId, this.colliderHandleToEntityId, 'average', sample)
    if (sample.velocityCount === 0) return undefined
    return [sample.velocityX / sample.velocityCount, sample.velocityY / sample.velocityCount, sample.velocityZ / sample.velocityCount]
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
    this.punchQueryDirty.add(entityId)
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
    this.punchQueryDirty.add(entityId)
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
      const character = this.characters.get(entityId)
      if (character) resetExplorerMovement(character)
      body.setTranslation({ x, y, z }, true)
      this.punchQueryDirty.add(entityId)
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
    else if (character) {
      if (character.grounded) character.targetRotation = quat
    } else body.setNextKinematicRotation(quat)
  }

  /** Resolve movement before each fixed physics step, including gravity when no transformer runs. */
  private moveCharacters(dt: number): void {
    const gravity = this.world.gravity
    for (const [id, character] of this.characters) {
      const motion = character.motion
      character.motion = undefined
      if (this.culledForDistance.has(id) || this.isGrabbed(id)) {
        character.jumpHeld = false
        resetExplorerMovement(character)
        character.mantle?.reset()
        if (character.verticalMotion?.traversal) resetTraversal(character)
        continue
      }
      const body = this.bodyMap.get(id)
      const collider = this.colliderMap.get(id)
      if (!body || !collider) continue
      stepCharacterMovement(this.world, body, collider, character, motion, gravity, dt)
    }
  }

  isCharacterGrounded(entityId: string): boolean {
    return this.characters.get(entityId)?.grounded ?? false
  }

  /** Stage authored steering through the controller without overriding flight. */
  applyRotationFromTransformer(entityId: string, rotation: Rotation): void {
    const character = this.characters.get(entityId)
    if (character) {
      if (!character.grounded) return
      if (character.vehicleTurnRate !== undefined) character.targetYaw = rotation[1]
      else character.targetRotation = eulerToRapierQuaternion(rotation)
      return
    }
    this.setRotation(entityId, rotation)
    this.setAngularVelocity(entityId, 0, 0, 0)
  }

  setRotation(entityId: string, rotation: [number, number, number]): void {
    const body = this.bodyMap.get(entityId)
    if (body) {
      const quat = eulerToRapierQuaternion(rotation)
      body.setRotation(quat, true)
      this.punchQueryDirty.add(entityId)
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
    if (collider) for (const part of this.compoundColliderMap.get(entityId) ?? [collider]) part.setRestitution(value)
  }

  /** Temporarily make an actor non-blocking while it occupies a vehicle. */
  setColliderSensor(entityId: string, sensor: boolean): void {
    const collider = this.colliderMap.get(entityId)
    if (collider) for (const part of this.compoundColliderMap.get(entityId) ?? [collider]) part.setSensor(sensor)
  }

  setFriction(entityId: string, value: number): void {
    const collider = this.colliderMap.get(entityId)
    const vehicle = this.vehicles.get(entityId)
    if (vehicle) vehicle.tireFriction = value
    if (collider) for (const part of this.compoundColliderMap.get(entityId) ?? [collider]) {
      part.setFriction(vehicle ? Math.min(value, 0.05) : value)
    }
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
    const colliderDescs = createEntityColliderDescs(entity, mesh, body.isDynamic())
    this.characterQueriesReady = false
    this.punchQueryDirty.add(entityId)
    const oldCollider = this.colliderMap.get(entityId)
    const hadActiveEvents = oldCollider ? (oldCollider.activeEvents() !== 0) : false
    if (oldCollider) {
      for (const part of this.compoundColliderMap.get(entityId) ?? [oldCollider]) {
        this.colliderHandleToEntityId.delete(part.handle)
        for (const character of this.characters.values()) character.mantle?.removeSupport(part.handle)
        this.world.removeCollider(part, true)
      }
      this.compoundColliderMap.delete(entityId)
      this.colliderMap.delete(entityId)
    }
    if (!colliderDescs.length) {
      this.configureVehicle(entityId, entity)
      return
    }
    const compoundColliders: RAPIER.Collider[] = []
    for (const colliderDesc of colliderDescs) {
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
      if (!this.colliderMap.has(entityId)) this.colliderMap.set(entityId, newCollider)
      if (entity.compoundBoxes?.length) compoundColliders.push(newCollider)
      this.colliderHandleToEntityId.set(newCollider.handle, entityId)
    }
    if (compoundColliders.length) this.compoundColliderMap.set(entityId, compoundColliders)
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

  /** Transfer momentum at a world-space contact point. Controllers receive a
   * bounded ballistic velocity so their normal movement resumes on landing. */
  applyImpact(entityId: string, impulse: Vec3, point: Vec3): void {
    if (![...impulse, ...point].every(Number.isFinite)) return
    const magnitude = Math.hypot(...impulse)
    if (magnitude === 0) return
    const body = this.bodyMap.get(entityId)
    if (!body) return
    if (body.isDynamic()) {
      // Some worlds use very light bodies. Limit the change in speed while
      // retaining the contact point's torque.
      const scale = Math.min(1, body.mass() * 8 / magnitude)
      body.applyImpulseAtPoint(tupleVector(impulse.map(v => v * scale) as Vec3), tupleVector(point), true)
      this.customSleepTimers.delete(entityId)
      return
    }
    const character = this.characters.get(entityId)
    if (!character) return
    const scale = magnitude > 640 ? 8 / magnitude : 1 / 80
    character.velocity.x += impulse[0] * scale
    // A downward punch against a grounded controller needs a small lift
    // for the horizontal knockback to survive the next ground solve.
    const lift = character.grounded ? Math.max(impulse[1] * scale, Math.hypot(impulse[0], impulse[2]) * scale * .25) : impulse[1] * scale
    character.velocity.y += lift
    character.velocity.z += impulse[2] * scale
    character.grounded = false
    character.mantle?.clearSearch()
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
   * Sweep a fist-sized ball between two world-space positions. The contact is
   * on the first solid collider, including fixed scenery and model colliders.
   * Triggers and every collider belonging to the owner are ignored.
   */
  sweepPunch(ownerId: string, from: Vec3, to: Vec3, radius: number): PunchSweepHit | null {
    if (!Number.isFinite(radius) || radius <= 0 ||
      !from.every(Number.isFinite) || !to.every(Number.isFinite)) return null
    const shape = new RAPIER.Ball(radius)
    const start = tupleVector(from)
    const velocity = { x: to[0] - from[0], y: to[1] - from[1], z: to[2] - from[2] }
    const moving = Math.hypot(velocity.x, velocity.y, velocity.z) > 1e-10
    const identity = { x: 0, y: 0, z: 0, w: 1 }
    let bestTime = Infinity
    let best: PunchSweepHit | null = null
    const includeIndexed = (collider: RAPIER.Collider) => {
      const id = this.colliderHandleToEntityId.get(collider.handle)
      return !!id && id !== ownerId && !this.punchQueryDirty.has(id)
    }

    // Rapier's broad phase is refreshed on step(), so exclude edited bodies
    // from the index and query their current colliders directly below.
    const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS
    if (moving) {
      const hit = this.world.castShape(start, identity, velocity, shape, 0, 1, true,
        flags, undefined, this.colliderMap.get(ownerId), this.bodyMap.get(ownerId), includeIndexed)
      if (hit) {
        const id = this.colliderHandleToEntityId.get(hit.collider.handle)
        if (id) {
          bestTime = hit.time_of_impact
          best = { entityId: id, point: vectorTuple(hit.witness1) }
        }
      }
    } else {
      const collider = this.world.intersectionWithShape(start, identity, shape, flags, undefined,
        this.colliderMap.get(ownerId), this.bodyMap.get(ownerId), includeIndexed)
      const id = collider && this.colliderHandleToEntityId.get(collider.handle)
      const projection = collider?.projectPoint(start, false)
      if (id && projection) {
        bestTime = 0
        best = { entityId: id, point: vectorTuple(projection.point) }
      }
    }

    const inspect = (id: string, collider: RAPIER.Collider) => {
      if (id === ownerId || collider.isSensor() || !collider.isEnabled() || !collider.parent()?.isEnabled()) return
      // A model collider's world transform can remain stale after a local
      // pose edit until step(). Compose it from the current parent pose.
      const body = collider.parent()!
      const bodyP = body.translation(), bodyQ = body.rotation()
      const localP = collider.translationWrtParent()!, localQ = collider.rotationWrtParent()!
      const rotation = new THREE.Quaternion(bodyQ.x, bodyQ.y, bodyQ.z, bodyQ.w)
      const position = new THREE.Vector3(localP.x, localP.y, localP.z).applyQuaternion(rotation)
        .add(new THREE.Vector3(bodyP.x, bodyP.y, bodyP.z))
      rotation.multiply(new THREE.Quaternion(localQ.x, localQ.y, localQ.z, localQ.w))
      const p = { x: position.x, y: position.y, z: position.z }
      const q = { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w }
      const colliderShape = collider.shape
      if (!moving) {
        if (bestTime === 0 || !colliderShape.intersectsShape(p, q, shape, start, identity)) return
        const projection = colliderShape.projectPoint(p, q, start, false)
        bestTime = 0
        best = { entityId: id, point: vectorTuple(projection.point) }
        return
      }
      const hit = colliderShape.castShape(p, q, { x: 0, y: 0, z: 0 }, shape, start, identity, velocity, 0, 1, true)
      if (!hit || hit.time_of_impact >= bestTime) return
      // Shape.castShape returns the first witness in collider-local space.
      const point = new THREE.Vector3(hit.witness1.x, hit.witness1.y, hit.witness1.z)
        .applyQuaternion(rotation).add(position)
      bestTime = hit.time_of_impact
      best = { entityId: id, point: [point.x, point.y, point.z] }
    }
    for (const id of this.punchQueryDirty) {
      const collider = this.colliderMap.get(id)
      if (collider) for (const part of this.compoundColliderMap.get(id) ?? [collider]) inspect(id, part)
      for (const extra of this.modelColliderMap.get(id) ?? []) inspect(id, extra)
    }
    return best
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
    this.ladders.length = 0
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
