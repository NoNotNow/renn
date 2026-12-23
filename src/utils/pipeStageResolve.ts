import type {
  TransformerConfig,
  TransformerPipe,
  TransformerPipeBinding,
  TransformerPipeMember,
  TransformerScheduling,
} from '@/types/transformer'
import type { PipeNavPathSegment } from '@/types/pipeNav'
import type { Entity, RennWorld } from '@/types/world'
import {
  flattenPipeMembers,
  getEntityPipeStack,
  normalizePipeMembers,
  TransformerPipeCycleError,
} from '@/utils/transformerPipeResolve'
import {
  localScopeLayer,
  mergeParamScopeLayers,
  pipeScopeKeyFromPath,
  type ParamLayer,
} from '@/utils/paramScopes'

import {
  mergeScheduling, resolveScopeScheduling, resolveTransformerScheduling, schedulingFromParams,
} from '@/utils/transformerScheduling'

export { isStackRootScopePath, pipeScopeKeyFromPath } from '@/utils/paramScopes'

function isMemberEnabled(member: TransformerPipeMember): boolean {
  return member.enabled !== false
}

function isBindingEnabled(binding: TransformerPipeBinding): boolean {
  return binding.enabled !== false
}

/** Stack index from a pipe-nav path (first `stack` segment). */
export function stackIndexFromScopePath(path: PipeNavPathSegment[]): number | undefined {
  const stackSeg = path.find((seg) => seg.kind === 'stack')
  return stackSeg?.kind === 'stack' ? stackSeg.index : undefined
}

type StageRuntimeContext = {
  /** Pipe binding params for this stage (nested scope layers within the same binding only). */
  mergedParams: Record<string, unknown>
  /** The named layers `mergedParams` was merged from, lowest first (stage, binding, scopes, member). */
  layers: ParamLayer[]
  /** False when any ancestor pipe scope or the stage member is disabled. */
  effectivelyEnabled: boolean
  scheduling: TransformerScheduling
  frameworkScheduling?: TransformerScheduling
}

/**
 * One entity's resolved pipe-tree walk: merged params and the enable cascade, queried by
 * flat index, stage id, or nav scope path. Build once per (world, entity) and reuse —
 * every query is a map lookup, never another walk.
 */
export interface EntityStageRuntime {
  /** False when any ancestor pipe scope in `path` is disabled. */
  isScopeEnabled(path: PipeNavPathSegment[]): boolean
  /** Enable cascade for a stage at its index in `entity.transformers`. */
  isStageEnabledAt(flatIndex: number): boolean
  /** Three-scope merged runtime params for a stage index, or `undefined` when unknown. */
  mergedParamsAt(flatIndex: number): Record<string, unknown> | undefined
  schedulingAt(flatIndex: number): TransformerScheduling | undefined
  /** The named layers behind `mergedParamsAt` (lowest first), or `undefined` when unknown. */
  paramLayersAt(flatIndex: number): ParamLayer[] | undefined
  /** Layers of the stage member at `memberPath` (`[...pipeScopePath, {member, pipeId, memberIndex}]`). */
  paramLayersForMember(memberPath: PipeNavPathSegment[]): ParamLayer[] | undefined
  /** Ids to write back to `entity.transformers`: all stages when flat, enabled flatten when piped. */
  syncedStageIds(): string[]
  /** Flat stage index range [start, end) a pipe scope contributes (enabled stages), or undefined. */
  flatRangeForScope(path: PipeNavPathSegment[]): [number, number] | undefined
  /** Merged runtime configs for the transformer chain (enabled stages only). */
  runtimeConfigs(): TransformerConfig[] | null
}

function stageLayer(config: TransformerConfig | undefined): ParamLayer {
  return { kind: 'stage', label: config?.name ?? 'stage', scopeKey: '', path: [], params: config?.params ?? {} }
}

/** THE param merge: stage params < binding < nested scopes < stage member scope. Runtime and UI both read it. */
function mergeLayers(layers: ParamLayer[]): Record<string, unknown> {
  return mergeParamScopeLayers(layers.map((l) => l.params))
}

type WalkState = {
  world: RennWorld
  entity: Entity
  registry: Record<string, TransformerPipe>
  worldTransformers: Record<string, TransformerConfig>
  paramLayers: ParamLayer[]
  /** Layers per stage member, keyed by the member's scope key. */
  memberLayers?: Map<string, ParamLayer[]>
  scopeEffectiveEnabled: Map<string, boolean>
  /** Aligns with indices in `entity.transformers` after pipe sync. */
  stageContext: Map<number, StageRuntimeContext>
  flatEnabledStageIds: string[]
  flatIndexCounter: { current: number }
  /** Flat stage index range [start, end) contributed by each pipe scope (for pipe-level trace). */
  scopeFlatRange?: Map<string, [number, number]>
}

function visitMembers(
  pipe: TransformerPipe,
  binding: TransformerPipeBinding,
  stackPath: PipeNavPathSegment[],
  state: WalkState,
  ancestorPipeEnabled: boolean,
  visited: Set<string>,
): void {
  if (visited.has(pipe.id)) throw new TransformerPipeCycleError(pipe.id)
  visited.add(pipe.id)

  const scopeKey = pipeScopeKeyFromPath(stackPath)
  const scopeEnabled = ancestorPipeEnabled
  if (!state.scopeEffectiveEnabled.has(scopeKey)) {
    state.scopeEffectiveEnabled.set(scopeKey, scopeEnabled)
  }

  const layersWithPipe = [...state.paramLayers, localScopeLayer(binding, stackPath, pipe.name || pipe.id)]
  const rangeStart = state.flatIndexCounter.current

  const members = normalizePipeMembers(pipe)
  for (let memberIndex = 0; memberIndex < members.length; memberIndex++) {
    const member = members[memberIndex]!
    const memberEnabled = scopeEnabled && isMemberEnabled(member)

    if (member.kind === 'stage') {
      const stageConfig = state.worldTransformers[member.stageId]
      const stageMemberEnabled = memberEnabled && (stageConfig?.enabled !== false)
      if (stageMemberEnabled) {
        const flatIndex = state.flatIndexCounter.current
        // a stage member may carry its own scope (`<pipe scope>/member:<pipeId>:<memberIndex>`), e.g. `tickEvery` for one stage
        const memberPath: PipeNavPathSegment[] = [...stackPath, { kind: 'member', pipeId: pipe.id, memberIndex }]
        const layers = [
          stageLayer(stageConfig),
          ...layersWithPipe,
          localScopeLayer(binding, memberPath, stageConfig?.name || member.stageId, 'member'),
        ]
        state.memberLayers?.set(pipeScopeKeyFromPath(memberPath), layers)
        const cadence = resolveScopeScheduling(state.world, state.entity, memberPath)
        state.stageContext.set(flatIndex, {
          mergedParams: mergeLayers(layers),
          layers,
          effectivelyEnabled: true,
          scheduling: cadence.effective,
          frameworkScheduling: cadence.framework,
        })
        state.flatEnabledStageIds.push(member.stageId)
        state.flatIndexCounter.current += 1
      }
      continue
    }

    const child = state.registry[member.pipeId]
    if (!child) continue
    const childPath: PipeNavPathSegment[] = [
      ...stackPath,
      { kind: 'member', pipeId: pipe.id, memberIndex },
    ]
    const childScopeKey = pipeScopeKeyFromPath(childPath)
    state.scopeEffectiveEnabled.set(childScopeKey, memberEnabled)

    visitMembers(
      child,
      binding,
      childPath,
      {
        ...state,
        // the child visit adds its own scope layer on top of these
        paramLayers: layersWithPipe,
      },
      memberEnabled,
      visited,
    )
  }
  state.scopeFlatRange?.set(scopeKey, [rangeStart, state.flatIndexCounter.current])
}

function walkCopyBindingStages(
  binding: TransformerPipeBinding,
  stackPath: PipeNavPathSegment[],
  worldTransformers: Record<string, TransformerConfig>,
  state: Pick<WalkState, 'world' | 'entity' | 'stageContext' | 'flatEnabledStageIds' | 'flatIndexCounter'>,
  scopeEffectiveEnabled: Map<string, boolean>,
): void {
  const scopeKey = pipeScopeKeyFromPath(stackPath)
  scopeEffectiveEnabled.set(scopeKey, true)
  const bindingLayer = localScopeLayer(binding, stackPath, binding.pipeId)
  for (const stageId of binding.localStageIds ?? []) {
    const config = worldTransformers[stageId]
    if (config?.enabled === false) continue
    const flatIndex = state.flatIndexCounter.current
    const layers = [stageLayer(config), bindingLayer]
    const explicit = mergeScheduling(state.world.transformerPipes?.[binding.pipeId]?.scheduling,
      binding.scheduling, binding.scopeScheduling?.[scopeKey], config?.scheduling)
    const cadence = mergeScheduling(config?.type === 'custom' ? schedulingFromParams(mergeLayers(layers)) : undefined, explicit)
    state.stageContext.set(flatIndex, {
      mergedParams: mergeLayers(layers),
      layers,
      effectivelyEnabled: true,
      scheduling: cadence,
      ...(Object.keys(explicit).length ? { frameworkScheduling: cadence } : {}),
    })
    state.flatEnabledStageIds.push(stageId)
    state.flatIndexCounter.current += 1
  }
}

/**
 * Every stage id the entity's pipe stack accounts for (all members of every bound pipe, enabled or not).
 * Cycles / missing pipes contribute nothing.
 */
export function stackStageIds(world: RennWorld, entity: Entity): Set<string> {
  const registry = world.transformerPipes ?? {}
  const ids = new Set<string>()
  for (const binding of getEntityPipeStack(entity)) {
    for (const id of binding.localStageIds ?? []) ids.add(id)
    try {
      for (const id of flattenPipeMembers(registry[binding.pipeId] ?? ({ id: '', name: '', stageIds: [], stages: [] } as TransformerPipe), registry)) ids.add(id)
    } catch {
      /* cycle: ignore */
    }
  }
  return ids
}

/**
 * Stages that sit directly on the entity next to its pipe stack (no pipe around them).
 * Empty for entities without a stack: there every stage is on the entity anyway.
 */
export function topLevelStageIds(world: RennWorld, entity: Entity): string[] {
  if (getEntityPipeStack(entity).length === 0) return []
  const inStack = stackStageIds(world, entity)
  return (entity.transformers ?? []).filter((id) => !inStack.has(id))
}

type StageRuntimeWalk = {
  stageContext: Map<number, StageRuntimeContext>
  scopeEffectiveEnabled: Map<string, boolean>
  flatEnabledStageIds: string[]
  scopeFlatRange: Map<string, [number, number]>
  memberLayers: Map<string, ParamLayer[]>
}

/**
 * Walk the entity pipe tree and collect per-stage merged params + effective enabled flags.
 * Disabled ancestor pipes cascade: descendants are effectively disabled and omitted from flatten.
 */
function walkEntityStageRuntime(world: RennWorld, entity: Entity): StageRuntimeWalk {
  const registry = world.transformerPipes ?? {}
  const worldTransformers = world.transformers ?? {}
  const stack = getEntityPipeStack(entity)
  const stageContext = new Map<number, StageRuntimeContext>()
  const scopeEffectiveEnabled = new Map<string, boolean>()
  const flatEnabledStageIds: string[] = []
  const scopeFlatRange = new Map<string, [number, number]>()
  const memberLayers = new Map<string, ParamLayer[]>()

  if (stack.length === 0) {
    for (let flatIndex = 0; flatIndex < (entity.transformers ?? []).length; flatIndex++) {
      const stageId = entity.transformers![flatIndex]!
      const config = worldTransformers[stageId]
      stageContext.set(flatIndex, {
        mergedParams: { ...(config?.params ?? {}) },
        layers: [stageLayer(config)],
        effectivelyEnabled: config?.enabled !== false,
        scheduling: resolveTransformerScheduling(config),
      ...(config?.scheduling && Object.keys(config.scheduling).length ? { frameworkScheduling: resolveTransformerScheduling(config) } : {}),
      })
    }
    const enabledIds = [...(entity.transformers ?? [])].filter(
      (_, flatIndex) => stageContext.get(flatIndex)?.effectivelyEnabled,
    )
    return { stageContext, scopeEffectiveEnabled, flatEnabledStageIds: enabledIds, scopeFlatRange, memberLayers }
  }

  for (let stackIndex = 0; stackIndex < stack.length; stackIndex++) {
    const binding = stack[stackIndex]!
    const stackPath: PipeNavPathSegment[] = [{ kind: 'stack', index: stackIndex }]
    const stackEnabled = isBindingEnabled(binding)
    scopeEffectiveEnabled.set(pipeScopeKeyFromPath(stackPath), stackEnabled)

    const pipe = registry[binding.pipeId]
    if (!pipe) continue

    const walkBase: WalkState = {
      world, entity,
      registry,
      worldTransformers,
      paramLayers: [],
      scopeEffectiveEnabled,
      stageContext,
      flatEnabledStageIds,
      flatIndexCounter: { current: flatEnabledStageIds.length },
      scopeFlatRange,
      memberLayers,
    }

    if (!stackEnabled) {
      visitMembers(pipe, binding, stackPath, walkBase, false, new Set())
      continue
    }

    if (binding.mode === 'copy' && binding.localStageIds?.length) {
      walkCopyBindingStages(
        binding,
        stackPath,
        worldTransformers,
        walkBase,
        scopeEffectiveEnabled,
      )
      continue
    }

    visitMembers(pipe, binding, stackPath, walkBase, true, new Set())
  }

  // Top-level stages follow the stack's stages (disabled ones stay in the list, like in flat mode).
  for (const stageId of topLevelStageIds(world, entity)) {
    const config = worldTransformers[stageId]
    const flatIndex = flatEnabledStageIds.length
    stageContext.set(flatIndex, {
      mergedParams: { ...(config?.params ?? {}) },
      layers: [stageLayer(config)],
      effectivelyEnabled: config?.enabled !== false,
      scheduling: resolveTransformerScheduling(config),
      ...(config?.scheduling && Object.keys(config.scheduling).length ? { frameworkScheduling: resolveTransformerScheduling(config) } : {}),
    })
    flatEnabledStageIds.push(stageId)
  }

  // `entity.transformers` is not guaranteed to be in walk order (stack stages first, then top-level stages): an entity
  // saved with a top-level stage in front of the pipe has [stage, ...pipeStages, stage]. Index-pairing would hand
  // each stage the merged params of a different one (the wanderer got the autopilot's params, the last pipe stage
  // got the wanderer's). Re-key the contexts by stage id into the entity's own order.
  const entityIds = entity.transformers ?? []
  const sameOrder = entityIds.length === flatEnabledStageIds.length && entityIds.every((id, i) => id === flatEnabledStageIds[i])
  if (!sameOrder && entityIds.length > 0) {
    const used = new Set<number>()
    const remapped = new Map<number, StageRuntimeContext>()
    entityIds.forEach((id, entityIndex) => {
      for (let j = 0; j < flatEnabledStageIds.length; j++) {
        if (used.has(j) || flatEnabledStageIds[j] !== id) continue
        used.add(j)
        const ctx = stageContext.get(j)
        if (ctx) remapped.set(entityIndex, ctx)
        break
      }
    })
    return { stageContext: remapped, scopeEffectiveEnabled, flatEnabledStageIds, scopeFlatRange, memberLayers }
  }

  return { stageContext, scopeEffectiveEnabled, flatEnabledStageIds, scopeFlatRange, memberLayers }
}

/** Start index in `entity.transformers` for stages contributed by one stack binding. */
export function flatIndexOffsetForStackBinding(
  world: RennWorld,
  entity: Entity,
  stackIndex: number,
): number {
  const stack = getEntityPipeStack(entity)
  const registry = world.transformerPipes ?? {}
  let offset = 0
  for (let i = 0; i < stackIndex; i++) {
    const binding = stack[i]
    if (!binding || binding.enabled === false) continue
    if (binding.mode === 'copy' && binding.localStageIds?.length) {
      offset += binding.localStageIds.length
      continue
    }
    const pipe = registry[binding.pipeId]
    if (pipe) offset += flattenPipeMembers(pipe, registry).length
  }
  return offset
}

/**
 * Resolve one entity's stage runtime: merged params plus the enable cascade, as a queryable
 * snapshot. Callers that need more than one answer (UI rows, chain build) must hold the
 * snapshot rather than call this per question — the walk is O(pipes × depth).
 */
export function resolveEntityStageRuntime(world: RennWorld, entity: Entity): EntityStageRuntime {
  const walk = walkEntityStageRuntime(world, entity)
  const isPiped = getEntityPipeStack(entity).length > 0

  return {
    isScopeEnabled: (path) => walk.scopeEffectiveEnabled.get(pipeScopeKeyFromPath(path)) ?? true,
    flatRangeForScope: (path) => walk.scopeFlatRange.get(pipeScopeKeyFromPath(path)),
    isStageEnabledAt: (flatIndex) => walk.stageContext.get(flatIndex)?.effectivelyEnabled ?? true,
    mergedParamsAt: (flatIndex) => walk.stageContext.get(flatIndex)?.mergedParams,
    schedulingAt: (flatIndex) => walk.stageContext.get(flatIndex)?.scheduling,
    paramLayersAt: (flatIndex) => walk.stageContext.get(flatIndex)?.layers,
    paramLayersForMember: (memberPath) => walk.memberLayers.get(pipeScopeKeyFromPath(memberPath)),
    syncedStageIds: () =>
      isPiped ? walk.flatEnabledStageIds : [...(entity.transformers ?? [])],
    runtimeConfigs: () => {
      const stageIds = entity.transformers
      if (!stageIds?.length) return null
      const configs: TransformerConfig[] = []
      for (let flatIndex = 0; flatIndex < stageIds.length; flatIndex++) {
        const base = world.transformers?.[stageIds[flatIndex]!]
        if (!base) continue
        const ctx = walk.stageContext.get(flatIndex)
        if (!ctx?.effectivelyEnabled) continue
        const { scheduling: _localSchedule, ...baseFields } = base
        configs.push({
          ...baseFields,
          params: ctx.mergedParams,
          ...(ctx.frameworkScheduling ? { scheduling: ctx.frameworkScheduling } : {}),
          enabled: base.enabled !== false,
        })
      }
      return configs.length > 0 ? configs : null
    },
  }
}

/** Merged runtime configs for live `syncEntityTransformers` (enabled stages only). */
export function resolveMergedTransformerConfigsForEntitySync(
  world: RennWorld,
  entityId: string,
): TransformerConfig[] | undefined {
  const entity = world.entities.find((e) => e.id === entityId)
  if (!entity?.transformers?.length) return undefined
  return resolveEntityStageRuntime(world, entity).runtimeConfigs() ?? undefined
}
