# Example Worlds and Test Fixtures

## Global transformers and pipes (`public/global/`)

Shared **custom transformer source** and **pipe manifests** for the self-driving car stack. Headless tests, example worlds, and `hunt_repair2` all read the same files under [`public/global/`](../public/global/).

| Path | Role |
|------|------|
| [`public/global/transformers/self-driving-car/`](../public/global/transformers/self-driving-car/) | `umlenker.js`, `direction.js`, `auto-brake.js`, `target-line-visualizer.js` |
| [`public/global/pipes/self-driving-car-pipe3.json`](../public/global/pipes/self-driving-car-pipe3.json) | Pipe3 stage order + hunt vs fixture stage-id bindings |

**Sync after patch edits:** `npm run sync:global-pipeline` — copies `tools/renn-mcp/patches/` → global transformers, updates manifest checksums, syncs `hunt_repair2`, re-exports the fixture-built example worlds (`self_drive_av`, `av_fleet_eco`).

On another browser/port: **File → Example Worlds** (loads exported `world.json` with embedded registry). **Organize → Global → Pipes** lists shipped defaults from [`shipped-global-behavior-library.json`](../public/global/shipped-global-behavior-library.json) (auto-merged into IndexedDB on Builder open). Fetch raw stage JS from `/global/transformers/self-driving-car/` when debugging.

## Folder Structure (`public/exampleWorlds/`)

Example worlds are stored in [`public/exampleWorlds/`](../public/exampleWorlds/) and can be opened via **File → Example Worlds** menu in the Builder. Each id is a folder name that contains at least `world.json`; GLB-heavy exports also need an `assets/` tree (same layout as a Builder **Export** zip).

**Shareable links** (`src/utils/exampleWorldUrlParam.ts`, wired in `src/pages/Builder.tsx`): opening an example world writes `?example=<id>` into the address bar; `&entity=<entityId>` (first selected entity) and `&tool=<gizmo mode>` (`translate`, `rotate`, `scale`, `transform`, `paint`, `visualize` = Visualize custom transformer variables) follow the Builder state live (`history.replaceState`). Starting the Builder with such a URL loads the world and restores selection + tool (unknown entity / tool are dropped). Opening any other project (IndexedDB, New, import) removes the params.

**Discovery:** In dev, the Builder menu loads ids from `GET /__renn-agent/dev/example-worlds` (folders under `public/exampleWorlds/` with `world.json`). Production builds use the same folder set at compile time. Agent/MCP code uses `listAgentDevExampleWorldIds()` — never a hardcoded id list in `src/` or `tools/`.

### Editing a repository world in synced mode

With `npm run dev`, use **File → Open Synced World** to open an existing example-world folder for editing. A direct local URL is `http://localhost:5173/renn/?example=<id>&sync=1`. The project title displays **Synced** and **File → Save to Repository** (Ctrl/Cmd+S) writes the live document and its project assets back to the same folder using the authenticated dev import endpoint. Reload reads the folder again. **Save As** creates a browser project and exits synced mode. Review the resulting files with `git diff` before committing. The synced mode is available on the local dev server.

### Adding a world from Export

1. In Builder: **Export** (zip with `world.json` + `assets/`).
2. Unpack into `public/exampleWorlds/<id>/` (choose a stable folder name = `exampleWorldId`).
3. Do **not** commit large GLB binaries unless the team wants them in git.
4. **Agent Chrome cannot download exports:** use MCP `export_saved_project_to_example_world` or `npx tsx tools/renn-mcp/agent-export-saved-to-example-world.ts` (see below).
5. Reload dev (or wait for the Example Worlds menu fetch in dev) — **File → Example Worlds**, MCP `load_example_world`, or `npm run agent:work-on-project -- --example-world <id>`.

Browser and MCP loaders fetch `world.json` and hydrate blobs from `exampleWorlds/<id>/assets/` via `loadExampleWorldFromPublicBase` (attach) and `loadAgentExampleWorldFromDisk` (headless Node).

### Shipped examples (may change)

| World | Folder | Notes |
|-------|--------|--------|
| `sky_steps` | [`public/exampleWorlds/sky_steps/`](../public/exampleWorlds/sky_steps/) | Cathedral parkour. Regenerate with `node scripts/generate-sky-steps.mjs`. Decorative boxes are baked into spatial GLB batches. The walkable transept shell retains its box colliders through `compoundBoxes`. Verify with `node --test scripts/sky-steps-merge.test.mjs scripts/sky-steps-shipped.test.mjs` and the Sky Steps traversal tests. |
| `hunt` | [`public/exampleWorlds/hunt/`](../public/exampleWorlds/hunt/) | Includes GLB assets |
| `terrace_village` | [`public/exampleWorlds/terrace_village/`](../public/exampleWorlds/terrace_village/) | On-foot village parkour with rooftop running jumps, a side ledge route, and a high lookout. W/S move, A/D turn, Up jumps or climbs, Down crouches, Shift walks. Regenerate with `node scripts/generate-terrace-village.mjs`. |
| `world1` | [`public/exampleWorlds/world1/`](../public/exampleWorlds/world1/) | General example |
| `hunt_repair2` | [`public/exampleWorlds/hunt_repair2/`](../public/exampleWorlds/hunt_repair2/) | Large repair/hunt scene (660+ entities); exported via agent disk import |
| `self_drive_av` | [`public/exampleWorlds/self_drive_av/`](../public/exampleWorlds/self_drive_av/) | Parkour course driven by the industry-style **AV stack** (nested pipes: sense / plan / control / safety, Hybrid-A* manoeuvre planner). See [feature-av-stack.md](./feature-av-stack.md). Regenerate: `npx tsx tools/renn-mcp/export-self-drive-av-example-world.ts` |
| `world_default` | [`public/exampleWorlds/world_default/`](../public/exampleWorlds/world_default/) | Copy of the default static project [`public/world/world.json`](../public/world/world.json) (373 entities), which the Builder UI never loaded (`loadWorldFromStatic` is only used by tests). Its asset paths point at `../../world/assets/` so the 97 MB asset folder is not duplicated. Edit the source in `public/world/`, re-copy when it changes. |
| `av_fleet_eco` | [`public/exampleWorlds/av_fleet_eco/`](../public/exampleWorlds/av_fleet_eco/) | 7 AV cars (budget `eco`) on open ground with 4 low walls, `spread` layout of `buildFleetWorld` (`src/test/fixtures/avFleet.ts`). Every car runs the global AV autopilot pipe; each has its own `wanderer` goal stage (fixed point ~260 m away) and car2 actuator. Camera follows the first car. Headless smoke: `src/test/scenarios/agent-example-world-av-fleet.integration.test.ts`. Regenerate: `npx tsx tools/renn-mcp/export-av-fleet-example-world.ts` or `npm run sync:global-pipeline` |
| `policy_drive_field`, `policy_drive_slalom`, `policy_drive_maze` | [`public/exampleWorlds/policy_drive_*/`](../public/exampleWorlds/) | **Evolved neural driving policy** ([feature-policy-evolution.md](./feature-policy-evolution.md)): one world per course kind, each car driven only by the shipped policy weights (`src/policyEvolution/shippedPolicy.json`, 252 numbers, custom stage + unchanged `car2`). `_field`: held-out `field:1001` (open ground, scattered boxes); `_slalom`: `slalom:1001` (narrowing corridor with pillars); `_maze`: four held-out mazes `maze:1001`-`1004` side by side (220 m apart, 6x6 cells, goal chain = shortest route), steep third-person camera following the first car (use the free camera for the others). Camera must use `mode: 'thirdPerson'` (an unknown mode renders a black view). Source: `src/policyEvolution/` (`courses.ts`, `exampleWorld.ts`). Tests: `src/policyEvolution/exampleWorld.test.ts` (disk == exporter, every car drives off). Regenerate after `tools/policy-evolution/ship.ts`: `npx tsx tools/renn-mcp/export-policy-drive-example-world.ts` (also removes the retired combined `policy_drive`) |
| `policy_chains_field`, `policy_chains_slalom`, `policy_chains_maze`, `policy_chains_crowd` | [`public/exampleWorlds/policy_chains_*/`](../public/exampleWorlds/) | **v2 command-following net** (`src/policyEvolution/shippedPolicyV2.json`, `POLICY_STAGE_CODE_V2`, [spec](./spec-command-chains.md)) driving DIFFERENT target-vector chains through the SAME setup: one held-out setup per kind (first accepted seed from 1001, canonical start: `field:1001@0.3`, `slalom:1001`, `maze:1009`, `crowd:1001` (crowd pin re-set 2026-10-15: `crowd:1002` — the old pin — enumerates 0 chains at the simplify-3.5 route loosening; crowd 1002-1004 have < 2 chains); maze 1001-1008 have < 2 chains), every chain of it in its own copy of the setup (x offsets 100/110/160/110 m), one car per copy. Floating coloured slabs (9 m up, above walls, cars and the 0.5 m rays; colour = chain) mark each chain's waypoints. Third-person camera follows chain 0's car (maze: steep). Headless outcomes with the shipped net (seed-fixed, not cherry-picked): field finish/finish/crash/crash, slalom finish/finish, maze offcourse/finish, crowd finish/crash (see `exampleWorld.test.ts` log). Source/test: `src/policyEvolution/exampleWorld.ts` (`POLICY_CHAINS_EXAMPLE_WORLDS`), `exampleWorld.test.ts`; exporter `tools/renn-mcp/export-policy-drive-example-world.ts` |
| `policy_v3_free`, `policy_v3_bay`, `policy_v3_corridor` | [`public/exampleWorlds/policy_v3_*/`](../public/exampleWorlds/) | **v3 forward AND reverse net** (`POLICY_STAGE_CODE_V3`, [spec v3](./spec-command-chains.md)). Same pattern as `policy_chains_*`: ONE HOLDOUT setup per kind (first accepted seed from 1001, no cherry-picking: `free:1001`, `bay:1001`, `corridor:1001`), every direction chain of it (free: 4 chains incl. reversal legs; bay: 3 exits after driving into the dead end; corridor: 3 forward/back chains) in its own copy (x spacing 240/130/60 m), one car per copy, leg-wise `legEnds`/`offM` handed to the stage. Floating slabs (9 m up) mark the waypoints, colour per chain; PURPLE slabs = legs whose aim points backwards (reverse legs). **Weights: `src/policyEvolution/shippedPolicyV3.json` if it exists, otherwise an UNTRAINED PLACEHOLDER (deterministic random 24-hidden genome, a static `placeholder_note` entity says so; the hand-wired `reverserV3` cannot be a genome) - the cars drive randomly until a v3 net is shipped.** Re-run the exporter after every ship (`npx tsx tools/renn-mcp/export-policy-drive-example-world.ts`; the test fails while disk differs). Test: disk == exporter, markers above 6 m, simulates without throwing; with shipped V3 weights every car must leave its start by > 8 m (not asserted for the placeholder). Source: `exampleWorld.ts` (`POLICY_V3_EXAMPLE_WORLDS`) |
| `wf_<kind>_<n>` | [`public/exampleWorlds/wf_*/`](../public/exampleWorlds/) | **Widen-freeze candidate worlds** ([feature-policy-evolution.md](./feature-policy-evolution.md)): the trained widen-freeze candidates on the HOLDOUT setups of the eval band — kinds `rslalom, deadend, gates, dense, maze, crux, bay, crowd, free, blockade, blocks` × the first 3 accepted holdout seeds each (the SAME setups `wf-pipeline-A.final-report.json` reports on, `holdoutV3Episodes(3)`), every chain of a setup in its own copy with one car each (chain markers above, reverse legs purple, `candidate_note` names candidate + setup; the `blockade`/`blocks` chains are the DIRECT start -> target lines THROUGH the obstacles since 2026-10-15 — direct-line guidance, `DIRECT_LINE_KINDS` in `src/policyEvolution/chains.ts`: the planner only gates solvability, the net must find the detour itself). The BAKED candidate is the manifest entry with `bakeWorlds` (`public/policy-evolution/wf-candidates.json`: pipeline-A final gen 1500, H=32); the OTHER candidates (warm baseline v3cruxnose gen 3575, later stretches) drive the SAME worlds through the candidate chips of the training dialogs (`export-maze-candidates.ts` merges the manifest into `candidates.json`; `applyMazeCandidate` accepts any v3-shaped hidden size). **NOT in the File → Example Worlds menu** (excluded via `isWfCandidateWorldId`): reachable only through **File → "Training…" → tab "Widen-freeze"** (the training section of the right sidebar) — a third `TrainingSet` descriptor (`WF_TRAINING_SET`, `src/components/trainingSets.ts`) served by the same parameterized `MazeTrainingDialog`; per-world `meta.json` + `route_<i>.svg` tiles (headless per-chain scores of the baked candidate, noise 0) follow the maze training worlds conventions. Adding a stretch candidate = a manifest entry (pre-registered entries whose genome file is missing are skipped) + `npx tsx tools/renn-mcp/export-wf-candidate-example-worlds.ts` (+ `npx tsx tools/policy-evolution/export-maze-candidates.ts` for the chip). Source: `src/policyEvolution/wfCandidates.ts` (app-safe naming/meta) + `wfCandidateWorlds.ts` (node builder). Tests: `src/policyEvolution/wfCandidateWorlds.test.ts` (disk == exporter, eval-band setups, headless drive) |
| `av_maze_escape` | [`public/exampleWorlds/av_maze_escape/`](../public/exampleWorlds/av_maze_escape/) | **Maze escape for AV speed optimisation**: seeded 8x8 recursive-backtracker maze (maze seed 7, 15 m pitch = 14 m corridors, walls 1 m thick x 1.5 m high, ~10% of the interior walls removed for loops, one exit gate on the north perimeter), the `self_hunt_flexible` AV car (copied exactly as the scripted-scenario arena does: pipe binding + all params, `saver` off, no `threatIds`, **plus the evolved default car params** `MAZE_ESCAPE_DEFAULT_CAR_PARAMS` = set H2 c870 (run run-muzksopu) from `src/avEvolution/maze/mazeEscapeDefaultCar.json`, merged after the pinned maze params; HOLDOUT-24 18.1 s mean, 24/24, 0 contacts; see feature-av-evolution.md; goal = wanderer perimeter collapsed onto one point 25 m behind the gate, flat yellow marker). Source: `src/avEvolution/maze/` (`generateMaze`, `listMazeEpisodes()` = TRAIN/HOLDOUT episode specs `{key, mazeSeed, startCell, startYaw}`, `buildMazeEpisodeWorld`). Tests: `src/avEvolution/maze/maze.test.ts` (always on, world equals exporter output); baseline of the current car params: `AV_MAZE_BASELINE=1 npx vitest run src/test/scenarios/av-maze-escape-baseline.diagnostic.test.ts` -> `test-results/av-maze-escape/baseline.json`. **`mazeProfile` is pinned `null`** (`MAZE_PINNED_CAR_PARAMS`; guards against any maze profile on the copied `self_hunt_flexible` binding overriding the evolved genes in-maze). Regenerate: `npx tsx tools/renn-mcp/export-av-maze-escape-example-world.ts` (rerun after `npm run sync:global-pipeline` / car or library changes in `self_hunt_flexible`) |
| `av_neural_crowd` | [`public/exampleWorlds/av_neural_crowd/`](../public/exampleWorlds/av_neural_crowd/) | **Neural drive mode of the AV car (Phase 1 of [plan-policy-in-av-car.md](./plan-policy-in-av-car.md))**: the `self_hunt_flexible` AV car (4 x 8, copied as the scripted-scenario arena does) in the static `parked-gauntlet` crowd case (two staggered rows of 14 parked 4 x 8 cars between side walls, walls 8.3 m off the axis, goal 250 m ahead, flat yellow marker) with binding `neuralMode: 'auto'` + the crowd trigger thresholds `NEURAL_CROWD_TRIGGER` (the plan's default thresholds never fire here). The shipped v1 policy (zero-padded to the v2 net) takes over for a few seconds inside the gauntlet (violet status mast + violet line to the aim point, watch `av.neural` / `av.neural.n`) and hands back on the open road. Thresholds are NOT tuned; the net was trained on goals, not on the AV's route carrots (see feature-av-stack.md 'Neural drive mode'). Source: `src/test/fixtures/avCrowdCases.ts` (`buildNeuralCrowdExampleWorld`, cases `AV_CROWD_CASES`). Tests: `src/test/scenarios/av-neural.integration.test.ts` (world equals exporter output). Regenerate: `npx tsx tools/renn-mcp/export-av-neural-example-world.ts` (rerun after `npm run sync:global-pipeline` / library changes) |
| `av_neural_v3` | [`public/exampleWorlds/av_neural_v3/`](../public/exampleWorlds/av_neural_v3/) | **The v3 net (forward AND reverse) backs the AV car out of a dead-end bay.** The car is parked nose-first (2 m from the end wall) in a closed 13 m x 12 m bay (no U-turn possible), the goal lies on open ground ahead-right of the bay mouth (45, -20), so the only way is: reverse out, then go on. Binding: `neuralMode: 'always'`, `neuralPolicy: 'v3'`, `neuralReverse: true`, `neuralVMax: 15`, `neuralRevMaxM: 40` (default 12 m ends the reversing before the route turns forward: stall) and the classic reverse manoeuvres OFF (`maneuverEntrySpeed: 0`, `stuckTime`/`crawlTime: 8`; with them on, the classic planner backs out within a frame and the neural stage never drives: measured). The stage carries the v3 weights as `params.wV3` (refreshed by `upgrade-example-worlds-library.ts` from `avNeuralWeightsV3.json`). Watch `av.neural` and `av.neural.n` (`dir` fwd/rev, reversed metres). **Why the old version (the crowd gauntlet with v3 params) showed nothing:** its side walls end at z = -20 and -240, the route simply drives AROUND the whole gauntlet (x ~ 12-17 m outside the walls), nothing ever blocks it, so no takeover reason or reversal. Measured now (headless, from disk, defined start): neural on from t = 0, reverses (dir `rev`, 40 m of it, the net also drives the whole way to the goal in reverse), 0 wall contact frames, goal reached at 19.4 s (net hands back once on a 3 s stall, then takes over again). Source: `buildNeuralV3ExampleWorld` / `deadEndBay` in `src/test/fixtures/avCrowdCases.ts` (`av_neural_crowd` is untouched). Tests: `src/test/scenarios/av-neural-v3-world.test.ts` (disk == exporter; from disk: on, `rev` frames, rev > 1 m, no wall contact, goal within 25 s). Regenerate: `npx tsx tools/renn-mcp/export-av-neural-example-world.ts av_neural_v3` (no argument = all worlds of the exporter), then `npm run sync:global-pipeline` |
| `self_hunt_flexible` | [`public/exampleWorlds/self_hunt_flexible/`](../public/exampleWorlds/self_hunt_flexible/) | **Pursuit with a labyrinth**: the AV car (`entity_1779823253285_brtkx1p`, its pipeline is owned by the AV stack) flees 10 chasers that run the **same AV pipe** (`global_av_autopilot`, `budget: "eco"`, no `threatIds`, same tuning as the AV minus the flee params; `goalTolerance` 1.5 / `goalReach` 2) with a `follow` goal-source stage (`hunt_chase_av` / `hunt_chase_leader`, speed 40, `isFinal: false` so the speed planner never brakes for arrival or holds, `leadTime` 1.0 s / 0.3 s = aim at the predicted target position; the follow preset gained `leadTime` + `isFinal` params; with the old final goal + 6 m tolerance the pack held ~6 m away, lab 8 seeds: catches 0, min dist 6.7 m -> 1 catch, min 4.7 m, hunt-game test asserts < 5 m with determinism seed 8) and their own car2 actuator `hunt_chaser_car` (power 400, so the pack is not faster than before). `car` (Player Car, key `1` takeover) keeps the legacy pipe `pipe_1780343603350` (its `vis2`/`AutoBrake` stages are guarded against a missing `input.target`; they used to throw ~560 'undefined pose/distance' errors since `car` has no target param). Cost (2026-10-05): the 11 AV-pipe cars cost ~3900 weighted work/frame (~340 each), ~11x the AV alone; AV lab wall time for 4 seeds x 1800 frames 156 s -> 348 s. Pack: 4 hunters follow the AV directly, 5 trail the orange leader (`..._wy2smf6`), which targets the AV; each has a static distinct hue. Press `1` in Play to take over a chaser (input stage on `car` / `Player ROT`). No score/referee/pressure ramp/danger tint/beacon any more (removed again; the pack has no extra drive beyond its pipe). Pack cars used to carry the pipe **and** a decoupled entity-level copy of all 8 stages; only the pipe remains, (legacy: the `Target` id came from the stack-binding param; now the `follow` stage's `targetEntityId`). Lab/test chaser detection = AV-pipe car without `threatIds` that has a `follow` stage (`AVLAB_CHASER_PIPE` regex overrides). **Walls** (`wall_*` entities, static boxes, 1.5 m high x 1 m thick, same green material/friction/restitution as the older `box green 1 copy copy` walls, all axis-aligned or yawed only): maze A (6x6 cells, x -210..-120, z 240..330), maze B (7x5, x 70..175, z 270..345), maze C (4x4, x -310..-250, z 60..120), plus four large labyrinths with 14 m corridors, loops and 3 gates each (`wall_maze_D_*..G_*`, 151 walls, seeded recursive backtracker): D 8x10 cells x -371..-258, z 210..351; E 9x8 x 203..330, z 273..386; F 8x8 x 217..330, z -420..-307; G 10x8 x -441..-300, z -441..-328 (AV `fleeArea` widened to +-450 so it can enter them; >= 15 m from cars, >= 6 m from props) with 14 m corridors, dead ends, a few loops and 2-3 gates each; two long block walls between pack and AV (z 125 and z 150); two 16 m-wide U traps (opening south at x -20, z 215..250; opening west at x 175..205, z 133..149); an S chicane of 5 gates with 14 m gaps (x 190..320, z 20..164); a funnel (throat 14 m) at x 120..180, z -90..-40; a zig-zag at x -270..-140, z -100..-10. All cars keep >= 15 m from every wall; props that overlapped walls were relocated. There is no arena perimeter wall (open ground). **Scripts**: only `hinnstellen` (onTimer 3 s, flips an upside-down/lying car upright via `ctx.resetRotation()`) remains in `world.scripts`, attached to all 13 cars (AV, 11 chasers, `car`, Player ROT); the score/damage/GAME OVER `collision` script, an empty onUpdate script and dangling `script`/`timer` refs were removed. **Hazards**: no dynamic prop intersects or rests on a wall (2 m gap, tested); the 283 m `pyramid blue 1` now stands on the ground at (-1000, -540), far outside the maze area, instead of hovering over the walls. Headless check: `src/test/scenarios/hunt-game.integration.test.ts` (pipelines once, no referee leftovers, wall clearance, no dynamic prop on/in a wall, scripts, 1800 frames simulate). AV lab: `AVLAB_WORLD=self_hunt_flexible AVLAB_FOCUS=entity_1779823253285_brtkx1p`. AV car params for the labyrinth: `staticMap`, `fieldHeuristic`, `routeClearance`, **`budget: "eco"`** (economy mode incl. calm-cruise `scanFocus`; set `"full"` for the old behaviour; the full-budget suites and the pursuit sweep pin `full` explicitly), `maneuverRunSpeed` 7, `handbackMargin` 0.9, `fleeStoppedSpeed` 1.5 (see feature-av-stack.md, CPU budget and Maze routing).  **Keep right (2026-10-05): all 11 AV-pipe cars run `passSide: "right"`** (oncoming non-threat traffic is passed with the other car on the left; chasers carry `passIgnoreIds: [their follow target]`, the AV excludes the chasers through `threatIds`; feature-av-stack.md "Keep right when passing"; `"off"` or unset = old behaviour). **CPU (2026-10-05): all 11 AV cars run budget `saver`** (`budget: "eco"` + `saver: true` + `scopeParams` with `tickEvery` 3 / 4 / 2 for perception / route planner / motion + speed planner, see feature-av-stack.md "Saver budget"); Watch panel rows `av.budget` / `av.ms` on every car; `av-perf.diagnostic.test.ts` prints the per-frame ms split. Scripted scenario suites copy the car but drop the scopes and pin their own budget. **Goal display + score/damage (2026-10-05):** AV binding params `goalViz: true` (lime mast + ring at its goal, orange carrot + route chain, Builder visualize / `debugTargetLineEntityId` only), `hud: true` (HUD feed), `goalReachDist: 31`: **score +1** when the wanderer replaces its goal with the car within 31 m (flee goals never count), **damage +1** per chaser approach episode (`damageDist` 8 m centre distance, re-armed above `damageClear` 14 m). No world script involved (the collision / GAME OVER script stays removed); enable View -> Game HUD in the Builder to see green score / red damage. Test `hunt-game-score.integration.test.ts`; details in feature-av-stack.md 'Debug overlay'. **Maze-region profile:** none shipped (opt-in `mazeProfile` mechanism exists; hand-picked values reverted 2026-10-08, feature-av-evolution.md 'Transfer to self_hunt_flexible'). **Maze module (2026-10-07):** all 11 AV cars run `mazeModule: true` (in a confined space the flee goal is a waypoint on the least-resistance route to the nearest reachable exit; watch `av.maze`, violet route in the overlay; feature-av-stack.md 'Maze module'; `av_fleet_eco` inherits it through the sync). |

Removed: the small legacy Pipe3 scenes `self_drive_cube`, `self_drive_cylinder`, `self_drive_parkour`, `self_drive_parkour_beside` (headless tests build them from `src/test/fixtures/selfDrivingCarWorld.ts`, not from JSON).

### Agent / MCP worlds → example menu

Any world agents tune via MCP attach should also exist under `public/exampleWorlds/<id>/` so **File → Example Worlds** and `load_example_world` match what Play tests. Rule: [`.cursor/rules/agent-mcp-example-world-sync.mdc`](../.cursor/rules/agent-mcp-example-world-sync.mdc).

### Legacy Example

The example file lives at [`examples/airplane-world.json`](../examples/airplane-world.json). Load it in the Builder to test. (The filename is historical; the scene uses **registry-supported** transformers only.)

## airplane-world.json

Four entities:

| Entity | Body type | Transformers | Purpose |
|--------|-----------|----------------|---------|
| `ground` | static | none | Floor |
| `airplane` | dynamic | `input` + `car2` | Drive with WASD + Space (jump); camera follows (`world.camera.target` = `airplane`) |
| `butterfly1` | kinematic | `wanderer` + `kinematicMovement` | Random targets in a box, pose-driven motion |
| `tree1` | static | none | Scenery |

Global **`world.wind`** `[2, 0, 0]` is passed into the transformer pipeline in Play/Builder preview.

### Vehicle controls (`airplane` entity)

| Input | Action |
|-------|--------|
| W / S | Throttle / brake |
| A / D | Steer |
| Space | Jump (when touching another collider; car2 touch-gating) |

### Abbreviated JSON structure

```json
{
  "world": { "wind": [2, 0, 0], "camera": { "target": "airplane" } },
  "entities": [
    {
      "id": "airplane",
      "transformers": [
        {
          "type": "input",
          "priority": 0,
          "inputMapping": {
            "keyboard": { "w": "throttle", "s": "brake", "a": "steer_left", "d": "steer_right", "space": "jump" }
          }
        },
        { "type": "car2", "priority": 10, "params": { "power": 400, "lateralGrip": 100 } }
      ]
    },
    {
      "id": "butterfly1",
      "bodyType": "kinematic",
      "transformers": [
        { "type": "wanderer", "priority": 5, "params": { "perimeter": { "center": [5,3,5], "halfExtents": [8,2,8] } } },
        { "type": "kinematicMovement", "priority": 6 }
      ]
    }
  ]
}
```

### Export from agent Chrome (downloads blocked)

The agent Playwright profile often cannot save downloads. With Builder attached via MCP:

1. `export_saved_project_to_example_world` with `{ "projectName": "<display name>", "exampleWorldId": "<folder id>" }` — writes `public/exampleWorlds/<id>/` from IndexedDB (dev-only, matches `RENN_MCP_DEV_TOKEN`).

### How to test

1. Import or paste `examples/airplane-world.json` in the Builder.
2. Open Play (or use live preview).
3. Camera follows the `airplane` entity; drive with WASD.

---

## Test Fixture Worlds (`src/test/worlds/`)

Headless integration tests use world JSON files stored in [`src/test/worlds/`](../src/test/worlds/). These worlds use **primitive shapes only** (no GLB assets) so they run in Vitest without a browser or asset resolver.

| File | Purpose |
|------|---------|
| `car-test-world.json` | Box car on a large flat ground; `input` + `car2` transformers. Used by car movement, steering, and direction tests. |

### Adding a world from the browser (Firefox → test fixtures)

1. Open the world in the Builder.
2. Click **Export** (top toolbar):
   - **No GLB assets** → downloads `world.json` — copy directly to `src/test/worlds/`.
   - **With GLB assets** → downloads `world-{id}.zip` — unzip, copy `world.json` to `src/test/worlds/`. Strip `model` fields from entities if GLB loading is not required in the test.
3. Reference the fixture in a test:

```typescript
import myWorldJson from '../worlds/my-world.json'
import type { RennWorld } from '@/types/world'

const sim = await WorldSimulator.create(myWorldJson as unknown as RennWorld)
```

### Integration test infrastructure

Tests live in [`src/test/scenarios/`](../src/test/scenarios/). Most use `WorldSimulator` from [`src/test/helpers/worldSimulator.ts`](../src/test/helpers/worldSimulator.ts) (physics + transformers). **`box-model-material.test.ts`** covers Builder-style material hot-swap on a box collider with an attached GLTF visual (`RenderItemRegistry.updateMaterial`) without loading a GLB file.

**WorldSimulator API:**

```typescript
const sim = await WorldSimulator.create(world)  // loads physics + transformers
sim.setInput({ w: true })                        // hold W key
sim.runFrames(120)                               // advance 2 s at 60 fps
sim.runSeconds(2)                                // equivalent convenience
const [x, y, z] = sim.getPosition('car')        // read entity position
const [vx, vy, vz] = sim.getVelocity('car')     // read linear velocity
const snap = sim.snapshot()                      // log all dynamic entity states
sim.clearInput()                                 // release all keys
sim.dispose()                                    // clean up Rapier world
```

**Scenario script pattern (timed sequences):**

```typescript
sim.runFrames(60)                   // settle on ground
sim.setInput({ w: true })
sim.runFrames(60)                   // drive 1 s
const pos = sim.getPosition('car')
expect(pos[2]).toBeLessThan(startZ) // moved in -Z (forward)
```

Use `sim.snapshot()` to log positions first, then paste the values into `toBeCloseTo` assertions when building precise expected results.

Run all integration tests with:

```bash
npm run test:run
```

---

## E2E GLB fixtures (`e2e/fixtures/`)

Playwright tests for the **Performance booster** dialog with a real GLB use [`e2e/fixtures/`](../e2e/fixtures/):

| File | Purpose |
|------|---------|
| `giraffe-world.json` | World document: static trimesh entity `giraffe` referencing asset `giraffe-test-asset`. |
| `giraffe.glb` | User-provided model (not committed by default). |
| `giraffe-world.zip` | Built bundle: `world.json` + `assets/giraffe-test-asset.glb` for **File → Import**. |

Build the ZIP after adding `giraffe.glb`:

```bash
npm run test:build-fixtures
npm run test:e2e -- e2e/performance-booster-giraffe.spec.ts
```

If `giraffe-world.zip` is missing, the giraffe suite is skipped. See [`e2e/fixtures/README.md`](../e2e/fixtures/README.md).

- 2026-10-05: `npm run sync:global-pipeline` re-run for param forms: AV pipes carry richer `paramDefs` (groups, units, per-layer `tickEvery`) and the self-driving-car stages carry `@params` blocks; world params/poses unchanged.

## Themed villages

[`self_hunt_rebuild`](../public/exampleWorlds/self_hunt_rebuild/) contains four villages connected by boulevards and a central beacon plaza. Koi Harbor uses Japanese wave and koi imagery, Saffron Court uses mosaic tiles and domed architecture, Wolfwood uses timber and Nordic patterns, and Prism Reach uses alien crystal imagery and spires. Open it through **File → Example Worlds → self_hunt_rebuild**.

**Kitsune Sanctuary** extends `self_hunt_rebuild` north of the crossroads. Follow the vermilion torii along the gold-edged avenue to the nine-tail shrine. The district includes twelve lacquer-roofed houses, lanterns and heraldic panels. Regenerate its entities on a world without the district using `python3 scripts/generate-kitsune-district.py`.

The Kitsune district is reached across the central arched bridge over the river. Two smaller bridges lead to forest paths and the cedar groves flanking the village. The surrounding ridges and terrain can be regenerated with `python3 scripts/generate-kitsune-terrain.py` on a world without the terrain entities.

Kitsune Sanctuary also has twelve framed creature portraits on house walls and eight stationary sculpted inhabitants, including a fox keeper, marsh sage, fairy, golem and river spirit. Regenerate them with `python3 scripts/generate-kitsune-inhabitants.py` on a world without the inhabitants.

### Outer villages and country roads

`self_hunt_rebuild` includes Sunstone Court, Savannah Lanterns, Painted Highlands, Jade Lanterns, Boreal Crossing, Tidal Myth Isles, Astral Crags and Ochre Waterholes. Wide country roads connect them to the central boulevards and to one another. The roads have gentle grades and clear crossings. The villages use all artwork from the animals, aliens, cultures and creatures folders.

Regenerate the additions on a world without the expansion using `python3 scripts/generate-village-expansion.py`. District palettes and artwork assignments are in `scripts/kitsune-expansion-districts.json`.

### Dark science-fiction districts

Follow the outer roads in `self_hunt_rebuild` to Obsidian Foundry (beyond Boreal Crossing), Nox Hollow (beyond Savannah Lanterns), and Nocturne Launch Basin (beyond Tidal Myth Isles). The districts contain large robotic sentinels, three sculpted alien forms, and three space-launch rockets with service towers. Regenerate on a world without these districts using `python3 scripts/generate-nocturne-districts.py`.

The west Obsidian Foundry sentinel patrols the district's avenue and crossway in Play. Its transformer chain uses `targetPoseInput` for the route, a custom car detection stage for pursuit, and `kinematicMovement` for movement. The car is detected within 100 m with direct line of sight. The head turns toward the visible car immediately and recenters when sight is lost. The sentinel remembers its last visible position for 3 seconds, stops 8 m away, and resumes patrol when it loses the car. Select the sentinel with + / − to take manual WASD control. Patrol speed is 4.55 m/s and pursuit speed is 5.46 m/s. The walker holds its initial height and uses direct movement without obstacle navigation. `scripts/install-foundry-patrol.py` installs the chain. The articulated model uses `rennMotion` extras for distance-driven joint rotation. The east sentinel remains stationary.

The Nox Hollow vine plant alien is also a playable 19.5 m guard. It patrols the Nox avenue and crossway, tracks the car with its head within 100 m of direct sight, and accelerates and brakes during pursuit. Its articulated running gait uses distance-driven leg IK, alternating arm swing and foot-grounding samples. On approach it slows, crouches, reaches with both arms, and waits for socket contact before attaching the car. It rises into a carry, takes several steps, winds up, throws and recovers. Its articulated asset is generated by `scripts/generate-mythic-creatures.mjs` and installed with `scripts/install-nox-guard.py`. The actual model and capture sequence can be checked on level ground with `npx vitest run src/physics/noxGuardSequence.integration.test.ts`.

The three Nocturne Launch Basin rockets are split into a stationary launch installation and a movable vehicle (`aurora-installation-*` / `aurora-vehicle-*`, generated by `node scripts/generate-spacecraft.mjs`). Driving onto a rocket's **Rocket support** pedestal ignites a one-shot cinematic launch: ignition flash, billowing ground smoke, slow lift, hard acceleration into the sky, local flickering light, camera shake and a procedural rumble. The camera cuts to a tracking shot that follows the vehicle up and lets it disappear; holding a drive key hands the camera straight back. All three sites launch independently and reset with the world. See [`feature-rocket-launch.md`](feature-rocket-launch.md) for the world contract, timeline and tuning knobs.

The Foundry tracked hauler (`nocturne_district_00147`) patrols the crossway and tracks the car with its independently rotating turret. Its animated tread links and wheels follow signed travel and turns, and the chassis rises with tread contact. Its extended arm grabs the car within socket reach, holds it for 5 seconds, then releases it with a 5-second cooldown. Select it with + / − for manual control: WASD steers and drives as before, shift takes 3x speed (9.6 m/s), the arrow keys aim the boom (left/right yaw, up/down pitch, 1.2/0.9 rad limits), and holding space closes the claw on the nearest free dynamic body within `reach` of the `GrabSocket`, dropping it in place when released. Manual arm and grip live in the `hauler-guard-manual-arm` stage, which writes `input.modelJoint` (a named model node driven away from its authored pose) and a socket grab; the keys come from the `hauler-guard-input` mapping. The guard is a **dynamic** body (2500 kg, friction 0.35, angular damping 3) that rides on a **suspension** (`vehicleSuspension` with `vehicleSuspensionSettings.scale` 0.25, so the wheels are 0.27 m and the chassis rests 4.07 m up instead of 3.935 m). `hauler-guard-drive` therefore returns `vehicleControl`: throttle aimed at the wanted forward speed, steering on the front wheels, power mass × 60 m/s², with the force path kept as the fallback for a body without wheels. Walls, drops and other bodies still stop it instead of being driven through, and its patrol loop lives in the custom `hauler-guard-patrol` stage so arrival is measured by horizontal distance instead of an exact pose match. `modelColliders` gives the boom its own 4.2 × 6 × 8.6 m box that follows the `Arm` node, so the arm is confined too; the socket grab still works because Rapier disables contacts between holder and held body while the joint is engaged. The authored position and its patrol waypoints sit at that 4.07 m resting height so it does not drop onto its springs at load. `src/physics/haulerGuardPhysics.integration.test.ts` drives the shipped chain headlessly against walls and the coupe. Generate the articulated model with `RENN_HAULER_GUARD_ONLY=1 node scripts/generate-robot-variants.mjs` and install the chain with `scripts/install-hauler-guard.py`.

All three guards start completely still. The shared `Guard proximity activation` transformer wakes each guard when the active avatar comes within 23 m of its center. Activation stays latched until the play session is reset. Selecting a guard as the avatar also wakes it for manual control.

### Story

The narrative and quest design lives with the world in
[`public/exampleWorlds/self_hunt_rebuild/STORY.md`](../public/exampleWorlds/self_hunt_rebuild/STORY.md):
the on-foot start at the crossroads shrine, the key at the Kitsune garden, the eight
village shards, the Foundry seal and coupling relay, and the ISS ending. The crash
start, fox guide, vehicle key, boarding and eight village pickups are implemented.
See [quest status and verification](feature-self-hunt-quest.md) for the remaining work.

### Chiapas mountain

Beyond Nocturne Launch Basin, a graded winding road climbs a mountain based on
Chiapas elevation data to a fictional Classic Maya-inspired stone complex.
The summit includes stepped temples, vaulted rooms, roof combs and a ballcourt.
The courtyard has carved monument studies, seated sculptures, ceramic censers
and interpretive plaques. Painted stucco panels and weathered limestone
materials decorate the terraces.
Terrain attribution and architectural references are in
[`meso-mountain-credits.txt`](../public/exampleWorlds/self_hunt_rebuild/assets/meso-mountain-credits.txt).
Regenerate with `node scripts/generate-maya-mountain.mjs` and check the exported
road and terrain colliders with `node scripts/check-maya-mountain.mjs`.
