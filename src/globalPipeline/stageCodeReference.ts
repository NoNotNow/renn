import type { GlobalBehaviorLibrary } from '@/types/globalBehaviorLibrary'
import type { StageCodeRef, TransformerConfig, TransformerPipe } from '@/types/transformer'
import type { RennWorld } from '@/types/world'

/**
 * Stage code stored once, reader-tolerant references (architecture candidate 5).
 *
 * A saved world / library pipe may carry `TransformerConfig.codeRef` — a pointer at the shipped global-library
 * transformer whose `code` is the stage source, plus a checksum — instead of embedding the full source. Every
 * loader accepts BOTH forms:
 *
 *   - `code` present            → embedded source wins (all 119 legacy example worlds and all existing user
 *                                  saves keep loading unchanged — zero migration)
 *   - `codeRef` only            → resolved against the shipped stage-code index; unknown id / checksum mismatch /
 *                                  missing library fails that stage LOUDLY (never silently runs different code)
 *
 * Writers (`applyStageCodeReferences`, and the save paths that call it) emit a reference only when the stage
 * source byte-matches a shipped library entry; custom / modified code keeps embedding in full.
 *
 * The shipped library bundle itself stores each distinct stage source once (`library.transformers[globalId].code`)
 * and references it from its pipe stage snapshots.
 */

/** globalId → shipped stage source (canonical store: `library.transformers[globalId].code`). */
export type StageCodeIndex = Readonly<Record<string, string>>

/** FNV-1a 64 (hex, 16 chars) — sync in browser and node, no crypto needed. */
export function stageCodeChecksum(code: string): string {
  const MASK = (1n << 64n) - 1n
  let h = 0xcbf29ce484222325n
  for (let i = 0; i < code.length; i++) {
    h ^= BigInt(code.charCodeAt(i) & 0xffff)
    h = (h * 0x100000001b3n) & MASK
  }
  return h.toString(16).padStart(16, '0')
}

/** Stage-code index of a global behavior library (only entries that actually carry code). */
export function stageCodeIndexFromLibrary(
  library: Pick<GlobalBehaviorLibrary, 'transformers'>,
): StageCodeIndex {
  const out: Record<string, string> = {}
  for (const [id, def] of Object.entries(library.transformers ?? {})) {
    if (typeof def?.code === 'string' && def.code !== '') out[id] = def.code
  }
  return out
}

/** code → first globalId carrying it (byte-match lookup for the writer). */
export function stageCodeReferenceMap(index: StageCodeIndex): Map<string, string> {
  const byCode = new Map<string, string>()
  for (const [globalId, code] of Object.entries(index)) {
    if (!byCode.has(code)) byCode.set(code, globalId)
  }
  return byCode
}

/** Loud, named failure for an unresolvable stage code reference. */
export class StageCodeReferenceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StageCodeReferenceError'
  }
}

/** Embedded source of a stage config, or undefined when it carries none (empty string counts as none). */
const embeddedCodeOf = (cfg: TransformerConfig | undefined): string | undefined =>
  typeof cfg?.code === 'string' && cfg.code !== '' ? cfg.code : undefined

/**
 * Reader tolerance for ONE stage config: embedded `code` wins; otherwise resolve `codeRef` against the index.
 * Returns the same object when there is nothing to resolve; throws `StageCodeReferenceError` when a reference
 * cannot be resolved and no embedded source exists (never silently runs different code).
 */
export function resolveStageCodeReference(
  cfg: TransformerConfig,
  index: StageCodeIndex,
  where: string,
): TransformerConfig {
  const embedded = embeddedCodeOf(cfg)
  if (embedded !== undefined || !cfg.codeRef) return cfg
  const ref = cfg.codeRef as StageCodeRef
  const code = index[ref.globalId]
  if (code === undefined) {
    throw new StageCodeReferenceError(
      `${where}: stage code reference "${ref.globalId}" cannot be resolved (unknown library entry) and the world embeds no source — the stage cannot run. Restore the shipped global library or re-save the world with embedded stage code.`,
    )
  }
  const actual = stageCodeChecksum(code)
  if (actual !== ref.checksum) {
    throw new StageCodeReferenceError(
      `${where}: shipped stage code for "${ref.globalId}" does not match the saved checksum (expected ${ref.checksum}, library has ${actual}) and the world embeds no source — the stage would run different code. Re-export the world from the current library.`,
    )
  }
  const next: TransformerConfig = { ...cfg }
  delete next.codeRef
  next.code = code
  return next
}

/**
 * Writer for ONE stage config: replace byte-matching stage code with a `codeRef` (checksum included).
 * Returns the same object for custom / modified code, which keeps embedding in full.
 */
export function applyStageCodeReference(
  cfg: TransformerConfig,
  byCode: Map<string, string>,
): TransformerConfig {
  const embedded = embeddedCodeOf(cfg)
  if (embedded === undefined) return cfg
  const globalId = byCode.get(embedded)
  if (!globalId) return cfg
  const next: TransformerConfig = { ...cfg }
  delete next.code
  next.codeRef = { globalId, checksum: stageCodeChecksum(embedded) }
  return next
}

type StageCodeWalk = (cfg: TransformerConfig, where: string) => TransformerConfig

/** Walk every stage config of a world (registry entries + pipe stage snapshots), rebuilding containers lazily. */
function walkWorldStageConfigs(world: RennWorld, visit: StageCodeWalk): RennWorld {
  let transformers: Record<string, TransformerConfig> = world.transformers ?? {}
  let transformersChanged = false
  for (const [id, cfg] of Object.entries(world.transformers ?? {})) {
    if (!cfg) continue
    const next = visit(cfg, `world.transformers.${id}`)
    if (next === cfg) continue
    if (!transformersChanged) {
      transformers = { ...transformers }
      transformersChanged = true
    }
    transformers[id] = next
  }

  let pipes: Record<string, TransformerPipe> = world.transformerPipes ?? {}
  let pipesChanged = false
  for (const [pipeId, pipe] of Object.entries(world.transformerPipes ?? {})) {
    if (!pipe?.stages) continue
    let stages = pipe.stages
    let stagesChanged = false
    for (let i = 0; i < pipe.stages.length; i++) {
      const cfg = pipe.stages[i]
      if (!cfg) continue
      const next = visit(cfg, `world.transformerPipes.${pipeId}.stages[${i}]`)
      if (next === cfg) continue
      if (!stagesChanged) {
        stages = [...pipe.stages]
        stagesChanged = true
      }
      stages[i] = next
    }
    if (!stagesChanged) continue
    if (!pipesChanged) {
      pipes = { ...pipes }
      pipesChanged = true
    }
    pipes[pipeId] = { ...pipe, stages } as TransformerPipe
  }

  if (!transformersChanged && !pipesChanged) return world
  return {
    ...world,
    ...(transformersChanged ? { transformers } : {}),
    ...(pipesChanged ? { transformerPipes: pipes } : {}),
  }
}

/**
 * Reader tolerance for a whole loaded world: resolve every `codeRef` against the shipped stage-code index
 * (embedded `code` wins). No-op for legacy embedded worlds. Throws `StageCodeReferenceError` on the first
 * stage whose reference cannot be resolved and which embeds no source.
 */
export function resolveStageCodeReferences(world: RennWorld, index: StageCodeIndex): RennWorld {
  return walkWorldStageConfigs(world, (cfg, where) => resolveStageCodeReference(cfg, index, where))
}

/**
 * Writer for a whole world about to be saved: replace stage code that byte-matches a shipped library entry
 * with a reference; custom / modified stage code keeps embedding in full. No-op when nothing matches.
 */
export function applyStageCodeReferences(world: RennWorld, index: StageCodeIndex): RennWorld {
  const byCode = stageCodeReferenceMap(index)
  return walkWorldStageConfigs(world, (cfg) => applyStageCodeReference(cfg, byCode))
}

/** True when the world carries at least one stage code reference (i.e. it needs an index to load). */
export function worldHasStageCodeReferences(world: RennWorld): boolean {
  for (const cfg of Object.values(world.transformers ?? {})) {
    if (cfg?.codeRef) return true
  }
  for (const pipe of Object.values(world.transformerPipes ?? {})) {
    if (pipe?.stages?.some((cfg) => cfg?.codeRef)) return true
  }
  return false
}
