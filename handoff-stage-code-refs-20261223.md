# Handoff — stage code stored once, reader-tolerant references (architecture candidate 5)

Branch `claude/autonomous-car-evolution-9p6zt2` (base a44e8425). All changes uncommitted (left for L1 verification).

## What shipped

Stage sources are now stored **once** (in the shipped global library) and **referenced** from saved worlds and
library pipes via `TransformerConfig.codeRef = { globalId, checksum }`. Every loader accepts **both** forms
(reference + legacy embedded); unresolvable references fail loudly.

### New modules
- `src/globalPipeline/stageCodeReference.ts` — core: `stageCodeChecksum` (FNV-1a 64 hex, sync everywhere),
  `StageCodeIndex`, `resolveStageCodeReferences` (reader; embedded code wins; unknown id / checksum mismatch /
  missing library with no embedded source ⇒ `StageCodeReferenceError`, never silently runs different code),
  `applyStageCodeReferences` (writer; emits a ref only on exact byte-match — custom/modified code embeds in full),
  `worldHasStageCodeReferences`.
- `src/globalPipeline/browserStageCodeIndex.ts` — browser index (fetch + session cache of
  `public/global/shipped-global-behavior-library.json`); `resolveShippedStageCodeReferences` fetches only when
  the world actually carries refs (legacy saves load offline, unchanged).
- `src/globalPipeline/nodeStageCodeIndex.ts` — node index from the on-disk stage sources (lazy, cached).
- `src/agent/stageCodeReferenceVerification.ts` — node-only hydration for verification loads (own module so the
  fs-based index never enters the browser bundle).
- `src/agent/logicVerificationDefaults.ts` — `DEFAULT_LOGIC_VERIFICATION_DT` moved out of
  `logicVerificationHost` so the browser hook no longer pins the (node-graph) host into the browser bundle
  (host re-exports it; all importers unchanged in behavior).

### Reader tolerance (load boundaries)
- Browser: `ProjectContext.loadProject` (IndexedDB open), `loadExampleWorldFromPublicBase` (File → Example
  Worlds, URL param, agent dev bootstrap), `installAgentBuilderAuthoring.getSavedProjectWorld`,
  `Play.tsx` play-session load, `prepareSourceWorld` (AV evolution worker + node tools).
- Node: `loadAgentExampleWorldFromDisk`, `loadAgentProjectBundle`, `logicVerificationProjectSource`
  (MCP `load_world_json` / `load_fixture`), `loadLabWorld` (scenario tests + `tools/av-health.mjs`).
- `importProject` (zip): stores refs compact, schema now knows `codeRef` (world-schema.json) so the tolerant
  validator no longer strips it; hydration happens on open.
- All deep runtime/UI read sites (customCodeTransformer, globalOrigin, avStackVersion, param schema, editors)
  see hydrated worlds — unchanged.

### Writers
- `ProjectContext` save paths (save / save-to / save-as) emit refs (`getWorldToSaveCompact`).
- `persistence.exportProject` (zip) emits refs (falls back to embedding when the library fetch fails).
- Shipped library bundle: `library.transformers[globalId].code` is the single canonical store; pipe `stages`
  snapshots reference it (`buildAvStackGlobalBehaviorLibrary`, `extractPrefixedLibrary`).
- `copyGlobalPipeIntoWorld` hydrates copied pipe snapshots ⇒ in-memory worlds never carry dangling refs.
- `tools/renn-mcp/upgrade-example-worlds-library.ts` (last step of `npm run sync:global-pipeline`): hydrate →
  library upgrade → emit refs; **idempotent** (canonical JSON comparison decides the write; worlds saved by
  other serializers are not rewritten when nothing changed semantically).

### Regenerated artifacts (via `npx tsx tools/renn-mcp/export-shipped-global-behavior-library.ts && npm run sync:global-pipeline`)
| file | before | after |
|---|---|---|
| public/global/shipped-global-behavior-library.json | 3,204,919 | 746,032 (−76.7%) |
| self_hunt_flexible | 1,483,650 | 955,945 (−35.6%) |
| av_neural_crowd | 811,554 | 283,849 (−65.0%) |
| av_neural_v3 | 802,002 | 274,297 (−65.8%) |
| av_fleet_eco | 825,989 | 298,284 (−63.9%) |
| av_maze_escape | 833,506 | 305,801 (−63.3%) |
| self_drive_av | 504,668 | 17,479 (−96.5%) |
| (also compacted: hunt_repair2 786,159 → 728,345) | | |
| total over all 120 world.json | 28,232,417 | 25,048,941 (−3.2 MB) |

Bundle checksum unchanged (`176a5c8213c8-4f9096775571-2701c92b28cf-dac6b3e5196c-b091b404b56d`) — it
fingerprints the stage sources, not the storage form. The other ~112 example worlds embed no shipped-library
stage code (training/policy worlds with custom code) so they are byte-unchanged.

Note: `self_hunt_flexible` keeps some embedded code in its **pipe `stages` snapshots** — those snapshots hold
stale (pre-upgrade) copies that do not byte-match the library, so the writer correctly embeds them in full
(converting them would silently change what copy-assign fallback produces). Registry entries are compact.

## Verification (all run on the final tree)
- `npx tsc --noEmit -p tsconfig.app.json` → exit 0
- `npm run build` → pass
- AV focused set + example-world suites: `av-route-memory(.integration)`, `av-evasion-scenarios`,
  `av-maze-scenarios`, `av-neural.integration`, `av-occupancy-map`, `customCodeTransformer`, `avStackKernel`,
  `av-neural-v3-world`, `example-world-scope-members`, `agent-example-world-av-fleet` → **302 passed, 0 failed**
  (the 8-file focused set alone = 178, matching baseline).
- Save/load suite: `indexedDb`, `ProjectContext`, `BuilderHeader.example-worlds`, `Builder.exampleUrl`,
  `Builder.workspacePersistence`, `useBuilderPoseSyncSave`, `installAgentBuilderAuthoring`,
  `stageCodeReference` → 58 passed, 0 failed (earlier wider batch incl. training-world + globalPipeline suites:
  395 passed / 56 skipped, 0 failed).
- Verification-host restructure batch (logic-verification-* , agent bundle, MCP, groups-load): 18 files,
  53 tests, 0 failed.
- New `src/globalPipeline/stageCodeReference.test.ts` (13 tests): writer refs, custom embeds, pipe snapshots,
  round-trip both forms through IndexedDB, legacy fixture loads unchanged (no-op), checksum mismatch /
  unknown id fail loudly, embedded wins over broken ref, shipped example world resolves to library code,
  bundle stores each source once. **Red-checked**: disabling the checksum-mismatch guard made the loud-failure
  test fail; restored → green.
- Health-path smoke (not required): `av-lab.diagnostic.test.ts` over `self_hunt_flexible` (1 seed × 300 frames)
  passed — the lab/health loader resolves the compact world.

## Risks / notes
- Refs resolve against the shipped library bundle; a world saved with refs opened on an install whose bundle
  differs (checksum mismatch) fails loudly at open (alert now includes the error message) — per spec, never
  silently substituted.
- A user-edited *shipped* global-library transformer (edit persisted in IndexedDB under the same id) would
  cause checksum mismatch for refs to that stage on open. The old embedded form is unaffected.
- Standalone exporter runs (without the sync's upgrade step) still write embedded code — valid, just not
  compact; the sync pipeline compacts everything.
- `tools/hunt-maze/apply-set.mjs` patches params of `self_hunt_flexible` — unaffected (codeRef only replaces
  `code`).

## Leftovers
- Optionally teach the individual `export-*-example-world` tools to emit refs directly (today the
  `upgrade-example-worlds-library` sync step does it for all worlds).
- `updateWorldFromGlobalLibrary` never refreshes pipe `stages` snapshots (pre-existing); those stale snapshots
  are the remaining embedded bytes in `self_hunt_flexible`.
- Consider validating `codeRef` checksums when the merged IndexedDB library is written (currently only on load).

## Addendum (post-L1 fix, 2026-12-23) — standalone exporters emit the compact form

L1 full-suite found `src/avEvolution/maze/maze.test.ts` ("equal to the exporter output") failing: the sync's
upgrade step compacted `av_maze_escape` on disk, but a standalone exporter run still wrote embedded code.

Fix (exporter output == sync output == disk form, test passes as written):
- New shared writer `tools/renn-mcp/exampleWorldWrite.ts` (`writeExampleWorldJson`): compacts
  (`applyStageCodeReferences` + node index) and writes world.json in the repo format. Used by ALL
  world-writing exporters: `export-av-fleet`, `export-av-maze-escape`, `export-av-neural`,
  `export-self-drive-av`, `export-policy-drive`, `export-schlau`, `export-wf-candidate`,
  `exportTrainingWorlds` (maze/crux/schlau training), `tools/policy-evolution/export-schlau-maze-worlds`.
- `buildMazeExampleWorld` (src/avEvolution/maze/exampleWorld.ts) returns the shipped save form directly —
  the exporter and `maze.test.ts` build through the same function, so its byte-equality assertion holds
  unmodified. Episode/arena builders stay embedded (run worlds).
- Verified: running the four AV exporters standalone reproduced all four world.json files **byte-identically**
  to the sync output (`git status` clean on public/). The training/policy/schlau/wf worlds embed no
  shipped-library code, so compaction is a no-op there and their exporter-vs-disk tests
  (`policyEvolution/exampleWorld.test.ts`, `wfCandidateWorlds.test.ts`, maze/crux/schlau training suites)
  pass unchanged.
- Other exporter-vs-disk comparisons for AV worlds (av_neural_crowd, av_neural_v3) already resolved the disk
  side through the reader (round-trip check) — unchanged and green.

Re-verified: tsc exit 0; `maze.test.ts` 5/5 + `stageCodeReference` 13/13; combined save/load + example-world +
training suites (16 files) 413 passed / 56 skipped, 0 failed; `npm run build` pass; eslint clean on touched files.

NOTE for L1: `tools/renn-mcp/exampleWorldWrite.ts` is NEW and currently untracked while the (already
committed) exporters import it — it must be included in the next commit. Do not commit from this session.
