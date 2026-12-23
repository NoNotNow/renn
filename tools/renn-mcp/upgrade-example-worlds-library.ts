#!/usr/bin/env npx tsx
/**
 * Bring the global-library stage code embedded in every public/exampleWorlds/<id>/world.json up to the shipped library
 * (what the Builder does on open via useGlobalLibraryUpgrade). Without this the deployed example world carries stale
 * stage code until a browser upgrades it, i.e. the lab (which applies the library) and the browser can run different code.
 * Writes only when something changed. Part of `npm run sync:global-pipeline`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { updateWorldFromGlobalLibrary } from '../../src/globalPipeline/globalOrigin'
import { avCodeDrift, avStackVersion } from '../../src/globalPipeline/avStackVersion'
import { mergeShippedGlobalBehaviorLibrary } from '../../src/globalPipeline/mergeShippedGlobalBehaviorLibrary'
import { buildShippedGlobalBehaviorLibraryBundle } from '../../src/globalPipeline/buildSelfDrivingGlobalBehaviorLibrary'
import {
  applyStageCodeReferences,
  resolveStageCodeReferences,
  stageCodeIndexFromLibrary,
} from '../../src/globalPipeline/stageCodeReference'
import { EMPTY_GLOBAL_BEHAVIOR_LIBRARY } from '../../src/types/globalBehaviorLibrary'
import { readNeuralStageWeights, readNeuralStageWeightsV3 } from '../../src/globalPipeline/avStackStagePaths'

/**
 * Example worlds carry renumbered stage priorities (e.g. speed planner 6, supervisor 7), so a stage the library added with its library priority
 * (`global_av_neural` 4.55) would land in front of the planners. The neural drive stage must run after the speed planner and before the supervisor:
 * put it halfway between them whenever it is not already strictly between.
 */
function placeNeuralStage(world: { transformers?: Record<string, { priority?: number } | undefined> }): boolean {
  const t = world.transformers
  const n = t?.global_av_neural
  const sp = t?.global_av_speed_planner?.priority
  const sv = t?.global_av_supervisor?.priority
  if (!n || typeof sp !== 'number' || typeof sv !== 'number') return false
  if (typeof n.priority === 'number' && n.priority > sp && n.priority < sv) return false
  n.priority = (sp + sv) / 2
  return true
}

/**
 * The neural stage's weights are a library-owned default param (`w` from avNeuralWeights.json and `wV3` from avNeuralWeightsV3.json at library build), not stage code, so the
 * code upgrade above leaves them stale: refresh them. A world that wants other weights sets the binding param `neuralWeights` instead.
 */
function syncNeuralWeights(world: { transformers?: Record<string, { params?: Record<string, unknown> } | undefined> }, w: number[], wV3: number[]): boolean {
  const n = world.transformers?.global_av_neural
  if (!n) return false
  if (JSON.stringify(n.params?.w) === JSON.stringify(w) && JSON.stringify(n.params?.wV3) === JSON.stringify(wV3)) return false
  n.params = { ...(n.params ?? {}), w, wV3 }
  return true
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const dir = path.join(root, 'public/exampleWorlds')
const lib = mergeShippedGlobalBehaviorLibrary(EMPTY_GLOBAL_BEHAVIOR_LIBRARY, buildShippedGlobalBehaviorLibraryBundle())
const stageCodeIndex = stageCodeIndexFromLibrary(lib)
const neuralWeights = readNeuralStageWeights()
const neuralWeightsV3 = readNeuralStageWeightsV3()
for (const id of fs.readdirSync(dir)) {
  const file = path.join(dir, id, 'world.json')
  if (!fs.existsSync(file)) continue
  const text = fs.readFileSync(file, 'utf8')
  const raw = JSON.parse(text)
  // Reader tolerance: resolve stage code references of a previous compact export first (legacy worlds with
  // embedded stage code pass through unchanged), so the library upgrade below sees real stage code.
  const world = resolveStageCodeReferences(raw, stageCodeIndex)
  const { world: next, report } = updateWorldFromGlobalLibrary(world, lib)
  const drift = avCodeDrift(next, lib)
  if (drift.diverged.length) console.warn(`[${id}] diverged AV stages (edited locally, not upgraded): ${drift.diverged.join(', ')}`)
  const placed = placeNeuralStage(next)
  const weights = syncNeuralWeights(next, neuralWeights, neuralWeightsV3)
  // Writer: stage code byte-matching a shipped library entry is stored as a reference; custom / modified
  // stage code keeps embedding in full. Idempotent: the serialized output decides whether the file changes.
  const compact = applyStageCodeReferences(next, stageCodeIndex)
  // skip when nothing changed semantically (keeps files written by other serializers byte-stable)
  if (JSON.stringify(compact) === JSON.stringify(raw) && !placed && !weights) continue
  const indent = text.startsWith('{\n  "') ? 2 : 0
  const outText = JSON.stringify(compact, null, indent || undefined) + (text.endsWith('\n') ? '\n' : '')
  if (outText === text) continue
  fs.writeFileSync(file, outText)
  console.log(`[${id}] upgraded ${report.updatedStages.length} stages, ${report.updatedPipes.length} pipes -> av ${avStackVersion(next)}`)
}
