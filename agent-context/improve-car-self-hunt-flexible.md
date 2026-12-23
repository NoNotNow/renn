# Improve car — Self Hunt Flexible

## Scope

- World: [self_hunt_flexible](../public/exampleWorlds/self_hunt_flexible/)
- Focus: `entity_1779823253285_brtkx1p` (Player Car copy)
- Pipe: `global_av_autopilot`, shared with the chasers. Bindings differ.
- Goal: evade chasers, navigate labyrinths and obstacles, and resume wanderer
  goals when threats are distant.

## Verification

Read [AV Lab](./feature-av-lab.md) for metrics and diagnostic options.
Reload and reset the world to document poses before each run. Example:

```sh
AVLAB_WORLD=self_hunt_flexible AVLAB_FOCUS=entity_1779823253285_brtkx1p AVLAB_SEEDS=2,6,7 AVLAB_FRAMES=3600 npx vitest run src/test/scenarios/av-lab.diagnostic.test.ts
```

Compare catches, speed, path length and stall/shuttle/jitter frames across
seeds. Inspect trajectories and relevant watch values for the reported issue.
Run `npm run av:quick` for scripted regressions when changing the stack.

## Status

Self Hunt Flexible enables adaptive grid routing on all AV cars. The router
tries 20 m and 60 m corridors toward the target, then an unrestricted search
when progress is insufficient. All passes share the per-search expansion
limit. Below 6 m/s it uses unrestricted routing directly. Other worlds retain
the existing routing by default.

The route planner's planning work is rate-capped (2026-12-23): the goal field
rebuilds on a goal-cell change at most every `fieldGoalEvery` 0.5 s (that
trigger was 97 % of all builds, uncapped), new static knowledge keeps the
`fieldEvery` 0.3 s reaction rate, and no two searches run closer together
than `planMinEvery` 0.5 s (periodic trigger; blocked-ahead / stall replans
keep their own 0.6 s `replanCooldown` — an extra 0.5 s wait there cost 12 m of
the 14 m blocked-ahead lookahead at 25 m/s and shaved the wide-berth test
under 2.5 m). Per-frame route following (carrot tracking, plan advance,
manoeuvre logic) is untouched.

Two 600-frame profiles reduced route-memory mean time from 3.58–3.63 to
1.41–1.53 ms/frame across cars. Route-memory p95 fell from about 28 to
6.8–6.9 ms. Profiling adds overhead and other stages still produce spikes.

The six-seed, 1800-frame health comparison passed. Catches remained at 1,
trouble frames fell from 390 to 30, and median path length rose from 480 to
603 m. An earlier version without the low-speed fallback failed the gate.

The eight-seed, 1800-frame health run after the rate cap (`routecap-01`)
passed: catches 0, trouble frames 0, median path 640 m (up from 554),
median min static gap 2.07 m. Lab profile (seed 1, 900 frames): route
planner mean 0.201 → 0.144 ms (max 27.3 → 17.2), focus chain mean
2.877 → 1.395 ms.

Architecture-cleanup pass (2026-12-23, orchestrated): the route-memory
grid router's boxed-key Map/Set A* is now a typed-scratch search (typed
arrays, open-addressed table, flat binary heap, identical tie-break;
scratch shared by all three adaptive passes), `mapRegions` deadCells is
a packed Uint8 bitmap, and `api.isWatchActive(label)` lets stages skip
dead watch-string assembly (the watch bridge exposes the same
"any consumer active" condition the publish early-out uses). Behavior is
bit-identical: the 8-seed health run (`cleanup-01`) matches `routecap-01`
on every aggregate and per-seed path, and the A* was proven identical on
4800 randomized old-vs-new comparisons. Idle-machine profile (seed 1,
900 frames): route memory mean 0.776 → 0.340 ms (-56 %), p95 19.7 →
6.9 ms (-65 %), focus chain mean 1.395 → 0.860 ms. The architecture
report with the remaining candidates lives at
`/var/folders/cg/87j3kd8s3dqctsflnp71st2w0000gn/T/architecture-review-av-stack-20261223-1347.html`
(temp file — copy into agent-context/ if it should survive reboots).

Remaining-candidates pass (2026-12-23, orchestrated, HEAD 89acb758):
all review candidates except `api.staticBoxes` (user rejected — breaks
the sensing-only rule) are implemented. (2) Route-memory's grid-search
machinery now lives once in `av-grid-search-kernel.js` and is spliced
byte-identically into stages at build time (`@kernel` marker,
drift-guarded); the planner/ego search variants stay private by
design — they are different algorithms. (4) `mapRegions` is a
dirty-tile incremental rebuild (perception tiles carry `ver` counters;
windowed chamfer with edge seeding, bounds-move re-anchoring, exact
fallback): worst-case build 4.47 → 1.60 ms mean at a 589k-cell map,
output-equivalent by construction and by sequence/fuzz tests.
(5) Stage code is stored once: `TransformerConfig.codeRef` references
the shipped library (FNV-1a-64 checksum), every loader accepts both
forms — zero migration; library 3.20 → 0.75 MB, `self_hunt_flexible`
1.48 → 0.96 MB, `self_drive_av` 505 → 17 KB. Standalone exporters emit
the compact form; `sync:global-pipeline` gained
`refresh-example-world-code-refs.ts` (after stage edits, refresh the
worlds' codeRef checksums, then sync). (3) `av.points`/`av.scan` are
published by reference from a double-buffered pool with
`av.pointsVer`/`av.scanVer` (zero steady-state garbage, tick-boundary
guarantees kept); the full point-memory-into-grid consolidation was
evaluated and stopped — consumers depend on point-list semantics
(exact hit coords, thin-wall corridors) the health gates cannot judge.
Every wave's 8-seed health run (`kernel-01`, `regions-01`,
`perception-01`) is bit-identical to `cleanup-01` on every field.
Full suite 4024 passed / 2 known pre-existing failures. An idle-machine
AVLAB_PROFILE A/B of the publish slice is still outstanding
(machine was under load 4.6–5.5).

## Session log

| Date | Result |
| --- | --- |
| 2026-12-23 | Remaining-candidates pass (L1 verify, four sequential subagent waves; staticBoxes skipped per user decision). Wave 1: shared grid-search kernel `av-grid-search-kernel.js` spliced verbatim at build time (`kernel-01` health identical, drift test red-checked both ways) + isWatchActive guards on all 35 remaining stage watch sites. Wave 2: dirty-tile incremental `mapRegions` (perception tile `ver` counters, windowed chamfer, bounds-move re-anchoring, exact fallback; 4.47 → 1.60 ms worst-case build at 589k cells; `regions-01` health identical; equivalence tests mutation-red-checked on write and decay dirty signals — the decay gap was found by L1 mutation and closed). Wave 3: reader-tolerant `codeRef` stage-code storage (zero migration, library -77 %, loud failure on unresolvable refs; full-suite caught a maze exporter-vs-disk two-forms failure the agent's suites missed — fixed by teaching all exporters the compact form). Wave 4: by-reference `av.points`/`av.scan` publish with version counters (`perception-01` health identical, version-bump mutation red-checked) + codeRef checksum refresh wired into `sync:global-pipeline`; full point-map consolidation deliberately stopped (point-list semantics, gates cannot judge). Full suite final: 4024 passed, 2 known pre-existing failures only. Commits 6272ae11..89acb758, all deployed. Leftovers: idle-machine profile A/B of the publish slice; incremental flood fill; `updateWorldFromGlobalLibrary` stale pipe snapshots; optional `av.pointsVer` consumer cache in the route planner. |
| 2026-12-23 | Orchestrated architecture-cleanup pass (L1 verify, two subagents: review + implement). Implemented candidates 1, 4-slice, 6 from the review: typed-scratch A* in the route-memory grid router (-56 % mean, -65 % p95, bit-identical: 4800 randomized comparisons 0 mismatches, 8-seed health identical to routecap-01 on every per-seed path), deadCells Uint8 bitmap (333,518 equivalence checks 0 mismatches, red-checked), api.isWatchActive seam (watch strings skipped when no consumer; red-checked). Full suite 3991 passed / 2 known pre-existing flakes; focused suites 175/175. Remaining candidates (perception consolidation, stage-code dedup, dirty-tile regions, static-geometry prior) are in the review report awaiting decisions. |
| 2026-12-23 | Rate-capped the route planner's planning work: `fieldGoalEvery` 0.5 s for goal-cell field rebuilds (was uncapped, 97 % of builds), `planMinEvery` 0.5 s between searches, `routeInterval` clamped to it. A first version that capped blocked-ahead replans too failed the wide-berth gate (min gap 1.4 m < 2.5); the reaction path keeps its 0.6 s replanCooldown. A version scheduling the whole stage at 2 Hz via framework scheduling failed 8 evasion/maze gates (stale carrot). Evasion, maze, maze-escape, route-memory, av-neural and training-world suites pass; eight-seed health: catches 0, trouble 0, median path 640 m (baseline 554). Verification: `npm run av:quick`, `AVLAB_PROFILE=1 AVLAB_SEEDS=1 AVLAB_FRAMES=900 npx vitest run src/test/scenarios/av-lab.diagnostic.test.ts`, `npm run av:health -- --save <name>`. |
| 2026-12-21 | Combined manual and neural handover paths in both control stages. Three seeds produced identical 108 pose hashes and motion metrics. Evasion and maze suites passed. The neural example export equality test also fails on the original code because its saved binding lacks two memory parameters. |
| 2026-12-21 | Set Self Hunt Flexible as the default for /improve-car. |
| 2026-12-21 | Reduced grid search frequency and removed unused grid-mode surveying. Verified 34 focused tests and four-seed health. |
| 2026-12-21 | Probed target corridors, shorter goals and weighted search in memory. No runtime changes. |
| 2026-12-21 | Enabled adaptive corridors with low-speed fallback. Six-seed health and focused tests passed. |
| 2026-12-21 | Investigated compute budgeting and threading. Existing entity-hashed stage scheduling and region staggering are already available. A two-second region interval showed promising contended profiler timings, but no change was shipped without reliable timing and full-fleet health evidence. See [compute investigation](./transformer-compute-budget.md). |
| 2026-12-21 | Set the focus car's route-memory grid search interval to 0.3 s. Six-seed health passed with catches 1 → 0 and trouble frames 30 → 0. See [compute budget](./transformer-compute-budget.md#route-memory-search-cadence) for measurements and verification. |
| 2026-12-21 | Set the `ground` texture repeat to `[1000, 1000, 10]` on the shipped `composite_1783636514443_xmtbhkm` floor material. World document validates against `world-schema.json`. `hunt_repair2` still uses 526.73. |

## Backlog

Measure remaining region rebuild and perception peaks. Consider a shared
frame budget across cars if per-search limits leave visible spikes.

Use [the flee handoff](./handoff-flee-improvements.md) for prior investigations.
Record new findings here after each working session.
