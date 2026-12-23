# Handoff — AV perception by-reference publish (slice A) + consolidation evaluation (slice B)

Branch `claude/autonomous-car-evolution-9p6zt2`, base HEAD `52b76eb1`. All changes uncommitted for L1 verification.

## Task A — by-reference publish of `av.points` / `av.scan` (landed, green)

### Diagnosis (what actually cost the copies)
- The framework does **not** deep-copy stage outputs. `sanitizeTransformOutput` (customCodeTransformer.ts) touches only
  force/impulse/torque/color/addRotation/setPose/earlyExit/targetLabel; the `av` blackboard is passed through.
- The "pipe runtime" (`TransformerExecutionScheduler`) holds outputs between staggered ticks with a **shallow**
  per-key diff (`avBefore = {...inp.av}` → `held.av`) and a shallow replay (`Object.assign(av, held.av)`).
- The per-frame allocation cost was in the **producer** (av-perception.js, due every 3rd tick on the focus world):
  a fresh `pts` array whose static-map window was built with `pts.concat(spc.a)` / `spc.a.slice()` (~1000 refs per run),
  fresh `angles`/`ranges` arrays, a fresh `av.scan` object per run. Consumers are read-only within a tick; the route
  planner copies (`.slice()`/`.concat`) before appending contact points.

### Change (public/global/transformers/av-stack/av-perception.js)
- Two-sided publish pool `state.pb` (non-enumerable, like `state.og`; scene dumps / state clones skip it): `pts`,
  `ang`, `rng`, `scan` per side. A run fills the side that is **not** currently published and swaps at the end, so an
  aborted run can never leave a partially-written buffer observable — the same tick-boundary guarantee fresh arrays
  gave (this is why double-buffering, not one stable buffer).
- Indexed fill (`pts[pi++] = …`, one `pts.length = pi` truncation) — measured at wall-time parity with the old
  concat while allocating nothing.
- Version contract: `av.pointsVer` / `av.scanVer` bump on every rewrite; the same value is mirrored non-enumerably
  as `ver` on the published array / scan object (dump shapes unchanged). A consumer that caches a reference across
  ticks compares versions to detect staleness; the scheduler's held replay restores reference + version on non-due
  ticks (works unchanged: av-ego resets `input.av = {}` every tick, so `!(key in avBefore)` re-captures every due run).
- Dynamic-mark tuples stay fresh per run (shared tuples would leak across ticks); static-map points are immutable and
  shared by reference — both exactly as before.
- Framework code intentionally **unchanged** (the conditional "opt-in for framework deep copy" did not apply — there
  is no framework deep copy; documented here instead).

### Sync flow note (IMPORTANT for future stage edits — now FIXED in the chain)
The documented regen flow broke after the codeRef change (5c9db31c): worlds carrying `codeRef` stage references embed
a checksum of the library code, and after a deliberate stage edit `resolveStageCodeReferences` refuses the stale
checksum ("Re-export the world from the current library") — including inside `upgrade-example-worlds-library.ts`, and
`self_hunt_flexible` has **no fixture exporter**. Fixed: `tools/renn-mcp/refresh-example-world-code-refs.ts` is now
wired into `npm run sync:global-pipeline` between the library regeneration steps and the world export/upgrade steps
(the exact point where the chain used to throw). It refreshes `codeRef.checksum` + `origin.hash` only for stages whose
code byte-matches the regenerated library, is idempotent, and skips locally-edited stages (they keep their divergence
protection). The documented two-step chain is correct again as written:
```
npx tsx tools/renn-mcp/export-shipped-global-behavior-library.ts && npm run sync:global-pipeline
```
Verified by simulation: a trivial stage-source edit (trailing comment added to av-perception.js) → full chain exit 0
with the refresh updating the 5 stale codeRef worlds in-flight; edit reverted → chain re-run exit 0 and the tree
byte-clean (git diff identical before/after the round trip, library checksum restored).

### Verification (exact numbers)
- `npx tsc --noEmit -p tsconfig.app.json` → exit 0 (before and after).
- Verification suite (route-memory, route-memory.integration, evasion, maze, neural.integration, occupancy-map,
  customCodeTransformer, avStackKernel) + new `av-perception-publish.test.ts` → **186 passed / 0 failed**
  (178 baseline + 5 perception contract + 3 scheduler contract). Perception tests red-checked (3 of 5 fail against
  the old publish). avStackKernel drift guard green (5/5).
- Health `perception-01` (8 seeds × 1800 frames, self_hunt_flexible): **bit-identical to regions-01 on every field**
  — catches 0, troubleFrames 0, medianPath 639.706, meanPath 653.58, meanSpeed 19.861, minChaserDist 17.033,
  medianMinStaticGap 2.068, minStaticGap 1.393, maneuverFrames 1544. Zero observable behavior change, aggregate-level.
- Perf: micro-benchmark (30k iterations, node --expose-gc, faithful construction: walls + 1000-pt window + 20 marks
  + scan) old fresh+concat **0.0017–0.0022 ms/publish** vs new reused+indexed **0.0018–0.0020 ms/publish** — wall-time
  parity, and the new path allocates zero steady-state garbage (old: ~1.1k array objects ≈ 9 KB per publish).
  AVLAB_PROFILE could not be run on an idle machine (user-app load 4.6–5.5 during the session); under load the whole
  chain drifted up uniformly, including untouched stages (route memory +11–18%); perception's share of the chain mean
  stayed 13–15% (baseline 14%) — no attributable regression. A cleaner A/B should be re-run on an idle machine if a
  wall-time delta matters.

### Files changed
- `public/global/transformers/av-stack/av-perception.js` — the by-reference publish (see diff).
- `public/global/shipped-global-behavior-library.json` — regenerated.
- `public/exampleWorlds/{self_hunt_flexible,av_fleet_eco,av_maze_escape,av_neural_crowd,av_neural_v3,self_drive_av}/world.json`
  — codeRef checksum + origin.hash refresh (perception only) and the chain's re-export.
- `src/transformers/customCodeTransformer.test.ts` — +3 scheduler held-replay contract tests.
- `src/test/scenarios/av-perception-publish.test.ts` — new, 5 perception publish contract tests.
- `tools/renn-mcp/refresh-example-world-code-refs.ts` — sync-flow tool, now wired into `npm run sync:global-pipeline` (see sync note).
- `package.json` — `sync:global-pipeline` now runs `refresh-example-world-code-refs.ts` before the world export/upgrade steps (follow-up).
- `test-results/av-health/perception-01.json` — health snapshot.

## Task B — fold point memory into the occupancy grid (NOT attempted — STOP per protocol)

A passed the whole verification set, so B was eligible; after honest diagnosis B hits exactly the task's named STOP
condition ("point-based costmap vs grid-based"), so it was not forced:

- The duplicated machinery is `state.sm` (static point map: exact hit coords + 1 m interpolated wall links, permanent,
  unbounded, 16 m buckets → `av.smap {list, ver}` + the ~1000-point window in `av.points`) vs `state.og` (tri-state
  0.5 m occupancy grid → `av.map`). Both are fed by the same per-ray static classification.
- Folding sm into og would change the **content provenance** of both published contracts while keeping their shape:
  - Resolution/geometry: exact hit points + links → cell quantization (oblique walls become staircases; corners stick
    out up to ~cell/2) — clearance math in every consumer shifts at exactly the min-static-gap scale (2.068 median /
    1.393 min baseline).
  - Persistence: sm is permanent (a wall seen once stays forever — maze corridor logic relies on this); og evicts
    tiles around the car under the 600k-cell budget and its dynamic cells decay.
  - Consumers of the point-list semantics: route-planner `fieldHeuristic` goal-distance field (av.smap.list),
    wanderer `goalOpen` (hashes av.smap.list into 2 m cells), route-memory's seen-corridor wall check ("two corridors
    either side of a thin wall never merge" — thin-wall separation would rest on cell occupancy), and the av.points
    costmap hit tests (makeHit/gridFor/search, motion planner ox/oy, speed planner slowR).
- The named gates (catches/trouble/medianPath/staticGap on self_hunt_flexible) judge one world's aggregates and cannot
  judge these semantics; the maze suites would likely catch thin-wall regressions but that acceptance program
  (corridor-separation suite, clearance-equivalence fuzz, eviction-distance sweep) is out of scope for this slice.
- Upside is small and not frame-time: sm accumulation is O(hits) with a cached window, and slice A already removed the
  per-frame copying; the win would be code simplicity and one map instead of two.

Recommended path for a future B: design the consolidated publish as an additive opt-in (grid-derived points with an
equivalence test against the point-based map on recorded worlds) with its own acceptance program before switching any
consumer.

## Guardrails respected
No commits/pushes made; `git add -A` never used; eval.test.ts / kturnChains.test.ts untouched; untracked world PNGs
and handoff-stage-code-refs-20261223.md left alone.
