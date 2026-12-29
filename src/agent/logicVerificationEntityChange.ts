import type { Entity } from '@/types/world'
import { getEntityStructuralSceneKey } from '@/utils/sceneDependencyKey'

function mergeEntityPatch(prev: Entity, patch: Partial<Entity>): Entity {
  const next: Entity = { ...prev, ...patch }
  if (patch.shape !== undefined) {
    next.shape =
      patch.shape == null ? undefined : ({ ...prev.shape, ...patch.shape } as Entity['shape'])
  }
  return next
}

function entityNeedsPhysicsRebuild(prev: Entity, next: Entity): boolean {
  return (
    prev.bodyType !== next.bodyType ||
    prev.mass !== next.mass ||
    JSON.stringify(prev.shape) !== JSON.stringify(next.shape) ||
    prev.model !== next.model
  )
}

function entityStructuralKeyChanged(prev: Entity, next: Entity): boolean {
  return getEntityStructuralSceneKey(prev) !== getEntityStructuralSceneKey(next)
}

export function classifyLogicVerificationEntityChange(prev: Entity, patch: Partial<Entity>): {
  entity: Entity
  requiresSceneRebuild: boolean
} {
  const entity = mergeEntityPatch(prev, patch)
  return {
    entity,
    requiresSceneRebuild: entityNeedsPhysicsRebuild(prev, entity) || entityStructuralKeyChanged(prev, entity),
  }
}
