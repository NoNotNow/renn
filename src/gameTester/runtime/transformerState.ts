import type { CustomTransformerRuntimeState } from '@/transformers/customCodeTransformer'
import type { Transformer } from '@/types/transformer'

interface TransformerSource {
  get(id: string): { transformerChain: { getInConfigOrder(): readonly Transformer[] } | null } | undefined
}
interface StatefulTransformer extends Transformer {
  captureRuntimeState(): CustomTransformerRuntimeState | null
  restoreRuntimeState(state: CustomTransformerRuntimeState): boolean
}
function isStateful(transformer: Transformer): transformer is StatefulTransformer {
  const candidate = transformer as Partial<StatefulTransformer>
  return typeof candidate.captureRuntimeState === 'function' && typeof candidate.restoreRuntimeState === 'function'
}

export interface GameTesterTransformerState {
  entityId: string
  stackIndex: number
  type: string
  enabled: boolean
  custom: CustomTransformerRuntimeState | null
}

/** Record stages in document order so equal-priority stages remain distinguishable. */
export function captureGameTesterTransformerState(registry: TransformerSource, ids: Iterable<string>): {
  states: GameTesterTransformerState[]; unsupported: string[]
} {
  const states: GameTesterTransformerState[] = []
  const unsupported: string[] = []
  for (const entityId of ids) {
    const stages = registry.get(entityId)?.transformerChain?.getInConfigOrder() ?? []
    stages.forEach((stage, stackIndex) => {
      const custom = isStateful(stage) ? stage.captureRuntimeState() : null
      if (isStateful(stage) && !custom) unsupported.push(`Transformer ${entityId}/${stackIndex} enthält nicht serialisierbaren Zustand.`)
      else if (!isStateful(stage) && stage.enabled) unsupported.push(`Interner Zustand von ${stage.type} (${entityId}/${stackIndex}) wird nicht erfasst.`)
      states.push({ entityId, stackIndex, type: stage.type, enabled: stage.enabled, custom })
    })
  }
  return { states, unsupported }
}

export function restoreGameTesterTransformerState(registry: TransformerSource, states: GameTesterTransformerState[]): string[] {
  const warnings: string[] = []
  for (const state of states) {
    const stage = registry.get(state.entityId)?.transformerChain?.getInConfigOrder()[state.stackIndex]
    if (!stage || stage.type !== state.type) {
      warnings.push(`Transformer ${state.entityId}/${state.stackIndex} fehlt oder hat einen anderen Typ.`)
      continue
    }
    if (state.custom && (!isStateful(stage) || !stage.restoreRuntimeState(state.custom))) {
      warnings.push(`Transformer ${state.entityId}/${state.stackIndex} konnte nicht wiederhergestellt werden.`)
      continue
    }
    stage.enabled = state.enabled
  }
  return warnings
}
