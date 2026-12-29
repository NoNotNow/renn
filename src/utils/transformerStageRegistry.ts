import type { RennWorld } from '@/types/world'
import { getEntityPipeStack, normalizePipeMembers } from '@/utils/transformerPipeResolve'

/** Remove only definitions no entity or pipe still references. */
export function removeUnreferencedTransformerStages(world: RennWorld, candidates: Iterable<string>): RennWorld {
  if (!world.transformers) return world
  const removed = [...candidates]
  if (removed.length === 0) return world
  const referenced = new Set<string>()
  for (const entity of world.entities) {
    for (const id of entity.transformers ?? []) referenced.add(id)
    for (const binding of getEntityPipeStack(entity)) {
      for (const id of binding.localStageIds ?? []) referenced.add(id)
    }
  }
  for (const pipe of Object.values(world.transformerPipes ?? {})) {
    for (const id of pipe.stageIds) referenced.add(id)
    for (const member of normalizePipeMembers(pipe)) {
      if (member.kind === 'stage') referenced.add(member.stageId)
    }
  }
  let registry: typeof world.transformers | undefined
  for (const id of removed) {
    if (!referenced.has(id) && Object.prototype.hasOwnProperty.call(world.transformers, id)) {
      registry ??= { ...world.transformers }
      delete registry[id]
    }
  }
  return registry ? { ...world, transformers: registry } : world
}
