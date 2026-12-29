import type { TransformerConfig } from '@/types/transformer'
import type { RennWorld } from '@/types/world'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function equalValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equalValue(v, b[i]))
  if (!isRecord(a) || !isRecord(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => key in b && equalValue(a[key], b[key]))
}

/** Apply the fields changed by the editor to the latest version of a stage. */
export function rebaseStageConfig(
  base: TransformerConfig | undefined,
  current: TransformerConfig | undefined,
  edited: TransformerConfig,
): TransformerConfig {
  if (!base || !current || base.type !== edited.type) return edited
  const merge = (before: unknown, latest: unknown, after: unknown): unknown => {
    if (equalValue(before, after)) return latest
    if (!isRecord(before) || !isRecord(latest) || !isRecord(after)) return after
    const result = { ...latest }
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (equalValue(before[key], after[key]) && (key in before) === (key in after)) continue
      if (!(key in after)) delete result[key]
      else result[key] = merge(before[key], latest[key], after[key])
    }
    return result
  }
  return merge(base, current, edited) as TransformerConfig
}

/** Rebase retained stages by identity, including when their order changes. */
export function rebaseStageConfigs(
  base: RennWorld, current: RennWorld, configs: TransformerConfig[], ids: string[],
): TransformerConfig[] {
  return configs.map((config, index) => {
    const id = ids[index]
    return id ? rebaseStageConfig(base.transformers?.[id], current.transformers?.[id], config) : config
  })
}
