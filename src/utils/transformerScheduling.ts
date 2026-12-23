import type { TransformerConfig, TransformerPipeBinding, TransformerScheduling } from '@/types/transformer'
import type { Entity, RennWorld } from '@/types/world'
import type { PipeNavPathSegment } from '@/types/pipeNav'
import { isStackRootScopePath, pipeScopeKeyFromPath, resolveLocalScopeParams } from '@/utils/paramScopes'
import { getEntityPipeStack, normalizePipeMembers, withPipeStackBindings } from '@/utils/transformerPipeResolve'

export const SCHEDULING_KEYS = ['tickEvery', 'tickEveryFrame', 'tickMaxDt'] as const

/** Legacy engine keys once lived in custom-script params. Normalize them without mutating saved worlds. */
export function schedulingFromParams(params?: Record<string, unknown>): TransformerScheduling {
  const schedule: TransformerScheduling = {}
  for (const key of SCHEDULING_KEYS) {
    if (params?.[key] === undefined || params[key] === null) continue
    const value = Number(params[key])
    if (!Number.isFinite(value)) continue
    schedule[key] = key === 'tickMaxDt' ? Math.max(0, value) : Math.max(key === 'tickEvery' ? 1 : 0, Math.floor(value))
  }
  return schedule
}

/** A scheduling edit must remove migrated legacy keys at the same address. */
export function stripSchedulingParams(params?: Record<string, unknown>): Record<string, unknown> {
  const result = { ...params }
  for (const key of SCHEDULING_KEYS) delete result[key]
  return result
}

/** Later explicit values override each field. Omitted values inherit. */
export function mergeScheduling(...layers: (TransformerScheduling | undefined)[]): TransformerScheduling {
  const result: TransformerScheduling = {}
  for (const layer of layers) for (const key of SCHEDULING_KEYS) {
    if (layer?.[key] !== undefined) result[key] = layer[key]
  }
  return result
}

/** Legacy parameters only ever affected custom stages; new scheduling covers all types. */
export function resolveTransformerScheduling(config?: TransformerConfig): TransformerScheduling {
  return mergeScheduling(config?.type === 'custom' ? schedulingFromParams(config.params) : undefined, config?.scheduling)
}

function explicitScopeScheduling(binding: TransformerPipeBinding, path: PipeNavPathSegment[]): TransformerScheduling {
  const scope = binding.scopeScheduling?.[pipeScopeKeyFromPath(path)]
  return isStackRootScopePath(path) ? mergeScheduling(binding.scheduling, scope) : mergeScheduling(scope)
}

export interface ResolvedScopeScheduling {
  /** Per-entity value at this node (legacy keys are shown when not migrated). */
  local: TransformerScheduling
  /** Value before the local instance override, including shared node defaults. */
  inherited: TransformerScheduling
  /** Framework runtime cadence including local overrides. */
  effective: TransformerScheduling
  /** Present only when an explicit framework setting exists; includes legacy fallback. */
  framework?: TransformerScheduling
}

/** Resolve a pipe or stage-member occurrence. Shared defaults and per-entity overrides
 * are visited from root to leaf, independently of user-param merge. Explicit framework
 * scheduling always wins over legacy parameters, even when the latter are on descendants. */
export function resolveScopeScheduling(world: RennWorld, entity: Entity, path: PipeNavPathSegment[]): ResolvedScopeScheduling {
  const root = path[0]
  const binding = root?.kind === 'stack' ? getEntityPipeStack(entity)[root.index] : undefined
  if (!binding) return { local: {}, inherited: {}, effective: {} }
  const registry = world.transformerPipes ?? {}
  let pipe = registry[binding.pipeId]
  let legacy: TransformerScheduling = {}
  let explicit: TransformerScheduling = {}
  let localLegacy: TransformerScheduling = {}
  let localExplicit: TransformerScheduling = {}
  let leafType: string | undefined
  let inheritedLegacy: TransformerScheduling = {}
  let inheritedExplicit: TransformerScheduling = {}
  for (let depth = 1; depth <= path.length; depth++) {
    const segment = path[depth - 1]!
    const scopePath = path.slice(0, depth)
    if (segment.kind === 'stack') {
      explicit = mergeScheduling(explicit, pipe?.scheduling)
    } else {
      if (!pipe || segment.pipeId !== pipe.id) break
      const member = normalizePipeMembers(pipe)[segment.memberIndex]
      if (!member) break
      if (member.kind === 'stage') {
        const config = world.transformers?.[member.stageId]
        leafType = config?.type
        // The legacy stage layer has always had lower precedence than every enclosing scope.
        legacy = mergeScheduling(schedulingFromParams(config?.params), legacy)
        explicit = mergeScheduling(explicit, config?.scheduling, member.scheduling)
      } else {
        pipe = registry[member.pipeId]
        explicit = mergeScheduling(explicit, pipe?.scheduling, member.scheduling)
      }
    }
    localLegacy = schedulingFromParams(resolveLocalScopeParams(binding, scopePath))
    localExplicit = explicitScopeScheduling(binding, scopePath)
    inheritedLegacy = legacy
    inheritedExplicit = explicit
    legacy = mergeScheduling(legacy, localLegacy)
    explicit = mergeScheduling(explicit, localExplicit)
  }
  // Pipeline nodes show legacy values for custom descendants, but built-in stage leaves must not inherit them.
  const legacyApplicable = leafType === undefined || leafType === 'custom'
  const visibleLocalLegacy = legacyApplicable ? { ...localLegacy } : {}
  for (const key of SCHEDULING_KEYS) if (inheritedExplicit[key] !== undefined) delete visibleLocalLegacy[key]
  const local = mergeScheduling(visibleLocalLegacy, localExplicit)
  const inherited = mergeScheduling(legacyApplicable ? inheritedLegacy : undefined, inheritedExplicit)
  const effective = mergeScheduling(legacyApplicable ? legacy : undefined, explicit)
  return { local, inherited, effective, ...(Object.keys(explicit).length ? { framework: effective } : {}) }
}

/** Edit a node's local cadence and clear its former mixed-in engine keys, so a reset really inherits. */
export function patchScopeScheduling(entity: Entity, path: PipeNavPathSegment[], scheduling: TransformerScheduling): Entity {
  const root = path[0]
  if (root?.kind !== 'stack') return entity
  const stack = [...getEntityPipeStack(entity)]
  const binding = stack[root.index]
  if (!binding) return entity
  const key = pipeScopeKeyFromPath(path)
  const scopeScheduling = { ...binding.scopeScheduling }
  const scopeParams = { ...binding.scopeParams }
  const next = { ...binding }
  if (isStackRootScopePath(path)) {
    next.params = binding.params ? stripSchedulingParams(binding.params) : undefined
    delete scopeScheduling[key]
    if (Object.keys(scheduling).length) next.scheduling = scheduling
    else delete next.scheduling
  } else {
    if (Object.keys(scheduling).length) scopeScheduling[key] = scheduling
    else delete scopeScheduling[key]
  }
  if (scopeParams[key]) scopeParams[key] = stripSchedulingParams(scopeParams[key])
  next.scopeParams = Object.keys(scopeParams).length ? scopeParams : undefined
  next.scopeScheduling = Object.keys(scopeScheduling).length ? scopeScheduling : undefined
  stack[root.index] = next
  return withPipeStackBindings(entity, stack)
}
