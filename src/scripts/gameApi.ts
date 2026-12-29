/**
 * Minimal game API exposed to user scripts (main-thread, trusted).
 * Scripts receive this as global `game`.
 * Pose read/write goes through the runtime registry (getPosition/setPosition).
 */
import type { Entity, Vec3 } from '@/types/world'
import type { PhysicsWorld, RaycastResult } from '@/physics/rapierPhysics'
export type { RaycastResult }
import type { AvatarSession } from '@/runtime/avatarSession'
import type { EntityHandlePort } from '@/runtime/renderItemRegistryPorts'
import type { VehicleClip } from '@/runtime/characterAnimation'
import { createVehicleTransition, vehicleMarker } from '@/runtime/vehicleRig'
import { Quaternion, Vector3 } from 'three'
import { applyVisualBase } from '@/utils/visualBaseQuaternion'

export interface GameAPI {
  time: number
  entities: Entity[]
  getEntity(id: string): Entity | undefined
  getPosition(id: string): [number, number, number] | null
  /** World position of a named visual rig node, or null if absent. */
  getModelPoint(id: string, nodeName: string): [number, number, number] | null
  /** Distance from a displayed world point to the displayed solid collider. */
  getColliderPointDistance(id: string, point: [number, number, number]): number | null
  setPosition(id: string, x: number, y: number, z: number): void
  getRotation(id: string): [number, number, number] | null
  setRotation(id: string, x: number, y: number, z: number): void
  /** World-space up direction [x,y,z] (Y-up). Upside down when .y < -0.5. */
  getUpVector(id: string): [number, number, number] | null
  /** World-space forward direction [x,y,z] (Three.js -Z). */
  getForwardVector(id: string): [number, number, number] | null
  /** Set entity rotation to identity [0, 0, 0]. */
  resetRotation(id: string): void
  /** Add [x, y, z] to entity position. When resetVelocity is true, zeroes linear velocity so the move persists (e.g. under gravity). */
  addVectorToPosition(id: string, x: number, y: number, z: number, resetVelocity?: boolean): void
  /** Set entity mesh color (RGB 0–1). */
  setColor(id: string, r: number, g: number, b: number): void
  /** Get entity mesh color (RGB 0–1). Returns null if no material color. */
  getColor(id: string): [number, number, number] | null
  applyForce(id: string, x: number, y: number, z: number): void
  applyImpulse(id: string, x: number, y: number, z: number): void
  applyImpact(id: string, impulse: Vec3, point: Vec3): void
  /** Entity ids in narrow-phase contact with this entity (last physics step); empty if no collider or world. */
  getTouchingEntityIds(id: string): string[]
  // Transformer control
  setTransformerEnabled(entityId: string, transformerType: string, enabled: boolean): void
  setTransformerParam(entityId: string, transformerType: string, paramName: string, value: unknown): void
  log(...args: unknown[]): void
  /** Show a transient UI message in play; default duration 10s. */
  snackbar(message: string, durationSeconds?: number): void
  /** Play HUD: set score (green). Non-finite or negative values are ignored. Display uses non-negative integers. */
  setScore(value: number): void
  /** Last score set via `setScore` in this session (starts at 0). Ignored writes do not change this. */
  getScore(): number
  /** Play HUD: set damage (red). Non-finite or negative values are ignored. Display uses non-negative integers. */
  setDamage(value: number): void
  /** Last damage set via `setDamage` in this session (starts at 0). Ignored writes do not change this. */
  getDamage(): number
  /**
   * Cast a ray from the entity's current position in the given direction.
   * The source entity is excluded from results. Returns no-hit when position is unavailable.
   */
  raycast(originEntityId: string, dirX: number, dirY: number, dirZ: number, maxDistance?: number): RaycastResult
  /** Play avatar entity id, or null if no avatar roster / not in play mode. */
  getCurrentAvatar(): string | null
  /** Whether the interaction key (E) is held in the play session. */
  isInteractionDown(): boolean
  getVehicleDoorPosition(id: string): [number, number, number] | null
  getVehicleExitPosition(id: string): [number, number, number] | null
  getVehicleSpeed(id: string): number
  isVehicleStopped(id: string): boolean
  setVehicleTransitionLock(explorerId: string, vehicleId: string, locked: boolean): void
  setVehicleAnimation(explorerId: string, vehicleId: string, clip: VehicleClip, progress: number): boolean
  clearVehicleAnimation(explorerId: string): void
  /** Switch controlled avatar and camera; false if id is not a roster member. */
  setCurrentAvatar(entityId: string): boolean
  /** Cycle roster: 1 = next, -1 = previous (no-op if fewer than two avatars). */
  cycleAvatar(direction: 1 | -1): void
}

/** Partial update for the play-mode HUD overlay. */
export type HudPatch = { score?: number; damage?: number }

function normalizeHudDisplay(value: unknown): number | null {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) return null
  return Math.floor(n)
}

const DEFAULT_SNACKBAR_SECONDS = 10

function normalizeSnackbarSeconds(durationSeconds?: number): number {
  if (durationSeconds === undefined) return DEFAULT_SNACKBAR_SECONDS
  const n = Number(durationSeconds)
  if (!Number.isFinite(n) || n < 0) return DEFAULT_SNACKBAR_SECONDS
  return n
}

export interface GameAPIOptions {
  getPosition: (id: string) => [number, number, number] | null
  setPosition: (id: string, x: number, y: number, z: number) => void
  getRotation: (id: string) => [number, number, number] | null
  setRotation: (id: string, x: number, y: number, z: number) => void
  getUpVector: (id: string) => [number, number, number] | null
  getForwardVector: (id: string) => [number, number, number] | null
  getPhysicsWorld: () => PhysicsWorld | null
  getRenderItemRegistry: () => EntityHandlePort | null
  entities: Entity[] | (() => Entity[])
  timeRef: { current: number }
}

export function createGameAPI(
  getPosition: (id: string) => [number, number, number] | null,
  setPosition: (id: string, x: number, y: number, z: number) => void,
  getRotation: (id: string) => [number, number, number] | null = () => null,
  setRotation: (id: string, x: number, y: number, z: number) => void = () => {},
  getUpVector: (id: string) => [number, number, number] | null = () => null,
  getForwardVector: (id: string) => [number, number, number] | null = () => null,
  getPhysicsWorld: () => PhysicsWorld | null = () => null,
  getRenderItemRegistry: () => EntityHandlePort | null = () => null,
  entities: Entity[] | (() => Entity[]) = [],
  timeRef: { current: number } = { current: 0 },
  onSnackbar?: (message: string, durationSeconds: number) => void,
  onHudPatch?: (patch: HudPatch) => void,
  avatarSession?: AvatarSession | null,
): GameAPI {
  const vehicleTransition = createVehicleTransition({
    getPhysicsWorld, getRenderItemRegistry, getRotation, getUpVector, getForwardVector,
    setPosition, setRotation, avatarSession,
  })
  let hudScore = 0
  let hudDamage = 0
  const getEntities = (): Entity[] => (typeof entities === 'function' ? entities() : entities)
  function colliderPoint(id: string, point: Vec3): Vec3 | null {
    if (!point.every(Number.isFinite)) return null
    const physics = getPhysicsWorld()
    const mesh = getRenderItemRegistry()?.get(id)?.mesh
    const cached = physics?.getCachedTransform(id)
    if (!mesh || !cached) return point
    const visualPosition = mesh.getWorldPosition(new Vector3())
    const visualRotation = mesh.getWorldQuaternion(new Quaternion()).invert()
    const physicalRotation = applyVisualBase(new Quaternion(
      cached.rotation.x, cached.rotation.y, cached.rotation.z, cached.rotation.w,
    ), mesh)
    return new Vector3(...point).sub(visualPosition).applyQuaternion(visualRotation)
      .applyQuaternion(physicalRotation).add(new Vector3(cached.position.x, cached.position.y, cached.position.z)).toArray()
  }
  function groundPoint(id: string, marker: 'VehicleDoorApproach' | 'VehicleExitGround', checkSpace: boolean): [number, number, number] | null {
    const item = getRenderItemRegistry()?.get(id)
    const physics = getPhysicsWorld()
    const point = item && vehicleMarker(item.mesh, marker)
    if (!point || !physics) return null
    const active = avatarSession?.getCurrentAvatarId()
    const excluded = active && active !== id ? active : undefined
    const ground = physics.raycast(point.x, point.y + .6, point.z, 0, -1, 0, 1.2, id, excluded)
    if (!ground.hit) return null
    const y = point.y + .6 - ground.distance
    if (checkSpace) {
      // Check the capsule footprint and headroom on the driver's side.
      for (const [dx, dz] of [[0, 0], [.28, 0], [-.28, 0], [0, .28], [0, -.28]]) {
        const floor = physics.raycast(point.x + dx!, y + .4, point.z + dz!, 0, -1, 0, .8, id, excluded)
        if (!floor.hit || Math.abs(.4 - floor.distance) > .3) return null
        if (physics.raycast(point.x + dx!, y + .08, point.z + dz!, 0, 1, 0, 1.85, id, excluded).hit) return null
      }
    }
    return [point.x, y + .925, point.z]
  }
  return {
    get time() {
      return timeRef.current
    },
    get entities() {
      return getEntities()
    },
    getEntity(id: string) {
      return getEntities().find((e) => e.id === id)
    },
    getPosition(id: string): [number, number, number] | null {
      return getPosition(id)
    },
    getModelPoint(id, nodeName) {
      const node = getRenderItemRegistry()?.get(id)?.mesh.getObjectByName(nodeName)
      return node ? node.getWorldPosition(new Vector3()).toArray() as [number, number, number] : null
    },
    getColliderPointDistance(id, point) {
      const physics = getPhysicsWorld()
      const physicalPoint = colliderPoint(id, point)
      return physics && physicalPoint ? physics.getColliderPointDistance(id, physicalPoint) : null
    },
    setPosition(id: string, x: number, y: number, z: number) {
      setPosition(id, x, y, z)
    },
    getRotation(id: string): [number, number, number] | null {
      return getRotation(id)
    },
    setRotation(id: string, x: number, y: number, z: number) {
      setRotation(id, x, y, z)
    },
    getUpVector(id: string): [number, number, number] | null {
      return getUpVector(id)
    },
    getForwardVector(id: string): [number, number, number] | null {
      return getForwardVector(id)
    },
    resetRotation(id: string) {
      const registry = getRenderItemRegistry()
      if (registry) registry.resetRotation(id)
    },
    addVectorToPosition(id: string, x: number, y: number, z: number, resetVelocity?: boolean) {
      const registry = getRenderItemRegistry()
      if (registry) registry.addVectorToPosition(id, x, y, z, resetVelocity)
    },
    setColor(id: string, r: number, g: number, b: number) {
      const registry = getRenderItemRegistry()
      if (registry) registry.setColor(id, r, g, b)
    },
    getColor(id: string): [number, number, number] | null {
      const registry = getRenderItemRegistry()
      return registry ? registry.getColor(id) : null
    },
    applyForce(id: string, x: number, y: number, z: number) {
      const physics = getPhysicsWorld()
      if (physics) {
        physics.applyForce(id, x, y, z)
      }
    },
    applyImpulse(id: string, x: number, y: number, z: number) {
      const physics = getPhysicsWorld()
      if (physics) {
        physics.applyImpulse(id, x, y, z)
      }
    },
    applyImpact(id, impulse, point) {
      const physicalPoint = colliderPoint(id, point)
      if (physicalPoint) getPhysicsWorld()?.applyImpact(id, impulse, physicalPoint)
    },
    getTouchingEntityIds(id: string): string[] {
      const physics = getPhysicsWorld()
      return physics ? physics.getTouchingEntityIds(id) : []
    },
    setTransformerEnabled(entityId: string, transformerType: string, enabled: boolean) {
      const registry = getRenderItemRegistry()
      if (!registry) return
      const item = registry.get(entityId)
      if (!item || !item.transformerChain) return
      const transformers = item.transformerChain.getAll()
      for (const transformer of transformers) {
        if (transformer.type === transformerType) {
          transformer.enabled = enabled
        }
      }
    },
    setTransformerParam(entityId: string, transformerType: string, paramName: string, value: unknown) {
      const registry = getRenderItemRegistry()
      if (!registry) return
      const item = registry.get(entityId)
      if (!item || !item.transformerChain) return
      const transformers = item.transformerChain.getAll()
      for (const transformer of transformers) {
        if (transformer.type === transformerType && typeof transformer.setParams === 'function') {
          transformer.setParams({ [paramName]: value })
        }
      }
    },
    log(...args: unknown[]) {
      console.log('[game]', ...args)
    },
    snackbar(message: string, durationSeconds?: number) {
      const sec = normalizeSnackbarSeconds(durationSeconds)
      onSnackbar?.(String(message), sec)
    },
    setScore(value: number) {
      const v = normalizeHudDisplay(value)
      if (v === null) return
      hudScore = v
      onHudPatch?.({ score: v })
    },
    getScore() {
      return hudScore
    },
    setDamage(value: number) {
      const v = normalizeHudDisplay(value)
      if (v === null) return
      hudDamage = v
      onHudPatch?.({ damage: v })
    },
    getDamage() {
      return hudDamage
    },
    raycast(originEntityId: string, dirX: number, dirY: number, dirZ: number, maxDistance?: number): RaycastResult {
      const NO_HIT: RaycastResult = { hit: false, distance: 0, entityId: '' }
      const physics = getPhysicsWorld()
      if (!physics) return NO_HIT
      const pos = getPosition(originEntityId)
      if (!pos) return NO_HIT
      return physics.raycast(pos[0], pos[1], pos[2], dirX, dirY, dirZ, maxDistance, originEntityId)
    },
    getCurrentAvatar(): string | null {
      return avatarSession?.getCurrentAvatarId() ?? null
    },
    isInteractionDown(): boolean {
      return avatarSession?.isInteractionDown() ?? false
    },
    getVehicleDoorPosition(id) {
      return groundPoint(id, 'VehicleDoorApproach', true)
    },
    getVehicleExitPosition(id) {
      return groundPoint(id, 'VehicleExitGround', true)
    },
    getVehicleSpeed(id) {
      const velocity = getPhysicsWorld()?.getLinearVelocity(id)
      return velocity ? Math.hypot(...velocity) : 0
    },
    isVehicleStopped(id) {
      const physics = getPhysicsWorld()
      const velocity = physics?.getLinearVelocity(id)
      if (!physics || !velocity) return false
      // Suspension can retain a small downward velocity at rest, especially
      // under strong gravity. Require wheel contact and low travel speed.
      if (getRenderItemRegistry()?.get(id)?.entity.vehicleSuspension) {
        return physics.isVehicleGrounded(id) &&
          Math.hypot(velocity[0], velocity[2]) <= .5 && Math.abs(velocity[1]) <= 2
      }
      return Math.hypot(...velocity) <= .5
    },
    ...vehicleTransition,
    setCurrentAvatar(entityId: string): boolean {
      return avatarSession?.setCurrentAvatar(entityId) ?? false
    },
    cycleAvatar(direction: 1 | -1): void {
      avatarSession?.cycleAvatar(direction)
    },
  }
}
