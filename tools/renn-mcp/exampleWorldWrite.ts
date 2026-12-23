/**
 * Shared example-world writer: every tools/ exporter writes world.json in the SHIPPED SAVE FORM —
 * stage code that byte-matches a shipped global-library entry is stored as a `codeRef`
 * (see src/globalPipeline/stageCodeReference.ts), custom / modified stage code embeds in full.
 * This is exactly what `npm run sync:global-pipeline`'s upgrade step produces, so a standalone
 * exporter run is byte-identical to the full sync (exporter output == sync output == disk form).
 */
import { writeFileSync } from 'node:fs'
import type { RennWorld } from '../../src/types/world'
import { applyStageCodeReferences } from '../../src/globalPipeline/stageCodeReference'
import { shippedStageCodeIndex } from '../../src/globalPipeline/nodeStageCodeIndex'

/** Compact + write one example-world world.json (indent 2, trailing newline — the repo format). */
export function writeExampleWorldJson(outPath: string, world: RennWorld): void {
  const compact = applyStageCodeReferences(world, shippedStageCodeIndex())
  writeFileSync(outPath, JSON.stringify(compact, null, 2) + '\n')
}
