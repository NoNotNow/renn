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

Grid routing now reuses searches for up to 0.1 s, with early replanning for
nearby static blockers or substantial movement. Grid mode skips unused lane
surveys and region rebuilds are staggered per entity.

On two 600-frame profiles, route memory averaged 2.35–2.75 ms/frame across
cars, down from 4.79–4.96 ms. Profiling adds overhead and frame spikes remain.
The four-seed, 1200-frame health comparison passed the wall-clearance and
aggregate gates. A 0.25 s trial failed wall clearance and was discarded.

## Session log

| Date | Result |
| --- | --- |
| 2026-12-21 | Set Self Hunt Flexible as the default for /improve-car. |
| 2026-12-21 | Reduced grid search frequency and removed unused grid-mode surveying. Verified 34 focused tests and four-seed health. |

## Backlog

Use [the flee handoff](./handoff-flee-improvements.md) for prior investigations.
Record new findings here after each working session.
