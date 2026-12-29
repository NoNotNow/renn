import { enforceGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import type { TransformerConfig, TransformerPipe } from '@/types/transformer'
import type { Entity, RennWorld } from '@/types/world'
import { validateCustomTransformerSource } from '@/transformers/customCodeTransformer'
import {
  getEntityStructuralSceneKey,
  worldChangesRequireSceneRebuild,
} from '@/utils/sceneDependencyKey'
import {
  entitiesReferencingTransformerIds,
  entitiesUsingPipeIds,
} from '@/agent/logicVerificationWorldPatchAffected'
import { getEntityPipeStack } from '@/utils/transformerPipeResolve'

export type LogicVerificationPipeStageMatch = {
  /** Registry id on pipe member or pipe.stageIds[index] */
  stageId?: string
  /** Match `TransformerConfig.name` on inline pipe.stages snapshot */
  name?: string
  /** Index in pipe.stages / pipe.stageIds */
  stageIndex?: number
}

export type LogicVerificationTransformerPipePatch = {
  name?: string
  /** Patch inline snapshots on the pipe definition (authoring copies). */
  stagePatches?: Array<{
    match: LogicVerificationPipeStageMatch
    patch: Partial<TransformerConfig>
  }>
}

export type LogicVerificationEntityPipeStackPatch = {
  entityId: string
  /** Stack entry index (default 0). */
  stackIndex?: number
  /** Alternative locator when stackIndex omitted. */
  pipeId?: string
  mergeBindingParams?: Record<string, unknown>
  enabled?: boolean
}

export type LogicVerificationEntityPatch = {
  add?: Entity[]
  update?: Record<string, Partial<Entity>>
  remove?: string[]
}

export type LogicVerificationWorldPatch = {
  /** Partial updates keyed by transformer registry id (e.g. `car_tf1`). */
  transformers?: Record<string, Partial<TransformerConfig>>
  /** Patch pipe definitions (inline stage snapshots + metadata). */
  transformerPipes?: Record<string, LogicVerificationTransformerPipePatch>
  /** Merge params on an entity's pipe-stack binding (binding scope). */
  entityPipeStack?: LogicVerificationEntityPipeStackPatch[]
  entities?: LogicVerificationEntityPatch
  /** Required when the patch would trigger a full scene rebuild (entity add/remove, structural edits). */
  allowSceneRebuild?: boolean
}

export type ApplyLogicVerificationWorldPatchSuccess = {
  ok: true
  affectedEntityIds: string[]
  nextWorld: RennWorld
  mode: 'transformers' | 'entity-metadata' | 'entity-scene'
  removedEntityIds?: string[]
  addedEntities?: Entity[]
  physicsRebuiltEntityIds?: string[]
}

export type ApplyLogicVerificationWorldPatchResult =
  | ApplyLogicVerificationWorldPatchSuccess
  | { ok: false; message: string; requiresSceneRebuild?: boolean }

/** Returned from host/MCP after the live scene applies the patch. */
export type ApplyLogicVerificationWorldPatchHostResult =
  | { ok: true; affectedEntityIds: string[] }
  | { ok: false; message: string; requiresSceneRebuild?: boolean }

function mergeTransformerDef(
  prev: TransformerConfig | undefined,
  patch: Partial<TransformerConfig>,
): TransformerConfig | undefined {
  if (!prev) return undefined
  const next = { ...prev, ...patch } as TransformerConfig
  if (patch.params !== undefined) {
    next.params =
      patch.params && prev.params ?
        { ...(prev.params as Record<string, unknown>), ...(patch.params as Record<string, unknown>) }
      : (patch.params as TransformerConfig['params'])
  }
  return next
}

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

function findPipeStageIndex(
  pipe: TransformerPipe,
  match: LogicVerificationPipeStageMatch,
): number | undefined {
  if (match.stageIndex != null) {
    if (match.stageIndex < 0 || match.stageIndex >= pipe.stages.length) return undefined
    return match.stageIndex
  }
  if (match.stageId) {
    const byIds = pipe.stageIds.indexOf(match.stageId)
    if (byIds >= 0) return byIds
    const byStage = pipe.stages.findIndex((s) => s.name === match.stageId)
    if (byStage >= 0) return byStage
  }
  if (match.name) {
    const idx = pipe.stages.findIndex((s) => s.name === match.name)
    if (idx >= 0) return idx
  }
  return undefined
}

function applyPipeStagePatches(
  pipe: TransformerPipe,
  stagePatches: LogicVerificationTransformerPipePatch['stagePatches'],
): TransformerPipe | { ok: false; message: string } {
  if (!stagePatches?.length) return pipe
  const next = structuredClone(pipe) as TransformerPipe
  next.stages = [...(next.stages ?? [])]
  next.stageIds = [...(next.stageIds ?? [])]

  for (const entry of stagePatches) {
    const idx = findPipeStageIndex(next, entry.match)
    if (idx == null) {
      const hint = JSON.stringify(entry.match)
      return { ok: false, message: `Pipe stage not found for match ${hint} on pipe ${pipe.id}` }
    }
    const prevStage = next.stages[idx]
    if (!prevStage) {
      return { ok: false, message: `Pipe ${pipe.id} has no inline stage at index ${idx}` }
    }
    if (typeof entry.patch.code === 'string') {
      const message = validateCustomTransformerSource(
        entry.patch.code,
        entry.match.stageId ?? prevStage.name ?? `${pipe.id}_stage_${idx}`,
      )
      if (message) return { ok: false, message }
    }
    const merged = mergeTransformerDef(prevStage, entry.patch)
    if (!merged) {
      return { ok: false, message: `Failed to merge pipe stage at index ${idx}` }
    }
    next.stages[idx] = merged
  }
  return next
}

function applyEntityPipeStackPatch(
  entity: Entity,
  patch: LogicVerificationEntityPipeStackPatch,
): Entity | { ok: false; message: string } {
  const stack = [...getEntityPipeStack(entity)]
  if (stack.length === 0) {
    return { ok: false, message: `Entity ${patch.entityId} has no pipe stack` }
  }

  let stackIndex = patch.stackIndex ?? 0
  if (patch.pipeId) {
    const found = stack.findIndex((b) => b.pipeId === patch.pipeId)
    if (found < 0) {
      return { ok: false, message: `Entity ${patch.entityId} is not bound to pipe ${patch.pipeId}` }
    }
    stackIndex = found
  }

  if (stackIndex < 0 || stackIndex >= stack.length) {
    return { ok: false, message: `Invalid stackIndex ${stackIndex} for entity ${patch.entityId}` }
  }

  const binding = { ...stack[stackIndex]! }
  if (patch.mergeBindingParams) {
    binding.params = {
      ...(binding.params ?? {}),
      ...patch.mergeBindingParams,
    }
  }
  if (patch.enabled !== undefined) {
    binding.enabled = patch.enabled
  }
  stack[stackIndex] = binding

  return {
    ...entity,
    transformerPipeStack: stack,
    transformerPipe: undefined,
  }
}

export function applyLogicVerificationWorldPatch(
  prev: RennWorld,
  patch: LogicVerificationWorldPatch,
): ApplyLogicVerificationWorldPatchResult {
  const hasTransformers = Boolean(
    patch.transformers && Object.keys(patch.transformers).length > 0,
  )
  const hasTransformerPipes = Boolean(
    patch.transformerPipes && Object.keys(patch.transformerPipes).length > 0,
  )
  const hasEntityPipeStack = (patch.entityPipeStack?.length ?? 0) > 0
  const entityPatch = patch.entities
  const hasEntityAdd = (entityPatch?.add?.length ?? 0) > 0
  const hasEntityRemove = (entityPatch?.remove?.length ?? 0) > 0
  const hasEntityUpdate = Boolean(
    entityPatch?.update && Object.keys(entityPatch.update).length > 0,
  )
  const hasEntities = hasEntityAdd || hasEntityRemove || hasEntityUpdate

  if (!hasTransformers && !hasEntities && !hasTransformerPipes && !hasEntityPipeStack) {
    return {
      ok: false,
      message:
        'Patch must include transformers, transformerPipes, entityPipeStack, and/or entity changes',
    }
  }

  const linked = prev.entities.filter(entity => entity.characterRef)
  const linkedIds = new Set(linked.map(entity => entity.id))
  const sharedStages = new Set(linked.flatMap(entity => entity.transformers ?? []))
  const placementFields = new Set(['name', 'position', 'rotation', 'scripts'])
  for (const [id, fields] of Object.entries(patch.entities?.update ?? {})) {
    if (linkedIds.has(id) && Object.keys(fields).some(key => !placementFields.has(key))) {
      return { ok: false, message: `Entity ${id} uses a global character. Edit its shared definition in src/globalCharacters/.` }
    }
  }
  for (const id of Object.keys(patch.transformers ?? {})) {
    if (sharedStages.has(id)) {
      return { ok: false, message: `Transformer ${id} belongs to a global character. Edit it in src/globalCharacters/.` }
    }
  }
  if (patch.entityPipeStack?.some(entry => linkedIds.has(entry.entityId))) {
    return { ok: false, message: 'Global character movement cannot be edited in a world.' }
  }

  const nextWorld = structuredClone(prev) as RennWorld
  nextWorld.transformers = nextWorld.transformers ?? {}
  nextWorld.transformerPipes = nextWorld.transformerPipes ?? {}
  nextWorld.entities = [...nextWorld.entities]

  const removedEntityIds: string[] = []
  const addedEntities: Entity[] = []
  const physicsRebuiltEntityIds: string[] = []
  const metadataUpdatedIds: string[] = []
  let entitySceneMutation = false

  if (hasEntities && entityPatch) {
    if (entityPatch.remove) {
      for (const id of entityPatch.remove) {
        if (!nextWorld.entities.some((e) => e.id === id)) {
          return { ok: false, message: `Unknown entity id to remove: ${id}` }
        }
      }
    }

    if (entityPatch.add) {
      for (const ent of entityPatch.add) {
        if (!ent.id) {
          return { ok: false, message: 'Entity add requires id' }
        }
        if (nextWorld.entities.some((e) => e.id === ent.id)) {
          return { ok: false, message: `Entity id already exists: ${ent.id}` }
        }
      }
    }

    if (entityPatch.update) {
      for (const [id, partial] of Object.entries(entityPatch.update)) {
        const idx = nextWorld.entities.findIndex((e) => e.id === id)
        if (idx < 0) {
          return { ok: false, message: `Unknown entity id: ${id}` }
        }
        const prevEntity = nextWorld.entities[idx]!
        const merged = mergeEntityPatch(prevEntity, partial)
        if (entityNeedsPhysicsRebuild(prevEntity, merged) || entityStructuralKeyChanged(prevEntity, merged)) {
          entitySceneMutation = true
          physicsRebuiltEntityIds.push(id)
        } else {
          metadataUpdatedIds.push(id)
        }
        nextWorld.entities[idx] = merged
      }
    }

    if (hasEntityAdd || hasEntityRemove) {
      entitySceneMutation = true
    }

    if (entitySceneMutation && !patch.allowSceneRebuild) {
      return {
        ok: false,
        message: 'Patch requires scene rebuild; set allowSceneRebuild: true',
        requiresSceneRebuild: true,
      }
    }

    if (entityPatch.remove?.length) {
      const removeSet = new Set(entityPatch.remove)
      nextWorld.entities = nextWorld.entities.filter((e) => !removeSet.has(e.id))
      removedEntityIds.push(...entityPatch.remove)
    }

    if (entityPatch.add?.length) {
      for (const ent of entityPatch.add) {
        const cloned = structuredClone(ent) as Entity
        nextWorld.entities.push(cloned)
        addedEntities.push(cloned)
      }
    }
  }

  const pipeStackPatchedEntityIds: string[] = []

  if (hasEntityPipeStack && patch.entityPipeStack) {
    for (const stackPatch of patch.entityPipeStack) {
      const idx = nextWorld.entities.findIndex((e) => e.id === stackPatch.entityId)
      if (idx < 0) {
        return { ok: false, message: `Unknown entity id: ${stackPatch.entityId}` }
      }
      const prevEntity = nextWorld.entities[idx]!
      const merged = applyEntityPipeStackPatch(prevEntity, stackPatch)
      if ('ok' in merged) {
        return merged
      }
      nextWorld.entities[idx] = merged as Entity
      pipeStackPatchedEntityIds.push(stackPatch.entityId)
      if (!metadataUpdatedIds.includes(stackPatch.entityId)) {
        metadataUpdatedIds.push(stackPatch.entityId)
      }
    }
  }

  const patchedPipeIds: string[] = []
  if (hasTransformerPipes && patch.transformerPipes) {
    for (const [pipeId, pipePatch] of Object.entries(patch.transformerPipes)) {
      const prevPipe = nextWorld.transformerPipes![pipeId]
      if (!prevPipe) {
        return { ok: false, message: `Unknown transformer pipe id: ${pipeId}` }
      }
      const withStages = applyPipeStagePatches(prevPipe, pipePatch.stagePatches)
      if ('ok' in withStages) {
        return withStages
      }
      nextWorld.transformerPipes![pipeId] = {
        ...(withStages as TransformerPipe),
        ...(pipePatch.name !== undefined ? { name: pipePatch.name } : {}),
      }
      patchedPipeIds.push(pipeId)
    }
  }

  const patchedTransformerIds: string[] = []
  if (hasTransformers && patch.transformers) {
    for (const [tfId, tfPatch] of Object.entries(patch.transformers)) {
      const prevDef = nextWorld.transformers![tfId]
      if (!prevDef) {
        return { ok: false, message: `Unknown transformer id: ${tfId}` }
      }
      if (typeof tfPatch.code === 'string') {
        const message = validateCustomTransformerSource(tfPatch.code, tfId)
        if (message) {
          return { ok: false, message }
        }
      }
      const merged = mergeTransformerDef(prevDef, tfPatch)
      if (!merged) {
        return { ok: false, message: `Failed to merge transformer: ${tfId}` }
      }
      nextWorld.transformers![tfId] = merged
      patchedTransformerIds.push(tfId)
    }
  }

  if (
    worldChangesRequireSceneRebuild(prev, nextWorld) &&
    !entitySceneMutation &&
    !patch.allowSceneRebuild
  ) {
    return {
      ok: false,
      message: 'Patch requires scene rebuild; set allowSceneRebuild: true',
      requiresSceneRebuild: true,
    }
  }

  const affectedFromTransformers = entitiesReferencingTransformerIds(
    nextWorld,
    patchedTransformerIds,
  )
  const affectedFromPipes = entitiesUsingPipeIds(nextWorld, patchedPipeIds)

  const affectedEntityIds = [
    ...new Set([
      ...affectedFromTransformers,
      ...affectedFromPipes,
      ...pipeStackPatchedEntityIds,
      ...metadataUpdatedIds,
      ...physicsRebuiltEntityIds,
      ...addedEntities.map((e) => e.id),
      ...removedEntityIds,
    ]),
  ]

  let mode: 'transformers' | 'entity-metadata' | 'entity-scene' = 'transformers'
  if (entitySceneMutation) {
    mode = 'entity-scene'
  } else if (
    (hasEntities || hasEntityPipeStack || hasTransformerPipes) &&
    !hasTransformers
  ) {
    mode = 'entity-metadata'
  } else if (hasEntities && hasTransformers) {
    mode = entitySceneMutation ? 'entity-scene' : 'transformers'
  }

  const resolvedWorld = enforceGlobalCharacters(prev, nextWorld)
  return {
    ok: true,
    affectedEntityIds,
    nextWorld: resolvedWorld,
    mode,
    removedEntityIds: removedEntityIds.length ? removedEntityIds : undefined,
    addedEntities: addedEntities.length ? addedEntities : undefined,
    physicsRebuiltEntityIds: physicsRebuiltEntityIds.length ? physicsRebuiltEntityIds : undefined,
  }
}
