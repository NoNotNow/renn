import type { TransformerPipeBinding, TransformerPipeMember } from '@/types/transformer'
import type { RennWorld } from '@/types/world'
import { getEntityPipeStack } from '@/utils/transformerPipeResolve'

/** Scope keys are persisted addresses. Rewrite both parameter and scheduling maps in one place. */
export function remapBindingScopes(binding: TransformerPipeBinding, keyFor: (key: string) => string | undefined): TransformerPipeBinding {
  function map<T>(values: Record<string, T> | undefined): Record<string, T> | undefined {
    if (!values) return values
    let changed = false
    const result: Record<string, T> = {}
    for (const [key, value] of Object.entries(values)) {
      const next = keyFor(key)
      if (next !== key) changed = true
      if (next !== undefined) result[next] = value
    }
    return changed ? result : values
  }
  const scopeParams = map(binding.scopeParams)
  const scopeScheduling = map(binding.scopeScheduling)
  return scopeParams === binding.scopeParams && scopeScheduling === binding.scopeScheduling
    ? binding : { ...binding, scopeParams, scopeScheduling }
}

/** A binding's indexed paths must follow it when stack entries move. */
export function remapBindingStackIndex(binding: TransformerPipeBinding, index: number): TransformerPipeBinding {
  return remapBindingScopes(binding, key => key.replace(/^stack:\d+(?=\/|$)/, `stack:${index}`))
}

function sameMember(a: TransformerPipeMember, b: TransformerPipeMember): boolean {
  return a.kind === 'stage' ? b.kind === 'stage' && a.stageId === b.stageId : b.kind === 'pipe' && a.pipeId === b.pipeId
}

/** Map old member indices to retained/new indices. Prefer identity to distinguish repeated shared nodes. */
export function memberIndexRemap(before: TransformerPipeMember[], after: TransformerPipeMember[]): Map<number, number> {
  const result = new Map<number, number>()
  const seen = new Set<number>()
  for (const byIdentity of [true, false]) {
    before.forEach((member, oldIdx) => {
      if (result.has(oldIdx)) return
      const newIdx = after.findIndex((candidate, i) => !seen.has(i) && (byIdentity ? candidate === member : sameMember(candidate, member)))
      if (newIdx < 0) return
      result.set(oldIdx, newIdx)
      seen.add(newIdx)
    })
  }
  return result
}

/** A rearranged or deleted pipe member must not hand its overrides to its new index's occupant. */
export function remapPipeMemberScopes(world: RennWorld, pipeId: string, before: TransformerPipeMember[], after: TransformerPipeMember[]): RennWorld {
  const indexMap = memberIndexRemap(before, after)
  if (before.length === after.length && before.every((_, i) => indexMap.get(i) === i)) return world
  const prefix = `member:${pipeId}:`
  let changed = false
  const entities = world.entities.map(entity => {
    const stack = getEntityPipeStack(entity)
    let entityChanged = false
    const nextStack = stack.map(binding => {
      const next = remapBindingScopes(binding, key => {
        const segments = key.split('/')
        for (let i = 0; i < segments.length; i++) {
          if (!segments[i]?.startsWith(prefix)) continue
          const index = Number(segments[i]!.slice(prefix.length))
          const to = indexMap.get(index)
          if (to === undefined) return undefined
          segments[i] = `${prefix}${to}`
        }
        return segments.join('/')
      })
      if (binding !== next) entityChanged = true
      return next
    })
    if (!entityChanged) return entity
    changed = true
    return { ...entity, transformerPipeStack: nextStack }
  })
  return changed ? { ...world, entities } : world
}
