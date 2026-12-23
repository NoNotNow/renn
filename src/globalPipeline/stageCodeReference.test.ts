import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import 'fake-indexeddb/auto'
import { buildSelfDrivingGlobalBehaviorLibrary } from '@/globalPipeline/buildSelfDrivingGlobalBehaviorLibrary'
import { buildShippedGlobalBehaviorLibraryBundle } from '@/globalPipeline/buildSelfDrivingGlobalBehaviorLibrary'
import {
  applyStageCodeReferences,
  resolveStageCodeReferences,
  stageCodeChecksum,
  stageCodeIndexFromLibrary,
  StageCodeReferenceError,
  worldHasStageCodeReferences,
} from '@/globalPipeline/stageCodeReference'
import { createIndexedDbPersistence } from '@/persistence/indexedDb'
import { buildSelfDrivingCarWorld } from '@/test/fixtures/selfDrivingCarWorld'
import type { TransformerConfig } from '@/types/transformer'
import type { RennWorld } from '@/types/world'

/**
 * Stage code stored once, reader-tolerant references (architecture candidate 5):
 *   - writer: byte-matching shipped stage code becomes `codeRef`; custom code keeps embedding in full
 *   - reader: both forms load; unresolvable references fail loudly, never run different code
 */

const library = buildSelfDrivingGlobalBehaviorLibrary()
const index = stageCodeIndexFromLibrary(library)

/** A minimal world whose stage registry holds one shipped-matching stage and one custom stage. */
function worldWithStages(stages: Record<string, TransformerConfig>): RennWorld {
  return {
    version: '1.0',
    world: { gravity: [0, -9.81, 0] },
    entities: [{ id: 'ground', bodyType: 'static', shape: { type: 'plane' } }],
    transformers: stages,
  }
}

const shippedStageId = Object.keys(index)[0]!
const shippedCode = index[shippedStageId]!

describe('stage code references: writer', () => {
  it('emits a reference for stage code that byte-matches a shipped library entry', () => {
    const world = worldWithStages({ my_stage: { type: 'custom', name: 'Mine', code: shippedCode } })
    const saved = applyStageCodeReferences(world, index)
    expect(saved).not.toBe(world)
    const savedStage = saved.transformers!.my_stage!
    expect(savedStage.code).toBeUndefined()
    expect(savedStage.codeRef).toEqual({ globalId: shippedStageId, checksum: stageCodeChecksum(shippedCode) })
    expect(savedStage.name).toBe('Mine')
    expect(savedStage.type).toBe('custom')
  })

  it('keeps custom / modified stage code embedded in full', () => {
    const world = worldWithStages({ my_stage: { type: 'custom', code: `${shippedCode}\n// local edit` } })
    const saved = applyStageCodeReferences(world, index)
    expect(saved.transformers!.my_stage!.codeRef).toBeUndefined()
    expect(saved.transformers!.my_stage!.code).toBe(`${shippedCode}\n// local edit`)
  })

  it('also references pipe stage snapshots, not only registry entries', () => {
    const world = worldWithStages({ my_stage: { type: 'custom', code: shippedCode } })
    world.transformerPipes = {
      my_pipe: {
        id: 'my_pipe',
        name: 'My pipe',
        stageIds: ['my_stage'],
        stages: [{ type: 'custom', code: shippedCode }],
        members: [{ kind: 'stage', stageId: 'my_stage' }],
      },
    }
    const saved = applyStageCodeReferences(world, index)
    expect(saved.transformerPipes!.my_pipe!.stages[0]!.codeRef?.globalId).toBe(shippedStageId)
    expect(saved.transformerPipes!.my_pipe!.stages[0]!.code).toBeUndefined()
  })

  it('is a no-op for worlds without matching stage code', () => {
    const world = worldWithStages({ my_stage: { type: 'custom', code: '// unrelated' } })
    expect(applyStageCodeReferences(world, index)).toBe(world)
  })
})

describe('stage code references: reader tolerance', () => {
  it('loads legacy embedded worlds unchanged (no reference, no rewrite)', () => {
    // buildSelfDrivingCarWorld embeds the same stage sources the shipped library is built from — the
    // pre-conversion save format every existing IndexedDB user save still uses.
    const legacy = buildSelfDrivingCarWorld({ variant: 'cubeGoalBehind' })
    expect(worldHasStageCodeReferences(legacy)).toBe(false)
    expect(resolveStageCodeReferences(legacy, index)).toBe(legacy)
  })

  it('round-trips: compact saved world reloads byte-identical through the reader', () => {
    const original = worldWithStages({
      shipped_stage: { type: 'custom', name: 'Shipped', code: shippedCode },
      custom_stage: { type: 'custom', name: 'Custom', code: '// my own code' },
    })
    const saved = applyStageCodeReferences(original, index)
    expect(worldHasStageCodeReferences(saved)).toBe(true)
    // the save format is plain JSON on disk / in IndexedDB
    const reloaded = JSON.parse(JSON.stringify(saved)) as RennWorld
    const resolved = resolveStageCodeReferences(reloaded, index)
    expect(resolved).toEqual(original)
  })

  it('fails loudly on a checksum mismatch (never silently runs different code)', () => {
    const saved = applyStageCodeReferences(
      worldWithStages({ my_stage: { type: 'custom', code: shippedCode } }),
      index,
    )
    saved.transformers!.my_stage!.codeRef!.checksum = 'deadbeefdeadbeef'
    expect(() => resolveStageCodeReferences(saved, index)).toThrow(StageCodeReferenceError)
    expect(() => resolveStageCodeReferences(saved, index)).toThrow(/does not match the saved checksum/)
  })

  it('fails loudly on an unknown library entry', () => {
    const saved = applyStageCodeReferences(
      worldWithStages({ my_stage: { type: 'custom', code: shippedCode } }),
      index,
    )
    saved.transformers!.my_stage!.codeRef!.globalId = 'global_av_missing'
    expect(() => resolveStageCodeReferences(saved, index)).toThrow(StageCodeReferenceError)
    expect(() => resolveStageCodeReferences(saved, index)).toThrow(/unknown library entry/)
  })

  it('falls back safely to embedded code when a reference cannot be resolved', () => {
    const world = worldWithStages({
      my_stage: { type: 'custom', code: shippedCode, codeRef: { globalId: 'global_av_missing', checksum: 'x' } },
    })
    const resolved = resolveStageCodeReferences(world, index)
    expect(resolved.transformers!.my_stage!.code).toBe(shippedCode)
  })

  it('loads the shipped example worlds (reference form) back to the library code', () => {
    const raw = JSON.parse(
      readFileSync(join(process.cwd(), 'public/exampleWorlds/self_drive_av/world.json'), 'utf8'),
    ) as RennWorld
    expect(worldHasStageCodeReferences(raw)).toBe(true)
    const resolved = resolveStageCodeReferences(raw, index)
    expect(worldHasStageCodeReferences(resolved)).toBe(false)
    for (const [id, cfg] of Object.entries(resolved.transformers ?? {})) {
      if (cfg?.type !== 'custom') continue
      // every stage named after a shipped library entry resolved back to the shipped source
      if (index[id] !== undefined) expect(cfg.code).toBe(index[id])
    }
  })
})

describe('stage code references: shipped library bundle', () => {
  it('stores each distinct stage source once and references it from pipe stage snapshots', () => {
    const bundle = buildShippedGlobalBehaviorLibraryBundle()
    const lib = bundle.library
    const libIndex = stageCodeIndexFromLibrary(lib)
    for (const [pipeId, pipe] of Object.entries(lib.transformerPipes ?? {})) {
      for (const [i, stage] of (pipe.stages ?? []).entries()) {
        if (stage?.type !== 'custom') continue
        expect(stage.code, `${pipeId}.stages[${i}] embeds stage code`).toBeUndefined()
        expect(stage.codeRef, `${pipeId}.stages[${i}] carries a reference`).toBeDefined()
        expect(resolveStageCodeReferenceOrThrow(stage, libIndex)).toBe(libIndex[stage.codeRef!.globalId])
      }
    }
    // the canonical store keeps the full source for every referenced entry
    for (const id of new Set(
      (Object.values(lib.transformerPipes ?? {})).flatMap((p) => (p?.stages ?? []).map((s) => s?.codeRef?.globalId)),
    )) {
      if (id) expect(typeof lib.transformers?.[id]?.code).toBe('string')
    }
  })
})

describe('stage code references: save/load round-trip through IndexedDB', () => {
  it('reference form survives persistence and reloads identical', async () => {
    const persistence = createIndexedDbPersistence()
    const original = worldWithStages({
      shipped_stage: { type: 'custom', name: 'Shipped', code: shippedCode },
      custom_stage: { type: 'custom', name: 'Custom', code: '// my own code' },
    })
    // the app save path (ProjectContext) stores the compact form
    const toSave = applyStageCodeReferences(original, index)
    await persistence.saveProject('proj_ref', 'Refs', { world: toSave, assets: new Map() })
    const loaded = await persistence.loadProject('proj_ref')
    expect(loaded.world).toEqual(toSave)
    // the app open path resolves it back to the exact stage code that was saved
    expect(resolveStageCodeReferences(loaded.world, index)).toEqual(original)
  })

  it('legacy embedded form survives persistence unchanged (zero migration)', async () => {
    const persistence = createIndexedDbPersistence()
    const legacy = buildSelfDrivingCarWorld({ variant: 'cubeGoalBehind' })
    await persistence.saveProject('proj_legacy', 'Legacy', { world: legacy, assets: new Map() })
    const loaded = await persistence.loadProject('proj_legacy')
    expect(loaded.world).toEqual(legacy)
    expect(resolveStageCodeReferences(loaded.world, index)).toEqual(legacy)
  })
})

function resolveStageCodeReferenceOrThrow(cfg: TransformerConfig, idx: ReturnType<typeof stageCodeIndexFromLibrary>): string {
  return resolveStageCodeReferences(
    { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities: [], transformers: { s: cfg } },
    idx,
  ).transformers!.s!.code!
}
