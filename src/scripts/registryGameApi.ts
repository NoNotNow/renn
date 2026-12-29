import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { AvatarSession } from '@/runtime/avatarSession'
import type { EntityHandlePort } from '@/runtime/renderItemRegistryPorts'
import type { Entity, Rotation, Vec3 } from '@/types/world'
import { createGameAPI, type GameAPI, type HudPatch } from './gameApi'

/** Registry operations needed by scripts, in browser and headless sessions. */
export interface ScriptRegistryPort extends EntityHandlePort {
  getPosition(id: string): Vec3 | null
  getRotation(id: string): Rotation | null
  getUpVector(id: string): Vec3 | null
  getForwardVector(id: string): Vec3 | null
  setPositionXYZ(id: string, x: number, y: number, z: number): void
  setRotationEuler(id: string, x: number, y: number, z: number): void
}

export interface RegistryGameAPIOptions {
  getRegistry: () => ScriptRegistryPort | null
  getPhysicsWorld: () => PhysicsWorld | null
  entities: Entity[] | (() => Entity[])
  timeRef: { current: number }
  onSnackbar?: (message: string, durationSeconds: number) => void
  onHudPatch?: (patch: HudPatch) => void
  avatarSession?: AvatarSession | null
}

/** Resolve the registry on every call so scripts follow the current session. */
export function createRegistryGameAPI(options: RegistryGameAPIOptions): GameAPI {
  const { getRegistry, getPhysicsWorld, entities, timeRef, onSnackbar, onHudPatch, avatarSession } = options
  return createGameAPI(
    id => getRegistry()?.getPosition(id) ?? null,
    (id, x, y, z) => getRegistry()?.setPositionXYZ(id, x, y, z),
    id => getRegistry()?.getRotation(id) ?? null,
    (id, x, y, z) => getRegistry()?.setRotationEuler(id, x, y, z),
    id => getRegistry()?.getUpVector(id) ?? null,
    id => getRegistry()?.getForwardVector(id) ?? null,
    getPhysicsWorld,
    getRegistry,
    entities,
    timeRef,
    onSnackbar,
    onHudPatch,
    avatarSession,
  )
}
