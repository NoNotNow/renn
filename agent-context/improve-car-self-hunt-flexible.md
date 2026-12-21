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

Two 600-frame profiles reduced route-memory mean time from 3.58–3.63 to
1.41–1.53 ms/frame across cars. Route-memory p95 fell from about 28 to
6.8–6.9 ms. Profiling adds overhead and other stages still produce spikes.

The six-seed, 1800-frame health comparison passed. Catches remained at 1,
trouble frames fell from 390 to 30, and median path length rose from 480 to
603 m. An earlier version without the low-speed fallback failed the gate.

## Session log

| Date | Result |
| --- | --- |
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
