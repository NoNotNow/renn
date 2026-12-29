/**
 * Single migration + validation policy before logic verification host create.
 * Used by bundle loader, inline MCP loads, and headless host (see CONTEXT.md glossary).
 */

import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { validateWorldDocument } from '@/schema/validate'
import {
  migrateCustomTransformerNames,
  migrateEntityTransformersToRegistry,
  migrateTransformerPipeDefaultParams,
  migrateTransformerPipeToStack,
  migrateWorldRingShapesToCylinder,
  migrateWorldScripts,
  migrateWorldSimplificationFields,
} from '@/scripts/migrateWorld'
import type { RennWorld } from '@/types/world'

export type PrepareWorldForLogicVerificationOptions = {
  /** When true, mutates `worldJson` in place; otherwise callers should pass a clone. */
  inPlace?: boolean
}

/**
 * Applies repo import migrations and schema validation for verification loads.
 * Node-only callers additionally resolve stage code references against the shipped library
 * (see `stageCodeReferenceVerification.ts`); browser attach paths load already-hydrated worlds.
 * Returns a `RennWorld` document ready for `createLogicVerificationHost`.
 */
export function prepareWorldForLogicVerification(
  worldJson: unknown,
  options: PrepareWorldForLogicVerificationOptions = {},
): RennWorld {
  const doc = options.inPlace ? worldJson : structuredClone(worldJson)
  const resolved = resolveGlobalCharacters(doc as RennWorld)
  migrateWorldScripts(resolved)
  migrateCustomTransformerNames(resolved)
  migrateEntityTransformersToRegistry(resolved)
  migrateTransformerPipeToStack(resolved)
  migrateTransformerPipeDefaultParams(resolved)
  migrateWorldSimplificationFields(resolved)
  migrateWorldRingShapesToCylinder(resolved)
  validateWorldDocument(resolved, {
    tolerateAdditionalProperties: true,
    logAdditionalProperties: true,
  })
  return resolved
}
