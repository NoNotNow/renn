import { buildSelfDrivingGlobalBehaviorLibrary } from '@/globalPipeline/buildSelfDrivingGlobalBehaviorLibrary'
import { stageCodeIndexFromLibrary, type StageCodeIndex } from '@/globalPipeline/stageCodeReference'

/**
 * Node-only: stage-code index of the repo-shipped global library, built from the transformer sources on disk
 * (`public/global/transformers/…`) and cached for the process. Used by node loaders (lab, logic verification,
 * evolution tooling) to resolve stage code references in worlds loaded from disk.
 */
let cached: StageCodeIndex | null = null

export function shippedStageCodeIndex(): StageCodeIndex {
  cached ??= stageCodeIndexFromLibrary(buildSelfDrivingGlobalBehaviorLibrary())
  return cached
}
