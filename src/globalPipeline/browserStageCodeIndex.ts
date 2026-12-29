import { fetchShippedGlobalBehaviorLibrary } from '@/globalPipeline/fetchShippedGlobalBehaviorLibrary'
import {
  resolveStageCodeReferences,
  stageCodeIndexFromLibrary,
  worldHasStageCodeReferences,
  type StageCodeIndex,
} from '@/globalPipeline/stageCodeReference'
import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import type { RennWorld } from '@/types/world'

/**
 * Browser: stage-code index of the repo-shipped global library (`public/global/shipped-global-behavior-library.json`),
 * fetched once and cached for the session. Worlds saved with stage code references resolve against this.
 */
let cache: Promise<StageCodeIndex> | null = null

export function getShippedStageCodeIndex(): Promise<StageCodeIndex> {
  cache ??= fetchShippedGlobalBehaviorLibrary()
    .then((bundle) => (bundle?.library ? stageCodeIndexFromLibrary(bundle.library) : {}))
    .catch((err) => {
      // do not cache the failure: a retry may reach the library again
      cache = null
      throw err
    })
  return cache
}

/**
 * Reader tolerance for a loaded world: no-op (and no fetch) when the world embeds all stage code — every
 * legacy save loads unchanged; otherwise resolve its stage code references against the shipped library.
 * Throws `StageCodeReferenceError` when a reference cannot be resolved and the stage embeds no source.
 */
export async function resolveShippedStageCodeReferences(world: RennWorld): Promise<RennWorld> {
  const resolved = resolveGlobalCharacters(world)
  if (!worldHasStageCodeReferences(resolved)) return resolved
  return resolveStageCodeReferences(resolved, await getShippedStageCodeIndex())
}
