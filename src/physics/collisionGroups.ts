import type { Entity } from '@/types/world'

/** Rapier interaction groups use 16 membership bits and 16 filter bits. */
export const COLLISION_GROUPS = {
  environment: 1 << 0,
  character: 1 << 1,
  vehicle: 1 << 2,
  dynamic: 1 << 3,
  kinematic: 1 << 4,
  trigger: 1 << 5,
} as const

export const ALL_COLLISION_GROUPS = 0xffff

export interface CollisionGroups {
  membership?: number
  filter?: number
}

function mask(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.floor(value) & ALL_COLLISION_GROUPS : fallback
}

export function resolveCollisionGroups(entity: Entity): number {
  const membership = entity.colliderSensor ? COLLISION_GROUPS.trigger
    : entity.bodyType === 'kinematic' && entity.kinematicVehicleController ? COLLISION_GROUPS.vehicle
    : entity.bodyType === 'kinematic' && entity.characterController ? COLLISION_GROUPS.character
    : entity.vehicleSuspension ? COLLISION_GROUPS.vehicle
    : entity.bodyType === 'dynamic' ? COLLISION_GROUPS.dynamic
    : entity.bodyType === 'kinematic' ? COLLISION_GROUPS.kinematic
    : COLLISION_GROUPS.environment
  return ((mask(entity.collisionGroups?.membership, membership) << 16) |
    mask(entity.collisionGroups?.filter, ALL_COLLISION_GROUPS)) >>> 0
}
