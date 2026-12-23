import type { TransformerConfig, TransformerPipe, TransformerPipeBinding, TransformerPipeMember } from '@/types/transformer'
import type { PipeNavPathSegment } from '@/types/pipeNav'
import { remapBindingScopes, remapPipeMemberScopes } from '@/utils/schedulingScopeRemap'
import { pipeScopeKeyFromPath } from '@/utils/pipeStageResolve'
import type { Entity, RennWorld } from '@/types/world'
import { allocatePipeId, nextFreeDefaultPipeName } from '@/utils/allocatePipeId'
import {
  assignPipeToEntity,
  clonePipeTreeForEntityCopy,
} from '@/utils/commitTransformerConfigsToWorld'
import { stackStageIds, topLevelStageIds } from '@/utils/pipeStageResolve'
import { applyEntityTransformerSync, dropStagesLeftBehind, findUngroupedStageIds, wouldNestCreateCycle } from '@/utils/pipeNavResolve'
import {
  buildInitialBindingParams,
  flattenPipeMembers,
  getEntityPipeStack,
  flattenPipeStageIds,
  normalizePipeMembers,
  withPipeStackBindings,
} from '@/utils/transformerPipeResolve'

type CreatePipeOptions = {
  entityId: string
  name: string
  /** Stage ids to wrap into the new pipe (from current focus). */
  stageIds: string[]
  /** Where to insert: entity stack sibling or member inside parent pipe. */
  placement: 'stack_sibling' | 'member_sibling' | 'member_child'
  parentPath: PipeNavPathSegment[]
  insertIndex?: number
}

/** Create a new pipe from stages at the current focus level. */
function createPipeFromStages(world: RennWorld, opts: CreatePipeOptions): {
  world: RennWorld
  pipeId: string
  focusPath: PipeNavPathSegment[]
} {
  const entity = world.entities.find((e) => e.id === opts.entityId)
  if (!entity) return { world, pipeId: '', focusPath: opts.parentPath }

  const taken = new Set(Object.keys(world.transformerPipes ?? {}))
  const pipeId = allocatePipeId(opts.name, taken)
  const stages = opts.stageIds
    .map((id) => world.transformers?.[id])
    .filter(Boolean) as TransformerConfig[]

  const newPipe: TransformerPipe = {
    id: pipeId,
    name: opts.name.trim() || pipeId,
    stageIds: [...opts.stageIds],
    stages: JSON.parse(JSON.stringify(stages)),
    members: opts.stageIds.map((stageId) => ({ kind: 'stage' as const, stageId })),
    createdAt: Date.now(),
  }

  let nextWorld: RennWorld = {
    ...world,
    transformerPipes: { ...(world.transformerPipes ?? {}), [pipeId]: newPipe },
  }

  const initialParams = buildInitialBindingParams(newPipe)
  const binding: TransformerPipeBinding = {
    pipeId,
    enabled: true,
    ...(initialParams ? { params: initialParams } : {}),
  }

  if (opts.placement === 'stack_sibling') {
    const stack = [...getEntityPipeStack(entity)]
    const idx = opts.insertIndex ?? stack.length
    stack.splice(idx, 0, binding)
    nextWorld = updateEntityStack(nextWorld, opts.entityId, stack)
    const focusPath: PipeNavPathSegment[] = [{ kind: 'stack', index: idx }]
    nextWorld = applyEntityTransformerSync(nextWorld, opts.entityId)
    return { world: nextWorld, pipeId, focusPath }
  }

  const parentPipeId = resolveParentPipeId(nextWorld, entity, opts.parentPath)
  if (!parentPipeId) {
    nextWorld = applyEntityTransformerSync(nextWorld, opts.entityId)
    return { world: nextWorld, pipeId, focusPath: opts.parentPath }
  }

  const parent = nextWorld.transformerPipes?.[parentPipeId]
  if (!parent) return { world: nextWorld, pipeId, focusPath: opts.parentPath }

  const members = [...normalizePipeMembers(parent)]
  const memberRef: TransformerPipeMember = { kind: 'pipe', pipeId, enabled: true }
  const idx = opts.insertIndex ?? members.length
  members.splice(idx, 0, memberRef)

  nextWorld = updatePipeMembers(nextWorld, parentPipeId, members)

  let focusPath = opts.parentPath
  if (opts.placement === 'member_child' || opts.placement === 'member_sibling') {
    focusPath = [...opts.parentPath, { kind: 'member', pipeId: parentPipeId, memberIndex: idx }]
  }

  nextWorld = applyEntityTransformerSync(nextWorld, opts.entityId)
  return { world: nextWorld, pipeId, focusPath }
}

/**
 * Ensure an entity has at least one pipe on its stack.
 * Fresh entities get an empty PipeN; flat stages are moved into PipeN automatically.
 */
export function ensureEntityPipeStack(
  world: RennWorld,
  entityId: string,
): { world: RennWorld; pipeId: string; created: boolean } {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity || getEntityPipeStack(entity).length > 0) {
    return { world, pipeId: '', created: false }
  }

  const name = nextFreeDefaultPipeName(world.transformerPipes)
  const stageIds = entity.transformers ?? []

  if (stageIds.length > 0) {
    const { world: nextWorld, pipeId } = wrapEntityStagesIntoPipe(world, entityId, name, 'linked')
    return { world: nextWorld, pipeId, created: Boolean(pipeId) }
  }

  const { world: nextWorld, pipeId } = createEmptyPipe(world, entityId, name, [], 'stack_sibling')
  return { world: nextWorld, pipeId, created: Boolean(pipeId) }
}

/** Wrap orphan flat stages (not in stack flatten) into the entity pipe stack. */
export function wrapUngroupedStagesIntoStackPipe(
  world: RennWorld,
  entityId: string,
  name: string,
): RennWorld {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world
  const orphanIds = findUngroupedStageIds(world, entity)
  if (orphanIds.length === 0) return world

  const stack = getEntityPipeStack(entity)

  /** Legacy / single-pipe entities: merge orphans into the existing pipe instead of adding Pipe2. */
  if (stack.length === 1) {
    const existingPipeId = stack[0]!.pipeId
    const pipe = world.transformerPipes?.[existingPipeId]
    if (pipe) {
      const members = [...normalizePipeMembers(pipe)]
      for (const stageId of orphanIds) {
        if (members.some((m) => m.kind === 'stage' && m.stageId === stageId)) continue
        members.push({ kind: 'stage', stageId })
      }
      let nextWorld = updatePipeMembers(world, existingPipeId, members)
      nextWorld = {
        ...nextWorld,
        entities: nextWorld.entities.map((e) =>
          e.id === entityId
            ? withPipeStackBindings(
                e,
                stack.map((b) => ({
                  ...b,
                  enabled: b.enabled !== false,
                })),
              )
            : e,
        ),
      }
      return applyEntityTransformerSync(nextWorld, entityId)
    }
  }

  const taken = new Set(Object.keys(world.transformerPipes ?? {}))
  const pipeId = allocatePipeId(name, taken)
  const stages = orphanIds.map((id) => world.transformers?.[id]).filter(Boolean) as TransformerConfig[]

  const newPipe: TransformerPipe = {
    id: pipeId,
    name: name.trim() || pipeId,
    stageIds: [...orphanIds],
    stages: JSON.parse(JSON.stringify(stages)),
    members: orphanIds.map((stageId) => ({ kind: 'stage' as const, stageId })),
    createdAt: Date.now(),
  }

  const initialParams = buildInitialBindingParams(newPipe)
  const nextStack = [
    ...stack,
    { pipeId, enabled: true, ...(initialParams ? { params: initialParams } : {}) },
  ]
  let nextWorld: RennWorld = {
    ...world,
    transformerPipes: { ...(world.transformerPipes ?? {}), [pipeId]: newPipe },
  }
  nextWorld = updateEntityStack(nextWorld, entityId, nextStack)
  return applyEntityTransformerSync(nextWorld, entityId)
}

/** Wrap all entity-root stages into a new pipe (legacy manual save-as-pipe flow). */
export function wrapEntityStagesIntoPipe(
  world: RennWorld,
  entityId: string,
  name: string,
  mode: 'linked' | 'copy',
): { world: RennWorld; pipeId: string } {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return { world, pipeId: '' }
  const stageIds = entity.transformers ?? []
  if (stageIds.length === 0) return { world, pipeId: '' }

  const taken = new Set(Object.keys(world.transformerPipes ?? {}))
  const pipeId = allocatePipeId(name, taken)
  const stages = stageIds.map((id) => world.transformers?.[id]).filter(Boolean) as TransformerConfig[]

  const newPipe: TransformerPipe = {
    id: pipeId,
    name: name.trim() || pipeId,
    stageIds: [...stageIds],
    stages: JSON.parse(JSON.stringify(stages)),
    members: stageIds.map((id) => ({ kind: 'stage' as const, stageId: id })),
    createdAt: Date.now(),
  }

  let nextWorld: RennWorld = {
    ...world,
    transformerPipes: { ...(world.transformerPipes ?? {}), [pipeId]: newPipe },
  }

  const initialParams = buildInitialBindingParams(newPipe)
  if (mode === 'linked') {
    nextWorld = {
      ...nextWorld,
      entities: nextWorld.entities.map((e) =>
        e.id === entityId
          ? withPipeStackBindings(e, [
              { pipeId, enabled: true, ...(initialParams ? { params: initialParams } : {}) },
            ])
          : e,
      ),
    }
  }

  nextWorld = applyEntityTransformerSync(nextWorld, entityId)
  return { world: nextWorld, pipeId }
}

export function renamePipe(world: RennWorld, pipeId: string, name: string): RennWorld {
  const pipe = world.transformerPipes?.[pipeId]
  if (!pipe) return world
  return {
    ...world,
    transformerPipes: {
 ...(world.transformerPipes ?? {}),
      [pipeId]: { ...pipe, name: name.trim() || pipe.name },
    },
  }
}

export function toggleStackBindingEnabled(
  world: RennWorld,
  entityId: string,
  stackIndex: number,
): RennWorld {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world
  const stack = getEntityPipeStack(entity).map((b, i) =>
    i === stackIndex ? { ...b, enabled: b.enabled === false } : b,
  )
  let nextWorld = updateEntityStack(world, entityId, stack)
  nextWorld = applyEntityTransformerSync(nextWorld, entityId)
  return nextWorld
}

export function toggleMemberEnabled(
  world: RennWorld,
  pipeId: string,
  memberIndex: number,
): RennWorld {
  const pipe = world.transformerPipes?.[pipeId]
  if (!pipe) return world
  const members = normalizePipeMembers(pipe).map((m, i) =>
    i === memberIndex ? { ...m, enabled: m.enabled === false } : m,
  )
  const nextWorld = updatePipeMembers(world, pipeId, members)
  return dropStagesLeftBehind(world, syncAllEntitiesUsingPipes(nextWorld, [pipeId]))
}

function syncAllEntitiesUsingPipes(world: RennWorld, pipeIds: string[]): RennWorld {
  if (pipeIds.length === 0) return world
  const pipeIdSet = new Set(pipeIds)
  let nextWorld = world
  for (const entity of nextWorld.entities) {
    for (const pipeId of pipeIdSet) {
      if (entityUsesPipeInStackOrSubtree(nextWorld, entity, pipeId)) {
        nextWorld = applyEntityTransformerSync(nextWorld, entity.id)
        break
      }
    }
  }
  return nextWorld
}

function entityUsesPipeInStackOrSubtree(
  world: RennWorld,
  entity: Entity,
  pipeId: string,
): boolean {
  for (const binding of getEntityPipeStack(entity)) {
    if (binding.pipeId === pipeId) return true
    const root = world.transformerPipes?.[binding.pipeId]
    if (root && pipeTreeContainsPipe(root, world.transformerPipes ?? {}, pipeId)) return true
  }
  return false
}

function pipeTreeContainsPipe(
  pipe: TransformerPipe,
  registry: Record<string, TransformerPipe>,
  targetPipeId: string,
  visited: Set<string> = new Set(),
): boolean {
  if (visited.has(pipe.id)) return false
  visited.add(pipe.id)
  for (const member of normalizePipeMembers(pipe)) {
    if (member.kind === 'pipe') {
      if (member.pipeId === targetPipeId) return true
      const child = registry[member.pipeId]
      if (child && pipeTreeContainsPipe(child, registry, targetPipeId, visited)) return true
    }
  }
  return false
}

/** Update one registry stage definition without touching pipe wiring or entity flatten cache. */
export function patchStageConfigInWorld(
  world: RennWorld,
  stageId: string,
  config: TransformerConfig,
): RennWorld {
  // never store an undefined registry entry (a later `cfg.origin` read would crash)
  if (!config) return world
  return {
    ...world,
    transformers: { ...(world.transformers ?? {}), [stageId]: config },
  }
}

/**
 * Persist focused stage configs to `world.transformers` (including local stage params).
 * Pipe binding / scope params are edited separately via the pipe params UI.
 * Pass `orderedIds` only for explicit reorder/add/remove — not for metadata patches.
 */
const round3 = (n: number) => Math.round(n * 1000) / 1000

/**
 * The strip hands over configs whose `priority` was re-indexed to 0..n-1 (flat-list habit). Entities run stages sorted
 * by priority across the *whole* composite stack, so writing those back would scramble stages of other pipes
 * (e.g. a mission at 2.5 would drop below the ego stage at 2). Here a re-index is translated instead:
 *  - existing stages reuse their own priority values (a reorder permutes the values among the moved stages),
 *  - a new stage gets a priority between its neighbours (or just beyond the ends).
 * Configs with deliberate, non-reindexed priorities are passed through untouched.
 */
export function preserveCompositePriorities(
  registry: Record<string, TransformerConfig>,
  configs: TransformerConfig[],
  ids: string[],
): TransformerConfig[] {
  if (configs.length === 0) return configs
  const reindexed = configs.every((c, i) => c.priority === i)
  if (!reindexed) return configs

  const existing = ids.map((id) => id !== undefined && registry[id]?.priority !== undefined)
  const oldValues = ids
    .filter((_, i) => existing[i])
    .map((id) => registry[id]!.priority as number)
    .sort((a, b) => a - b)
  const out = [...configs]
  const assigned: (number | undefined)[] = new Array(configs.length).fill(undefined)
  let k = 0
  for (let i = 0; i < configs.length; i++) {
    if (existing[i]) assigned[i] = oldValues[k++]
  }
  for (let i = 0; i < configs.length; i++) {
    if (existing[i]) continue
    let prev: number | undefined
    for (let j = i - 1; j >= 0 && prev === undefined; j--) prev = assigned[j]
    let next: number | undefined
    for (let j = i + 1; j < configs.length && next === undefined; j++) if (existing[j]) next = assigned[j]
    assigned[i] =
      prev !== undefined && next !== undefined ? (prev === next ? prev : round3((prev + next) / 2))
      : prev !== undefined ? round3(prev + 1)
      : next !== undefined ? round3(next - 1)
      : configs[i]!.priority
  }
  return out.map((c, i) => (assigned[i] === undefined ? c : { ...c, priority: assigned[i] }))
}

export function commitFocusedStageConfigs(
  world: RennWorld,
  entityId: string,
  focusPath: PipeNavPathSegment[],
  configs: TransformerConfig[],
  ids: string[],
  orderedIds?: string[],
): RennWorld {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world

  let nextWorld = world
  const topLevelEdit = focusPath.length === 0 && getEntityPipeStack(entity).length > 0
  const reindexed = configs.length > 0 && configs.every((c, i) => c.priority === i)
  configs = preserveCompositePriorities(world.transformers ?? {}, configs, ids)
  if (topLevelEdit && reindexed) {
    // a new top-level stage joins the end of the run order (after everything the entity already runs)
    let maxPriority = Math.max(
      Number.NEGATIVE_INFINITY,
      ...(entity.transformers ?? []).map((id) => world.transformers?.[id]?.priority ?? Number.NEGATIVE_INFINITY),
    )
    configs = configs.map((c, i) => {
      if (world.transformers?.[ids[i]!]) return c
      maxPriority = Number.isFinite(maxPriority) ? maxPriority + 1 : 0
      return { ...c, priority: maxPriority }
    })
  }
  for (let i = 0; i < configs.length; i++) {
    const id = ids[i]
    if (id && configs[i]) {
      nextWorld = {
        ...nextWorld,
        transformers: { ...(nextWorld.transformers ?? {}), [id]: configs[i]! },
      }
    }
  }

  if (orderedIds) {
    nextWorld =
      focusPath.length === 0 && getEntityPipeStack(entity).length > 0 ?
        setTopLevelStageIds(nextWorld, entityId, orderedIds)
      : updateFocusedStageOrder(nextWorld, entityId, focusPath, orderedIds)
  }

  return dropStagesLeftBehind(world, nextWorld)
}

/**
 * Entity-level stages next to a pipe stack: `ids` become the entity's top-level stages (order = list order).
 * Stages removed from the list are dropped from the registry when nothing else references them.
 */
export function setTopLevelStageIds(world: RennWorld, entityId: string, ids: string[]): RennWorld {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world
  const previous = topLevelStageIds(world, entity)
  const inStack = [...stackStageIds(world, entity)]
  const stackList = (entity.transformers ?? []).filter((id) => inStack.includes(id))
  const nextIds = [...stackList, ...ids.filter((id) => !inStack.includes(id))]

  let nextWorld: RennWorld = {
    ...world,
    entities: world.entities.map((e) => (e.id === entityId ? { ...e, transformers: nextIds } : e)),
  }
  const removed = previous.filter((id) => !ids.includes(id))
  if (removed.length > 0) {
    const stillUsed = new Set<string>()
    for (const e of nextWorld.entities) for (const id of e.transformers ?? []) stillUsed.add(id)
    for (const p of Object.values(nextWorld.transformerPipes ?? {})) {
      for (const id of p.stageIds) stillUsed.add(id)
      for (const m of normalizePipeMembers(p)) if (m.kind === 'stage') stillUsed.add(m.stageId)
    }
    const registry = { ...(nextWorld.transformers ?? {}) }
    for (const id of removed) if (!stillUsed.has(id)) delete registry[id]
    nextWorld = { ...nextWorld, transformers: registry }
  }
  return nextWorld
}

/** Shallow-merge `patch` into `base`; a key whose patch value is `undefined` is removed (param reset). */
export function mergeParamPatch(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...base }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete out[k]
    else out[k] = v
  }
  return out
}

export function updateBindingParams(
  world: RennWorld,
  entityId: string,
  stackIndex: number,
  params: Record<string, unknown>,
): RennWorld {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world
  const stack = getEntityPipeStack(entity).map((b, i) =>
    i === stackIndex ? { ...b, params: mergeParamPatch(b.params ?? {}, params) } : b,
  )
  return updateEntityStack(world, entityId, stack)
}

export function updateBindingScopeParams(
  world: RennWorld,
  entityId: string,
  stackIndex: number,
  scopePath: PipeNavPathSegment[],
  params: Record<string, unknown>,
): RennWorld {
  const scopeKey = pipeScopeKeyFromPath(scopePath)
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world
  const stack = getEntityPipeStack(entity).map((b, i) => {
    if (i !== stackIndex) return b
    const prevScope = b.scopeParams ?? {}
    const prev = prevScope[scopeKey] ?? {}
    return {
      ...b,
      scopeParams: { ...prevScope, [scopeKey]: mergeParamPatch(prev, params) },
    }
  })
  return updateEntityStack(world, entityId, stack)
}

export function setBindingParams(
  world: RennWorld,
  entityId: string,
  stackIndex: number,
  params: Record<string, unknown>,
): RennWorld {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world
  const stack = getEntityPipeStack(entity).map((b, i) =>
    i === stackIndex ? { ...b, params } : b,
  )
  return updateEntityStack(world, entityId, stack)
}

export function setBindingScopeParams(
  world: RennWorld,
  entityId: string,
  stackIndex: number,
  scopePath: PipeNavPathSegment[],
  params: Record<string, unknown>,
): RennWorld {
  const scopeKey = pipeScopeKeyFromPath(scopePath)
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world
  const stack = getEntityPipeStack(entity).map((b, i) => {
    if (i !== stackIndex) return b
    return {
      ...b,
      scopeParams: { ...(b.scopeParams ?? {}), [scopeKey]: params },
    }
  })
  return updateEntityStack(world, entityId, stack)
}

/** Stage registry ids contributed by one stack binding (matches runtime flatten order). */
export function stageIdsForStackBinding(
  world: RennWorld,
  entity: Entity,
  stackIndex: number,
): string[] {
  const stack = getEntityPipeStack(entity)
  const binding = stack[stackIndex]
  if (!binding || binding.enabled === false) return []

  const registry = world.transformerPipes ?? {}
  if (binding.mode === 'copy' && binding.localStageIds?.length) {
    return binding.localStageIds
  }

  const pipe = registry[binding.pipeId]
  if (!pipe) return []

  let offset = 0
  for (let i = 0; i < stackIndex; i++) {
    offset += stageIdsForStackBinding(world, entity, i).length
  }
  const count = flattenPipeMembers(pipe, registry).length
  return (entity.transformers ?? []).slice(offset, offset + count)
}

/** Convert a linked stack binding to an independent copy for this entity only. */
export function decoupleStackBindingToCopy(
  world: RennWorld,
  entityId: string,
  stackIndex: number,
): RennWorld {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world

  const stack = [...getEntityPipeStack(entity)]
  const binding = stack[stackIndex]
  if (!binding || binding.mode === 'copy') return world

  const pipe = world.transformerPipes?.[binding.pipeId]
  if (!pipe) return world

  const sliceIds = stageIdsForStackBinding(world, entity, stackIndex)
  if (sliceIds.length === 0) return world

  const cloned = clonePipeTreeForEntityCopy(world, entityId, pipe)
  const idMap = new Map<string, string>()
  const clonedFlatIds = cloned.flatStageIds
  for (let i = 0; i < sliceIds.length; i++) {
    const newId = clonedFlatIds[i]
    if (newId) idMap.set(sliceIds[i]!, newId)
  }

  const nextEntityTransformers = (entity.transformers ?? []).map((id) => idMap.get(id) ?? id)
  const { localStageIds: _legacy, ...bindingRest } = binding
  stack[stackIndex] = { ...bindingRest, pipeId: cloned.rootPipeId, mode: 'copy' }

  // Copy ids differ, but the manifold member order is retained. Rewrite path pipe ids.
  const oldRegistry = world.transformerPipes ?? {}
  const newRegistry = cloned.world.transformerPipes ?? {}
  const pipeIds = new Map<string, string>()
  const compareTrees = (oldId: string, newId: string) => {
    pipeIds.set(oldId, newId)
    const oldChildren = normalizePipeMembers(oldRegistry[oldId]!)
    const newChildren = normalizePipeMembers(newRegistry[newId]!)
    for (let i = 0; i < oldChildren.length; i++) {
      const oldChild = oldChildren[i], newChild = newChildren[i]
      if (oldChild?.kind === 'pipe' && newChild?.kind === 'pipe') compareTrees(oldChild.pipeId, newChild.pipeId)
    }
  }
  compareTrees(binding.pipeId, cloned.rootPipeId)
  stack[stackIndex] = remapBindingScopes(stack[stackIndex]!, key => key.split('/').map(segment => {
    const match = /^member:(.*):(\d+)$/.exec(segment)
    return match && pipeIds.has(match[1]!) ? `member:${pipeIds.get(match[1]!)}:${match[2]}` : segment
  }).join('/'))

  let nextWorld: RennWorld = {
    ...cloned.world,
    entities: cloned.world.entities.map((e) =>
      e.id === entityId ? { ...e, transformers: nextEntityTransformers } : e,
    ),
  }
  nextWorld = updateEntityStack(nextWorld, entityId, stack)
  return applyEntityTransformerSync(nextWorld, entityId)
}

export function reorderStackBindings(
  world: RennWorld,
  entityId: string,
  fromIndex: number,
  toIndex: number,
): RennWorld {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world
  const stack = [...getEntityPipeStack(entity)]
  const [item] = stack.splice(fromIndex, 1)
  if (!item) return world
  stack.splice(toIndex, 0, item)
  let nextWorld = updateEntityStack(world, entityId, stack)
  nextWorld = applyEntityTransformerSync(nextWorld, entityId)
  return nextWorld
}

export function reorderPipeMembers(
  world: RennWorld,
  pipeId: string,
  fromIndex: number,
  toIndex: number,
): RennWorld {
  const pipe = world.transformerPipes?.[pipeId]
  if (!pipe) return world
  const members = [...normalizePipeMembers(pipe)]
  const [item] = members.splice(fromIndex, 1)
  if (!item) return world
  members.splice(toIndex, 0, item)
  const nextWorld = updatePipeMembers(world, pipeId, members)
  return dropStagesLeftBehind(world, syncAllEntitiesUsingPipes(nextWorld, [pipeId]))
}

/**
 * Applies a new stage order to a pipe's members without disturbing nested pipes.
 *
 * Nested pipes keep their slots (a pipe like `[mission, sense, plan, control, car]` must stay in execution order).
 * Removed stages drop out, reordered survivors refill the stage slots, and a new stage is inserted right before the
 * member of the next stage that follows it in `orderedStageIds` (append when none follows).
 */
export function mergeStageOrderIntoMembers(
  members: TransformerPipeMember[],
  orderedStageIds: string[],
): TransformerPipeMember[] {
  const byId = new Map<string, TransformerPipeMember>()
  for (const m of members) if (m.kind === 'stage') byId.set(m.stageId, m)
  const wanted = new Set(orderedStageIds)

  const kept = members.filter((m) => m.kind === 'pipe' || wanted.has(m.stageId))
  const survivorsNew = orderedStageIds.filter((id) => byId.has(id))
  let k = 0
  const result: TransformerPipeMember[] = kept.map((m) => (m.kind === 'stage' ? byId.get(survivorsNew[k++]!)! : m))

  orderedStageIds.forEach((id, i) => {
    if (byId.has(id)) return
    const fresh: TransformerPipeMember = { kind: 'stage', stageId: id }
    const nextSurvivor = orderedStageIds.slice(i + 1).find((x) => result.some((m) => m.kind === 'stage' && m.stageId === x))
    const at = nextSurvivor === undefined ? -1 : result.findIndex((m) => m.kind === 'stage' && m.stageId === nextSurvivor)
    if (at < 0) result.push(fresh)
    else result.splice(at, 0, fresh)
  })
  return result
}

export function updateFocusedStageOrder(
  world: RennWorld,
  entityId: string,
  focusPath: PipeNavPathSegment[],
  orderedStageIds: string[],
): RennWorld {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world

  if (focusPath.length === 0 && getEntityPipeStack(entity).length === 0) {
    return {
      ...world,
      entities: world.entities.map((e) =>
        e.id === entityId ? { ...e, transformers: orderedStageIds } : e,
      ),
    }
  }

  const pipeId = resolveParentPipeId(world, entity, focusPath) ?? resolveFocusedPipeIdFromPath(world, entity, focusPath)
  if (!pipeId) return world

  const pipe = world.transformerPipes?.[pipeId]
  if (!pipe) return world

  const nextMembers = mergeStageOrderIntoMembers(normalizePipeMembers(pipe), orderedStageIds)

  const nextWorld = updatePipeMembers(world, pipeId, nextMembers)
  return dropStagesLeftBehind(world, syncAllEntitiesUsingPipes(nextWorld, [pipeId]))
}

export function addExistingPipeAtFocus(
  world: RennWorld,
  entityId: string,
  pipe: TransformerPipe,
  mode: 'linked' | 'copy',
  parentPath: PipeNavPathSegment[],
  insertIndex?: number,
): { world: RennWorld; focusPath: PipeNavPathSegment[] } {
  if (parentPath.length === 0) {
    let nextWorld = assignPipeToEntity(world, entityId, pipe, mode, { append: true })
    const entity = nextWorld.entities.find((e) => e.id === entityId)
    const stack = entity ? getEntityPipeStack(entity) : []
    const endIdx = Math.max(0, stack.length - 1)
    const targetIdx = insertIndex ?? endIdx
    if (targetIdx !== endIdx) {
      nextWorld = reorderStackBindings(nextWorld, entityId, endIdx, targetIdx)
    }
    return {
      world: applyEntityTransformerSync(nextWorld, entityId),
      focusPath: [{ kind: 'stack', index: targetIdx }],
    }
  }

  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return { world, focusPath: parentPath }
  const parentPipeId = resolveParentPipeId(world, entity, parentPath)
  if (!parentPipeId) return { world, focusPath: parentPath }

  const members = [...normalizePipeMembers(world.transformerPipes![parentPipeId]!)]
  const idx = insertIndex ?? members.length
  let nextWorld = world
  let nestedPipeId = pipe.id
  if (mode === 'copy') {
    const cloned = clonePipeTreeForEntityCopy(world, entityId, pipe)
    nextWorld = cloned.world
    nestedPipeId = cloned.rootPipeId
  }
  members.splice(idx, 0, { kind: 'pipe', pipeId: nestedPipeId, enabled: true })

  nextWorld = updatePipeMembers(nextWorld, parentPipeId, members)
  nextWorld = applyEntityTransformerSync(nextWorld, entityId)
  return {
    world: nextWorld,
    focusPath: [...parentPath, { kind: 'member', pipeId: parentPipeId, memberIndex: idx }],
  }
}

function updateEntityStack(world: RennWorld, entityId: string, stack: TransformerPipeBinding[]): RennWorld {
  return {
    ...world,
    entities: world.entities.map((e) =>
      e.id === entityId ? withPipeStackBindings(e, stack) : e,
    ),
  }
}

function updatePipeMembers(
  world: RennWorld,
  pipeId: string,
  members: TransformerPipeMember[],
): RennWorld {
  const pipe = world.transformerPipes?.[pipeId]
  if (!pipe) return world
  const stageIds = members.filter((m) => m.kind === 'stage').map((m) => m.stageId)
  const remapped = remapPipeMemberScopes(world, pipeId, normalizePipeMembers(pipe), members)
  return {
    ...remapped,
    transformerPipes: {
      ...(world.transformerPipes ?? {}),
      [pipeId]: { ...pipe, members, stageIds },
    },
  }
}

function resolveParentPipeId(
  world: RennWorld,
  entity: Entity,
  path: PipeNavPathSegment[],
): string | undefined {
  if (path.length === 0) return undefined
  return resolveFocusedPipeIdFromPath(world, entity, path)
}

function resolveFocusedPipeIdFromPath(
  world: RennWorld,
  entity: Entity,
  path: PipeNavPathSegment[],
): string | undefined {
  const stack = getEntityPipeStack(entity)
  let pipeId: string | undefined
  for (const seg of path) {
    if (seg.kind === 'stack') pipeId = stack[seg.index]?.pipeId
    else {
      pipeId = seg.pipeId
      const pipe = pipeId ? world.transformerPipes?.[pipeId] : undefined
      const members = pipe ? normalizePipeMembers(pipe) : []
      const member = members[seg.memberIndex]
      if (member?.kind === 'pipe') pipeId = member.pipeId
    }
  }
  return pipeId
}

/** Create empty pipe and navigate into it. */
export function createEmptyPipe(
  world: RennWorld,
  entityId: string,
  name: string,
  parentPath: PipeNavPathSegment[],
  placement: 'stack_sibling' | 'member_sibling' | 'member_child',
  insertIndex?: number,
): { world: RennWorld; pipeId: string; focusPath: PipeNavPathSegment[] } {
  return createPipeFromStages(world, {
    entityId,
    name,
    stageIds: [],
    placement,
    parentPath,
    insertIndex,
  })
}

export type InsertPipePlacement = {
  parentPath: PipeNavPathSegment[]
  placement: 'stack_sibling' | 'member_sibling' | 'member_child'
  insertIndex?: number
}

/** Create an empty pipe at a tree context position. */
export function insertEmptyPipeAtNode(
  world: RennWorld,
  entityId: string,
  name: string,
  placement: InsertPipePlacement,
): { world: RennWorld; pipeId: string; focusPath: PipeNavPathSegment[] } {
  return createEmptyPipe(
    world,
    entityId,
    name,
    placement.parentPath,
    placement.placement,
    placement.insertIndex,
  )
}

export function deleteStackBinding(
  world: RennWorld,
  entityId: string,
  stackIndex: number,
): RennWorld {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world
  const stack = [...getEntityPipeStack(entity)]
  if (stackIndex < 0 || stackIndex >= stack.length) return world
  const registry = world.transformerPipes ?? {}
  const stageIdsOf = (bindings: TransformerPipeBinding[]) =>
    new Set(bindings.flatMap((b) => flattenPipeStageIds(registry, b.pipeId)))
  const before = stageIdsOf(stack)
  stack.splice(stackIndex, 1)
  // Stages the removed pipe contributed go with it. Without this an emptied stack stops being "piped" and the
  // stages would linger on the entity as ungrouped top-level transformers.
  const stillProvided = stageIdsOf(stack)
  const dropped = new Set([...before].filter((id) => !stillProvided.has(id)))
  let nextWorld = updateEntityStack(world, entityId, stack)
  nextWorld = {
    ...nextWorld,
    entities: nextWorld.entities.map((e) =>
      e.id === entityId ? { ...e, transformers: (e.transformers ?? []).filter((id) => !dropped.has(id)) } : e,
    ),
  }
  nextWorld = applyEntityTransformerSync(nextWorld, entityId)
  return nextWorld
}

export function deletePipeMember(
  world: RennWorld,
  _entityId: string,
  parentPipeId: string,
  memberIndex: number,
): RennWorld {
  const pipe = world.transformerPipes?.[parentPipeId]
  if (!pipe) return world
  const members = [...normalizePipeMembers(pipe)]
  if (memberIndex < 0 || memberIndex >= members.length) return world
  members.splice(memberIndex, 1)
  const nextWorld = updatePipeMembers(world, parentPipeId, members)
  return dropStagesLeftBehind(world, syncAllEntitiesUsingPipes(nextWorld, [parentPipeId]))
}

export function nestStackPipeAsMember(
  world: RennWorld,
  entityId: string,
  stackIndex: number,
  targetParentPipeId: string,
  targetMemberIndex?: number,
): RennWorld {
  const registry = world.transformerPipes ?? {}
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world
  const stack = [...getEntityPipeStack(entity)]
  const binding = stack[stackIndex]
  if (!binding) return world
  if (wouldNestCreateCycle(registry, targetParentPipeId, binding.pipeId)) return world

  stack.splice(stackIndex, 1)
  let nextWorld = updateEntityStack(world, entityId, stack)

  const parent = nextWorld.transformerPipes?.[targetParentPipeId]
  if (!parent) return nextWorld
  const members = [...normalizePipeMembers(parent)]
  const idx = targetMemberIndex ?? members.length
  members.splice(idx, 0, {
    kind: 'pipe',
    pipeId: binding.pipeId,
    enabled: binding.enabled !== false,
  })
  nextWorld = updatePipeMembers(nextWorld, targetParentPipeId, members)
  nextWorld = applyEntityTransformerSync(nextWorld, entityId)
  return nextWorld
}

export function promoteMemberPipeToStack(
  world: RennWorld,
  entityId: string,
  parentPipeId: string,
  memberIndex: number,
  stackIndex?: number,
): RennWorld {
  const pipe = world.transformerPipes?.[parentPipeId]
  if (!pipe) return world
  const members = [...normalizePipeMembers(pipe)]
  const member = members[memberIndex]
  if (!member || member.kind !== 'pipe') return world

  members.splice(memberIndex, 1)
  let nextWorld = updatePipeMembers(world, parentPipeId, members)

  const entity = nextWorld.entities.find((e) => e.id === entityId)
  if (!entity) return nextWorld
  const stack = [...getEntityPipeStack(entity)]
  const idx = stackIndex ?? stack.length
  stack.splice(idx, 0, { pipeId: member.pipeId, enabled: member.enabled !== false })
  nextWorld = updateEntityStack(nextWorld, entityId, stack)
  nextWorld = applyEntityTransformerSync(nextWorld, entityId)
  return nextWorld
}

/** Find each occurrence of a member, including repeated uses of a linked pipe. */
function memberScopePaths(world: RennWorld, entity: Entity, pipeId: string, index: number): string[] {
  const paths: string[] = []
  const registry = world.transformerPipes ?? {}
  function visit(id: string, path: string, ancestors: Set<string>) {
    if (ancestors.has(id)) return
    const pipe = registry[id]
    if (!pipe) return
    const nextAncestors = new Set(ancestors).add(id)
    normalizePipeMembers(pipe).forEach((member, i) => {
      const childPath = `${path}/member:${id}:${i}`
      if (id === pipeId && i === index) paths.push(childPath)
      if (member.kind === 'pipe') visit(member.pipeId, childPath, nextAncestors)
    })
  }
  getEntityPipeStack(entity).forEach((binding, i) => visit(binding.pipeId, `stack:${i}`, new Set()))
  return paths
}

/**
 * Moving between definitions removes the old address before inserting the member.
 * Restore its overrides at the new occurrence, preferring the closest shared ancestor
 * when a linked pipe appears more than once.
 */
function transferMovedMemberScopes(
  before: RennWorld,
  after: RennWorld,
  fromPipeId: string,
  fromIndex: number,
  toPipeId: string,
  toIndex: number,
): RennWorld {
  function sharedDepth(a: string, b: string): number {
    const left = a.split('/').slice(0, -1), right = b.split('/').slice(0, -1)
    let depth = 0
    while (depth < left.length && left[depth] === right[depth]) depth++
    return depth
  }
  return {
    ...after,
    entities: after.entities.map(entity => {
      const oldEntity = before.entities.find(e => e.id === entity.id)
      if (!oldEntity) return entity
      const sources = memberScopePaths(before, oldEntity, fromPipeId, fromIndex)
      const destinations = memberScopePaths(after, entity, toPipeId, toIndex)
      if (!sources.length || !destinations.length) return entity
      const oldStack = getEntityPipeStack(oldEntity)
      const stack = [...getEntityPipeStack(entity)]
      const used = new Set<string>()
      for (const source of sources) {
        const destination = destinations
          .filter(path => !used.has(path))
          .sort((a, b) => sharedDepth(source, b) - sharedDepth(source, a))[0]
        if (!destination) continue
        used.add(destination)
        const sourceBinding = oldStack[Number(source.split('/')[0]!.slice('stack:'.length))]
        const targetIndex = Number(destination.split('/')[0]!.slice('stack:'.length))
        const target = stack[targetIndex]
        if (!sourceBinding || !target) continue
        function transfer<T>(oldValues: Record<string, T> | undefined, current: Record<string, T> | undefined) {
          if (!oldValues) return current
          const result = { ...current }
          for (const [key, value] of Object.entries(oldValues)) {
            if (key === source || key.startsWith(`${source}/`)) result[`${destination}${key.slice(source.length)}`] = value
          }
          return result
        }
        stack[targetIndex] = {
          ...target,
          scopeParams: transfer(sourceBinding.scopeParams, target.scopeParams),
          scopeScheduling: transfer(sourceBinding.scopeScheduling, target.scopeScheduling),
        }
      }
      return withPipeStackBindings(entity, stack)
    }),
  }
}

export function moveMemberStage(
  world: RennWorld,
  _entityId: string,
  fromParentPipeId: string,
  fromIndex: number,
  toParentPipeId: string,
  toIndex: number,
): RennWorld {
  if (fromParentPipeId === toParentPipeId && fromIndex === toIndex) return world

  const fromPipe = world.transformerPipes?.[fromParentPipeId]
  if (!fromPipe || !world.transformerPipes?.[toParentPipeId]) return world
  const fromMembers = [...normalizePipeMembers(fromPipe)]
  const member = fromMembers[fromIndex]
  if (!member || member.kind !== 'stage') return world

  if (fromParentPipeId === toParentPipeId) {
    const index = Math.max(0, Math.min(toIndex > fromIndex ? toIndex - 1 : toIndex, fromMembers.length - 1))
    return reorderPipeMembers(world, fromParentPipeId, fromIndex, index)
  }

  fromMembers.splice(fromIndex, 1)
  let nextWorld = updatePipeMembers(world, fromParentPipeId, fromMembers)

  const toPipe = nextWorld.transformerPipes?.[toParentPipeId]
  if (!toPipe) return nextWorld
  const toMembers = [...normalizePipeMembers(toPipe)]
  let insertIdx = toIndex
  if (fromParentPipeId === toParentPipeId && fromIndex < toIndex) insertIdx -= 1
  insertIdx = Math.max(0, Math.min(insertIdx, toMembers.length))
  toMembers.splice(insertIdx, 0, member)
  nextWorld = updatePipeMembers(nextWorld, toParentPipeId, toMembers)
  nextWorld = transferMovedMemberScopes(world, nextWorld, fromParentPipeId, fromIndex, toParentPipeId, insertIdx)
  return dropStagesLeftBehind(world, syncAllEntitiesUsingPipes(nextWorld, [fromParentPipeId, toParentPipeId]))
}

export function moveMemberPipe(
  world: RennWorld,
  _entityId: string,
  fromParentPipeId: string,
  fromIndex: number,
  toParentPipeId: string,
  toIndex: number,
): RennWorld {
  if (fromParentPipeId === toParentPipeId && fromIndex === toIndex) return world

  const registry = world.transformerPipes ?? {}
  const fromPipe = registry[fromParentPipeId]
  if (!fromPipe || !registry[toParentPipeId]) return world
  const fromMembers = [...normalizePipeMembers(fromPipe)]
  const member = fromMembers[fromIndex]
  if (!member || member.kind !== 'pipe') return world
  if (wouldNestCreateCycle(registry, toParentPipeId, member.pipeId)) return world

  if (fromParentPipeId === toParentPipeId) {
    const index = Math.max(0, Math.min(toIndex > fromIndex ? toIndex - 1 : toIndex, fromMembers.length - 1))
    return reorderPipeMembers(world, fromParentPipeId, fromIndex, index)
  }

  fromMembers.splice(fromIndex, 1)
  let nextWorld = updatePipeMembers(world, fromParentPipeId, fromMembers)

  const toPipe = nextWorld.transformerPipes?.[toParentPipeId]
  if (!toPipe) return nextWorld
  const toMembers = [...normalizePipeMembers(toPipe)]
  let insertIdx = toIndex
  if (fromParentPipeId === toParentPipeId && fromIndex < toIndex) insertIdx -= 1
  insertIdx = Math.max(0, Math.min(insertIdx, toMembers.length))
  toMembers.splice(insertIdx, 0, member)
  nextWorld = updatePipeMembers(nextWorld, toParentPipeId, toMembers)
  nextWorld = transferMovedMemberScopes(world, nextWorld, fromParentPipeId, fromIndex, toParentPipeId, insertIdx)
  return dropStagesLeftBehind(world, syncAllEntitiesUsingPipes(nextWorld, [fromParentPipeId, toParentPipeId]))
}


/** Remove a top-level stage from the entity (and from the registry when nothing else uses it). */
export function deleteTopLevelStage(world: RennWorld, entityId: string, stageId: string): RennWorld {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return world
  // without a pipe stack every stage on the entity is a top-level stage
  const top = getEntityPipeStack(entity).length === 0 ? (entity.transformers ?? []) : topLevelStageIds(world, entity)
  if (!top.includes(stageId)) return world
  return setTopLevelStageIds(world, entityId, top.filter((id) => id !== stageId))
}

/** Take a stage out of its pipe and put it directly on this entity (other entities using the pipe lose it). */
export function moveMemberStageToTopLevel(
  world: RennWorld,
  entityId: string,
  parentPipeId: string,
  memberIndex: number,
): RennWorld {
  const pipe = world.transformerPipes?.[parentPipeId]
  const entity = world.entities.find((e) => e.id === entityId)
  if (!pipe || !entity) return world
  const members = [...normalizePipeMembers(pipe)]
  const member = members[memberIndex]
  if (!member || member.kind !== 'stage') return world
  members.splice(memberIndex, 1)
  let nextWorld = updatePipeMembers(world, parentPipeId, members)
  nextWorld = dropStagesLeftBehind(world, syncAllEntitiesUsingPipes(nextWorld, [parentPipeId]))
  const fresh = nextWorld.entities.find((e) => e.id === entityId)!
  return setTopLevelStageIds(nextWorld, entityId, [...topLevelStageIds(nextWorld, fresh), member.stageId])
}

/** Move a top-level stage into a pipe (appended, or at `index`). */
export function moveTopLevelStageIntoPipe(
  world: RennWorld,
  entityId: string,
  stageId: string,
  targetPipeId: string,
  index?: number,
): RennWorld {
  const pipe = world.transformerPipes?.[targetPipeId]
  const entity = world.entities.find((e) => e.id === entityId)
  if (!pipe || !entity || !topLevelStageIds(world, entity).includes(stageId)) return world
  const members = [...normalizePipeMembers(pipe)]
  members.splice(index ?? members.length, 0, { kind: 'stage', stageId })
  let nextWorld = updatePipeMembers(world, targetPipeId, members)
  const top = topLevelStageIds(nextWorld, nextWorld.entities.find((e) => e.id === entityId)!)
  nextWorld = setTopLevelStageIds(nextWorld, entityId, top.filter((id) => id !== stageId))
  return syncAllEntitiesUsingPipes(nextWorld, [targetPipeId])
}

/**
 * Wrap everything the entity has (its pipes and its top-level stages) in one new pipe.
 * Existing stack pipes become nested members; their binding params move to the matching nested scope.
 */
export function wrapEverythingIntoPipe(
  world: RennWorld,
  entityId: string,
  name: string,
): { world: RennWorld; pipeId: string } {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity) return { world, pipeId: '' }
  const stack = getEntityPipeStack(entity)
  if (stack.length === 0) {
    return (entity.transformers ?? []).length === 0 ?
        { world, pipeId: '' }
      : wrapEntityStagesIntoPipe(world, entityId, name, 'linked')
  }
  const top = topLevelStageIds(world, entity)

  const taken = new Set(Object.keys(world.transformerPipes ?? {}))
  const pipeId = allocatePipeId(name, taken)
  const members: TransformerPipeMember[] = [
    ...stack.map((b) => ({ kind: 'pipe' as const, pipeId: b.pipeId, enabled: b.enabled !== false })),
    ...top.map((stageId) => ({ kind: 'stage' as const, stageId })),
  ]

  // old `stack:k[/rest]` scopes become `stack:0/member:<new>:k[/rest]`; the old root params apply to that member scope
  const scopeParams: Record<string, Record<string, unknown>> = {}
  const scopeScheduling: NonNullable<TransformerPipeBinding['scopeScheduling']> = {}
  stack.forEach((b, k) => {
    const childRoot = `stack:0/member:${pipeId}:${k}`
    const rootParams = { ...(b.params ?? {}), ...(b.scopeParams?.[`stack:${k}`] ?? {}) }
    if (Object.keys(rootParams).length > 0) scopeParams[childRoot] = rootParams
    const rootScheduling = { ...b.scheduling, ...b.scopeScheduling?.[`stack:${k}`] }
    if (Object.keys(rootScheduling).length > 0) scopeScheduling[childRoot] = rootScheduling
    for (const [key, value] of Object.entries(b.scopeScheduling ?? {})) {
      if (key.startsWith(`stack:${k}/`)) scopeScheduling[`${childRoot}${key.slice(`stack:${k}`.length)}`] = value
    }
    for (const [key, value] of Object.entries(b.scopeParams ?? {})) {
      if (key === `stack:${k}`) continue
      if (key.startsWith(`stack:${k}/`)) scopeParams[`${childRoot}${key.slice(`stack:${k}`.length)}`] = value
    }
  })

  const newPipe: TransformerPipe = {
    id: pipeId,
    name: name.trim() || pipeId,
    stageIds: top,
    stages: [],
    members,
    createdAt: Date.now(),
  }
  const nextWorld: RennWorld = {
    ...world,
    transformerPipes: { ...(world.transformerPipes ?? {}), [pipeId]: newPipe },
    entities: world.entities.map((e) =>
      e.id === entityId ?
        withPipeStackBindings(e, [
          { pipeId, enabled: true, ...(Object.keys(scopeParams).length > 0 ? { scopeParams } : {}), ...(Object.keys(scopeScheduling).length > 0 ? { scopeScheduling } : {}) },
        ])
      : e,
    ),
  }
  return { world: applyEntityTransformerSync(nextWorld, entityId), pipeId }
}
