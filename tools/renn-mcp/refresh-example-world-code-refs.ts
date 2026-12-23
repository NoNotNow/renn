/**
 * Bring the codeRef checksums and origin hashes of public/exampleWorlds up to the current shipped library, right
 * after a deliberate stage edit regenerated it. Part of `npm run sync:global-pipeline` (between the library
 * regeneration steps and the world export / upgrade steps, whose resolveStageCodeReferences would otherwise throw
 * on the stale checksum of a world that carries no embedded source). A codeRef means "run this shipped library
 * stage"; origin.hash records the library fingerprint at adoption. After the library itself changed, both are
 * stale — a world whose resolved stage code byte-matches the new library is an unmodified library copy again
 * (what a re-export / a legitimate updateWorldFromGlobalLibrary update would record).
 * Idempotent: only stages whose code byte-matches the library are touched (locally-edited stages keep their
 * divergence protection), and a world file is rewritten only when something changed.
 */
import fs from 'node:fs'
import path from 'node:path'
import { mergeShippedGlobalBehaviorLibrary } from '../../src/globalPipeline/mergeShippedGlobalBehaviorLibrary'
import { buildShippedGlobalBehaviorLibraryBundle } from '../../src/globalPipeline/buildSelfDrivingGlobalBehaviorLibrary'
import { stageCodeIndexFromLibrary, stageCodeChecksum, type StageCodeIndex } from '../../src/globalPipeline/stageCodeReference'
import { stageFingerprint } from '../../src/globalPipeline/globalOrigin'
import { EMPTY_GLOBAL_BEHAVIOR_LIBRARY } from '../../src/types/globalBehaviorLibrary'
import type { RennWorld, TransformerConfig } from '../../src/types/world'

const root = process.cwd()
const lib = mergeShippedGlobalBehaviorLibrary(EMPTY_GLOBAL_BEHAVIOR_LIBRARY, buildShippedGlobalBehaviorLibraryBundle())
const index: StageCodeIndex = stageCodeIndexFromLibrary(lib)
const dir = path.join(root, 'public/exampleWorlds')

function walkStages(world: RennWorld, visit: (cfg: TransformerConfig, where: string) => void): void {
  for (const [id, cfg] of Object.entries(world.transformers ?? {})) {
    if (cfg) visit(cfg as TransformerConfig, `world.transformers.${id}`)
  }
  const pipes = (world as RennWorld & { transformerPipes?: Record<string, { stages?: TransformerConfig[] }> }).transformerPipes ?? {}
  for (const [pipeId, pipe] of Object.entries(pipes)) {
    for (let i = 0; i < (pipe?.stages?.length ?? 0); i++) {
      const cfg = pipe.stages![i]
      if (cfg) visit(cfg, `world.transformerPipes.${pipeId}.stages[${i}]`)
    }
  }
}

let changed = 0
for (const id of fs.readdirSync(dir)) {
  const file = path.join(dir, id, 'world.json')
  if (!fs.existsSync(file)) continue
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as RennWorld
  const before = JSON.stringify(raw)
  walkStages(raw, (cfg, where) => {
    const ref = (cfg as { codeRef?: { globalId: string; checksum: string } }).codeRef
    const origin = (cfg as { origin?: { globalId: string; hash: string } }).origin
    if (!ref && !origin) return
    const libStage = lib.transformers?.[origin?.globalId ?? ref?.globalId ?? '']
    if (!libStage || typeof libStage.code !== 'string') return
    const wantChecksum = stageCodeChecksum(libStage.code)
    const wantHash = stageFingerprint(libStage)
    if (ref && ref.checksum !== wantChecksum) {
      console.log(`[${id}] ${where}: codeRef checksum -> ${wantChecksum}`)
      ref.checksum = wantChecksum
      changed++
    }
    // the stage is an unmodified library copy again when its (resolved) code is the library code
    if (origin && origin.hash !== wantHash && stageFingerprint({ type: cfg.type, code: libStage.code }) === wantHash) {
      console.log(`[${id}] ${where}: origin.hash ${origin.hash} -> ${wantHash}`)
      origin.hash = wantHash
      changed++
    }
  })
  if (JSON.stringify(raw) !== before) {
    const text = fs.readFileSync(file, 'utf8')
    const indent = text.startsWith('{\n  "') ? 2 : 0
    fs.writeFileSync(file, JSON.stringify(raw, null, indent || undefined) + (text.endsWith('\n') ? '\n' : ''))
  }
}
console.log(JSON.stringify({ ok: true, refreshed: changed }))
