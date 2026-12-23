import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  AV_STACK_STAGE_FILES,
  avStackStageKernelRefs,
  readAvStackKernelBody,
  readAvStackStageCode,
  type AvStackLogicalStage,
} from '@/globalPipeline/avStackStagePaths'
import { SHIPPED_GLOBAL_AV_PREFIX } from '@/globalPipeline/shippedGlobalBehaviorLibraryTypes'

/**
 * Drift guard for the shared grid-search kernel (`av-grid-search-kernel.js`): consuming stages carry a
 * `// @kernel: <file>` marker, and `readAvStackStageCode` splices the kernel body VERBATIM over it at library
 * build time. These tests go red when
 *   - a consuming stage's inlined kernel no longer matches the kernel source (marker left, second copy, stale
 *     generated library), or
 *   - the kernel file itself is broken (sentinels) or sneaks into the stage export list.
 * After editing the kernel or a consuming stage, regenerate:
 *   npx tsx tools/renn-mcp/export-shipped-global-behavior-library.ts && npm run sync:global-pipeline
 */
const repoRoot = path.resolve(__dirname, '../..')
const stageDir = path.join(repoRoot, 'public/global/transformers/av-stack')
const shippedLibraryPath = path.join(repoRoot, 'public/global/shipped-global-behavior-library.json')
const kernelFile = 'av-grid-search-kernel.js'

/** Raw source of a stage, before kernel inlining. */
function rawStageCode(logical: AvStackLogicalStage): string {
  return fs.readFileSync(path.join(stageDir, AV_STACK_STAGE_FILES[logical]), 'utf8')
}

/** Stages that reference a shared kernel via a `// @kernel:` marker line. */
const consumers = (Object.keys(AV_STACK_STAGE_FILES) as AvStackLogicalStage[]).filter(
  (logical) => avStackStageKernelRefs(rawStageCode(logical)).length > 0,
)

describe('av-stack shared grid-search kernel (inlined verbatim at generation time)', () => {
  const kernelBody = readAvStackKernelBody(kernelFile)

  it('the kernel body is the grid-search machinery and stays spliceable', () => {
    expect(kernelBody.endsWith('\n')).toBe(true)
    for (const fn of [
      'rmScratchNew',
      'rmEntriesEnsure',
      'rmFind',
      'rmInsert',
      'rmHeapPush',
      'rmHeapPop',
      'gridPlan',
      'adaptiveGridPlan',
      'leadPoint',
      'mapRegions',
    ]) {
      expect(kernelBody).toContain(`function ${fn}(`)
    }
  })

  it('the kernel file is not a stage: the export list does not contain it', () => {
    expect((Object.values(AV_STACK_STAGE_FILES) as string[]).includes(kernelFile)).toBe(false)
  })

  it('av-route-memory consumes the kernel (update this suite when further stages adopt it)', () => {
    expect(consumers).toContain('routeMemory')
  })

  it.each(consumers)('%s inlines the kernel verbatim: no marker left, no second copy', (logical) => {
    expect(avStackStageKernelRefs(rawStageCode(logical))).toEqual([kernelFile])
    const code = readAvStackStageCode(logical)
    expect(code).not.toMatch(/\/\/ @kernel: /)
    expect(code.split(kernelBody).length - 1).toBe(1)
  })

  it('the shipped library embeds the current kernel (red when the kernel changed without regenerating)', () => {
    const bundle = JSON.parse(fs.readFileSync(shippedLibraryPath, 'utf8')) as {
      library: { transformers: Record<string, { code?: string }> }
    }
    const stage = bundle.library.transformers[`${SHIPPED_GLOBAL_AV_PREFIX}route_memory`]
    expect(stage?.code).toBe(readAvStackStageCode('routeMemory'))
  })
})
