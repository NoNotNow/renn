/**
 * Node-only: reader tolerance for verification loads — worlds saved with stage code references
 * (compact save format) resolve against the shipped library; worlds that embed all stage code
 * (fixtures, legacy saves) pass through unchanged. Kept in its own module so the browser-bundled
 * verification host never pulls the fs-based stage-code index.
 */
import {
  resolveStageCodeReferences,
  worldHasStageCodeReferences,
} from '@/globalPipeline/stageCodeReference'
import { shippedStageCodeIndex } from '@/globalPipeline/nodeStageCodeIndex'
import type { RennWorld } from '@/types/world'

export function resolveStageCodeReferencesForVerification(world: RennWorld): RennWorld {
  return worldHasStageCodeReferences(world)
    ? resolveStageCodeReferences(world, shippedStageCodeIndex())
    : world
}
