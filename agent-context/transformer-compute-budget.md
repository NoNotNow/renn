# Transformer compute budget

## Scheduling and architecture

Transformer chains execute synchronously in entity order before physics.
Stages share a mutable blackboard and access live Rapier raycasts. Moving the
current-step controller, AEB or physics into a worker would change this
contract. A worker experiment would need immutable snapshots, versioned
results, deterministic ordering and a defined fallback for late results.

The existing `tickEvery` mechanism hashes entity IDs to stagger stages and
holds their last outputs. It can skip impulses and hold object references, so
it is unsuitable for indiscriminate stack-wide decimation. Region rebuilding
already has a staggered initial phase. A shared fleet budget would require
explicit accounting of first plans, recovery and urgent bypasses. Wall-clock
quotas would make replay hardware-dependent.

The current changes preserve full-rate controllers, AEB and physics. They
avoid work within scripts and skip invisible debug drawing. The runtime
capability reports whether the selected entity's line overlay is wired.
Older hosts without that capability retain the original drawing behavior.

## Changes and evidence

- Region analysis previously scanned all adjacent core cells for differing
  region IDs. The preceding four-neighbour flood fill already joins every
  such pair, so the scan always left all regions with zero neighbours.
  Removing the scan preserves the current dead-region classification.
- Perception caches a stale tile's last scanned timestamp and TTL. Writes
  invalidate the cache. Repeated accesses avoid scanning all tile cells.
- Route-memory and perception skip debug-only selection and drawing when
  the line overlay cannot display them. The selected entity still draws.
- A generated-map comparison matched the original region results on 150
  randomized maps. A synthetic mostly-free 200 × 200 map measured 4.909 to
  4.565 ms per build in one run. This isolated result is not a phone benchmark.
- Fresh Self Hunt Flexible runs matched all-entity pose hashes every 50 frames
  through frame 300 for seeds 2 and 6. The 1,800-frame health runs also matched
  all recorded motion metrics on both seeds. The stage version changed as
  expected. Raw local outputs are in `test-results/transformer-budget/`.

An alternating profiler-off desktop benchmark used fresh poses, seeds 2 and 6,
30 warm-up frames and 300 measured frames per run. It ran under concurrent
test load. Average frame means were 11.47 ms before and 12.78 ms after for
seed 2, and 11.06 ms before and 9.69 ms after for seed 6. The mixed result
does not establish an overall frame-rate improvement. The deterministic
reduction in redundant scans and hidden drawing work is the reason for the
change. The benchmark suppressed unrelated missing-pose runtime logging in
both variants.

## Rejected cadence experiment

A 2 s region interval, applied to all 11 AV bindings in a temporary world,
changed behavior substantially. Seed 2 path fell from 591 to 331 m and minimum
static gap from 1.418 to 0.473 m. Seed 6 path rose from 518 to 784 m.
Catches went from 1 to 0 and trouble frames from 30 to 15 across both seeds.
The change was rejected. No cadence setting was shipped.

The initial profiler-on 300-frame measurements across 13 chains identified
perception at 6.2–7.2 ms/frame, route memory at 4.6–4.7 and route planning at
3.7–4.3. The full suite and other checks ran concurrently. These numbers are
noisy, and desktop headless timings cannot establish mobile FPS.

## Verification

```sh
caffeinate -is npx vitest run src/runtime/coordinateOverlayBridge.test.ts src/transformers/customCodeTransformer.test.ts src/transformers/transformerCodeDecl.test.ts src/test/scenarios/av-route-memory.test.ts src/test/scenarios/av-perception-tile-cache.test.ts src/test/scenarios/av-occupancy-map.test.ts
caffeinate -is env AVLAB_WORLD=self_hunt_flexible AVLAB_FOCUS=entity_1779823253285_brtkx1p AVLAB_SEEDS=2,6 AVLAB_FRAMES=1800 AVLAB_MAX_SCENES=0 AVLAB_OUT=test-results/transformer-budget/optimized-health AVLAB_NAME=health AVLAB_HASH=1 npx vitest run src/test/scenarios/av-lab.diagnostic.test.ts
caffeinate -is npx vitest run src/test/scenarios/av-route-memory.integration.test.ts src/test/scenarios/av-fleet-budget.test.ts
caffeinate -is npx tsc --noEmit -p tsconfig.app.json
```

The focused suite passed 6 files and 115 tests. The earlier route-memory,
fleet-budget and transformer suite passed 4 files and 80 tests. The fleet
fixture's eco/full weighted work ratio was 0.311.
The evasion and maze suites passed 36 tests across 2 files.

The standard sync command encountered a tsx IPC permission error. The
equivalent library export and example-world generation/upgrade scripts ran
with `node --import tsx`. The fleet generator also introduced unrelated
`memAdaptive` binding changes, which were removed to preserve existing
world settings. Generated changes retained only stage code and hashes.

## Remaining work

Measure on representative phones with rendering enabled, including frame
p95, physics time, thermal behavior and memory. Profile perception raycasts
and planner field rebuilds before considering a shared budget or worker
architecture. Preserve deterministic replay and safety-critical cadence.

## Mobile-first architecture roadmap

### Frame targets

30 fps allows 33.3 ms per frame and 60 fps allows 16.7 ms. As an initial
planning example, reserve 20% headroom for variance. At 30 fps, allocate
10 ms to rendering, 5 ms to physics, 8 ms to scripts and planning, and
3.7 ms to other work. At 60 fps, try 5 ms, 2.5 ms, 4 ms and 1.8 ms
respectively. These are illustrative allocations, not measured phone results.
CPU and GPU overlap, so verify their timings separately. Keep the fixed
simulation step and bound catch-up work in `sceneFrameLoop.ts`.

### Stages

1. **Reduce exact work.** In `av-perception.js`, avoid repeated stale-tile
   scans and per-cell string lookups in `occTileAt` and `occMarkFree`.
   In `av-route-memory.js`, reuse region raster scratch space and rebuild
   only when relevant cell classifications change. In `av-route-planner.js`,
   reuse scratch arrays for `gridFor`, `buildClearField` and `ensureField`.
   Invalidate caches when their actual inputs change. Gate debug selection
   and drawing on visualization being active. Verify identical outputs and
   all-entity pose hashes before claiming equivalence.
2. **Share only equivalent inputs.** Physics broadphase data may be shared
   behind the raycast interface. Cache ray results only for identical query
   geometry, filters, exclusions and physics-step revision. Keep each car's
   observed map, visibility, trails, TTLs and goals separate. Shared static
   geometry must never reveal unobserved walls to a car.
3. **Budget expensive planning across cars.** Extract resumable search state
   from `gridPlan` and `adaptiveGridPlan` in `av-route-memory.js`, and
   separately budget goal-field construction in `ensureField`. Preserve heap
   ordering and pass limits. A deterministic per-step coordinator can allocate
   expansion and field-cell tokens with deadlines and fairness. Hold and
   revalidate the last route while work proceeds. Goal changes, invalid routes
   and stuck recovery need explicit urgent handling. Revalidate relevant static
   cells instead of restarting on every free-cell update. Keep perception,
   motion, AEB and controls synchronous. Measure backlog age, bypasses and
   maximum work per step alongside health metrics.
4. **Consider a worker for the pure planner.** The current chains run
   synchronously in `renderItemRegistry.ts` before physics. Arbitrary custom
   scripts use live raycasts and mutable blackboards. A worker could instead
   accept owned copies of per-agent occupancy tile deltas, map and goal
   versions, start pose and parameters. Return path, cost, reachability,
   request ID and versions. Reject stale or unsafe results on the main
   thread, coalesce superseded requests and bound the queue. Never transfer
   live map buffers. Use the same pure kernel synchronously for deterministic
   headless runs and test late and out-of-order results.

### Mobile verification

Reload document poses for every seed. For exact changes compare outputs and
all-entity pose hashes. For scheduling changes compare fleet catches, static
contacts, trouble frames, speed, path length and worst-car results across
multiple seeds, including maze, evasion and stuck cases. Run focused route
and occupancy tests, `av:health`, `av:quick` and fleet budget tests. Record
profiler-off frame p50/p95/p99 and maximum, with separate stage work,
allocation and GC measurements. Repeat in isolation.

On real midrange Android Chrome and iPhone Safari, reload the same world and
camera, then run 5–10 minute crowded and maze sessions at both targets. Use
remote browser performance traces where available to record dropped frames,
CPU and GPU timings, long tasks and thermal degradation. Headless results
establish behavior and work counts; they cannot establish phone FPS.

## Isolated repeat after the regression suite

Two fresh 600-frame samples per version and seed, alternating old/new/new/old
with 30 warm-up frames and profiling off, measured mean frame time 10.115 →
9.728 ms (3.8% lower). Mean of the individual run p95 values was 29.612 →
30.714 ms (3.7% higher). Seed 2 mean was 9.595 → 9.156 ms and seed 6 was
10.635 → 10.300 ms. The local benchmark artifacts are
`test-results/transformer-budget/isolated-frame-benchmark.{json,log,ts}`.
The reduced average cost is encouraging, but the long-frame problem remains.
The full test suite had 99 failures vs 100 in the baseline, with no new failing
files. Build and typecheck passed.

## Route-memory search cadence

The focus car in Self Hunt Flexible uses `memPlanEvery: 0.3` seconds. Other
bindings retain their existing settings and the stage default remains 0.1 s.
In Builder, open **File → Example Worlds → Self Hunt Flexible**, select **Player
Car copy**, open Workspace with **Shift+Escape**, and select **AV Route memory**
in the autopilot pipeline. Open **Configure**, then the advanced **Area memory →
Grid search interval** parameter. The effective value comes from the pipe
binding for this car. The stage reference describes the parameter and its scope.

The interval uses simulation time. A cached search is reused only while the
car and goal remain within 5 m of their search positions, the map and search
settings still match, and the next part of the path has no static blocker.
A changed region analysis can also invalidate it earlier. The local planner
keeps its existing cadence. Controls and AEB still run every simulation step.
The separate `tickEvery` setting skips whole stage executions and holds their
outputs. The existing perception (3), route planner (4), and motion/speed
planner (2) intervals are unchanged.

On seeds 2 and 6, 600-frame searches fell from 79 to 42 and 80 to 46. The
six-seed 1,800-frame health gate (1, 2, 3, 6, 7, 8) passed. Catches changed
1 → 0, trouble frames 30 → 0, median path 554.412 → 586.958 m, and minimum
static gap 0.825 → 0.783 m. The median minimum gap changed 1.337 → 1.142 m.

An isolated profiler-off desktop benchmark alternated intervals on seeds 2
and 6, with 30 warm-up and 600 measured frames per run. Mean frame time was
6.665 → 5.514 ms and mean run p95 was 21.280 → 12.943 ms. These measurements
include the resulting trajectory changes and do not establish phone FPS.
The benchmark and fleet diagnostic are opt-in Vitest tests.

```sh
caffeinate -is env AV_SCHED_DIAG=1 AV_SCHED_SEEDS=2,6 AV_SCHED_FRAMES=600 AV_SCHED_INTERVAL=0.3 npx vitest run src/test/scenarios/av-scheduling.diagnostic.test.ts
caffeinate -is env AV_SCHED_BENCH=1 npx vitest run src/test/scenarios/av-scheduling.benchmark.test.ts
caffeinate -is env AVHEALTH_SEEDS=1,2,3,6,7,8 AVHEALTH_FRAMES=1800 AVHEALTH_PARAMS='{"memPlanEvery":0.1}' node tools/av-health.mjs --save scheduling-baseline
caffeinate -is env AVHEALTH_SEEDS=1,2,3,6,7,8 AVHEALTH_FRAMES=1800 AVHEALTH_PARAMS='{"memPlanEvery":0.3}' node tools/av-health.mjs --save scheduling-03 --compare scheduling-baseline
```

Frame stats now accumulate every simulation substep into the animation-frame
breakdown, include the simulation step count, and derive FPS from the raw
animation callback interval. The occupancy grid also caches its most recent
successful tile lookup and invalidates that cache on eviction. The final
production build and TypeScript check passed. The full suite recorded 3,857
passes, 98 failures, and 81 skips with no new failing files compared with
its baseline. The regression test for cumulative timing failed on the old
implementation and passed after the fix was restored.


## Stagger custom pipes across animation frames

A configurable `tickEveryFrame` parameter supplements the existing physics-step
`tickEvery` parameter. Set it on a custom stage or a pipe scope in Workspace
Configure. Equal-cadence custom members of an entity share its stable phase, so
independent entities distribute planning across animation callbacks. Built-in
presets remain at their original cadence. The AV Route planner and AV Local
planner scopes expose these settings directly.

- `tickEveryFrame: 0` uses the existing physics-step cadence.
- `tickEveryFrame: 1` runs a stage once per animation frame even if physics
  takes several catch-up steps. Higher values spread entities across frames.
- `tickMaxDt` optionally forces an earlier refresh on a distinct animation
  frame after an accumulated simulation-time interval. Zero disables it.

The first invocation initializes the stage immediately. Controlled entities
and chains woken by held input can bypass the schedule. Skipped calls hold
previous blackboard contributions and continuous force, torque, and color.
Impulses, pose overrides, rotation increments, and early-exit decisions are
not repeated by frame scheduling. Accumulated simulation dt is passed to the
next invocation. Keep sensing, controls and AEB at their appropriate cadence;
configure the planning scopes individually. The deadline is cooperative and
cannot interrupt a long synchronous script. A low display FPS also lowers
frame-scheduled update frequency unless the deadline forces a refresh.

In a two-physics-step-per-frame experiment, using the existing stage interval
as `tickEveryFrame` halved selected stage calls but reduced path progress.
Using `ceil(tickEvery / 2)` instead preserved a closer simulation cadence.
Across two fresh 1,800-step seeds, selected stage calls fell 36,310 → 34,662
(4.5%) and steady peak calls per animation frame fell 45 → 43. Path lengths
rose 550 → 677 m and 623 → 792 m, with zero catches and zero motion trouble
in all four runs. Approximate minimum chaser hull gaps fell from 59.9 to 28.8 m
and 5.2 to 4.5 m. This experiment did not measure static clearance, and the
cadence remains opt-in because it depends on display rate. Existing example
world cadence defaults remain unchanged.

Reproduce the headless timing comparison with:

```sh
caffeinate -is env PIPE_FRAME_BENCH=1 PIPE_FRAME_BENCH_STEPS=2 PIPE_FRAME_BENCH_FRAMES=300 npx vitest run src/test/scenarios/pipe-frame-scheduling.benchmark.test.ts
```

The alternating 300-frame timing benchmark measured average mean frame time
14.07 → 14.28 ms and average run p95 34.68 → 30.30 ms; results varied widely,
including a slow first baseline run while other workspace activity was present.
Use deterministic call counts for the scheduling reduction and verify timing on
the target device. The setting does not impose a hard CPU-time limit.

Validation completed on 2026-12-22. TypeScript and production build passed.
The full regression suite passed 3,866 tests, with 98 existing failures and
82 skips (no new failing files). The eight direct scheduler tests passed;
two failed against the pre-correction scheduler in an isolated red-check,
covering once-per-frame cadence 1 and held early-exit decisions.
