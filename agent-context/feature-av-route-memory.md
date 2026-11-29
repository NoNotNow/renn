# AV route memory — per-car learned map (Wegegedächtnis)

Stage `av-route-memory` (source `public/global/transformers/av-stack/av-route-memory.js`) sits in the PLAN layer between
route planner and motion planner (priority 3.9, global id `global_av_route_memory`, fixture id `av_route_memory`).

It learns a **sparse graph** of the lanes the car has actually driven plus the openings it has seen, and — when the route
planner has no plan on known corridors — supplies **one next waypoint** (`av.carrot`) to the local planner. The goal is
never touched: the stage only ever writes `av.carrot`, `av.mem`, `av.memRoute`. Nothing else in the stack changes.

| Param | Default | Meaning |
|---|---|---|
| `memory` | `false` | Master switch. Off = the stage returns `{}` before touching anything (bit-identical). |
| `memNodeRun` | 24 m | Longest driven run before a support node is committed (straights stay one edge). |
| `memTurnThresh` | 0.6 rad | Cumulative heading change that commits a turn node (the junctions). |
| `memNodeMerge` | 4 m | Nodes snap together when the car drove the connection (thin walls keep corridors apart). |
| `memOpenMin` | 14 m | Minimum free ray length for an observed opening. |
| `memSightMax` | 60 m | Longest seen corridor edge (only the vehicle-wide corridor is confirmed). |
| `memSurveyEvery` | 1.5 s | Period of the opening survey (12 rays + corridor fans). |
| `memSeenPenalty` | 1× | Cost surcharge on merely seen edges (driven way wins at similar length). |
| `memTurnPenalty` | 6 m/rad | Cost per radian of heading change at a node. |
| `memLead` | 18 m | Look-ahead of the waypoint along the route (stops before sharp corners). |
| `memOffMapShare` | 0.4 | Share of the route planner's path that may lie beyond known corridors before the memory takes over. |
| `memCorridorR` | 12 m | Corridor radius (off-map test, nearest-node reach). |
| `memGatewayHold` / `memGatewayFailTtl` | 8 s / 60 s | Gateway waiting attempt before a goal is marked failed for that opening. |
| `memMaxNodes` / `memMaxEdges` / `memMaxBytes` | - / - / 8 MiB | Limits; tile eviction keeps junctions and openings longest. |
| `memDebugDraw` | `true` | Draw the graph + active route in the Builder visualize mode. |

## What it stores

- **Support nodes** (`kind` 0) every `memNodeRun` of driven distance, **turn nodes** (1) at junctions, **opening nodes**
  (3) where the survey saw a wall gap.
- **Driven edges** (`ev` 0) with the driven polyline, **seen edges** (`ev` 1) for confirmed openings/corridors.
- A **route** (`state.route`) from the car's node to the goal node (Dijkstra with seen/turn surcharges, temporarily
  blocked edges excluded). The goal snaps to the graph only when the connecting line is wall-free; otherwise the route
  runs to the best reachable **gateway** (opening) as a scored compromise.

## Activation contract

The waypoint is written only when all of these hold: route remains longer than `memLead + 10`, no `av.override`, and one
of — no `av.carrot` (route planner without a plan), `av.route.reached === false`, `av.goalBad`, or more than
`memOffMapShare` of the planner's `av.routePath` lies outside the known corridors. So on well-known ground the route
planner keeps control; the memory only steps in where the planner is blind (maze interior, goal behind a wall).

Deliberately not handled: flee/escape goals (`av.escape`, `av.override`) get no memory waypoint — the evasion layers own
those.

## Visualisation

- Builder **visualize** mode: cyan active route + waypoint mast, green driven / light-blue seen / red blocked edges,
  node ticks.
- Watch row `av.mem` = `on|off, n<nodes> e<edges> <kb>kb, wp, cost, gateway`.
- `av.memRoute` = the active path polyline.

## Persistence and limits

The graph lives in the stage `state` (per stage instance = per car, per loaded world). It survives goal changes and
flee-target switches inside a run; reloading the world resets it. `state.carrotOn` is reflected back into the graph as
block evidence via `av.prevBlocked`. Eviction drops whole tiles (node + incident edges) and keeps the junction/opening
nodes longest; the 8 MiB per car default keeps an 11-car world under the 100 MB route-memory budget.

## Tests

- `src/test/scenarios/av-route-memory.test.ts` — learning mechanics on a pose stream: node/edge commits, straight-run
  simplification, teleport trail break, thin-wall separation, seen openings (door confirmed, 2 m door rejected), caps,
  watch row, `memory: false` bit-identical.
- `src/test/scenarios/av-route-memory.integration.test.ts` — acceptance: two-corridor labyrinth with a door, goal switch
  after a full learning run → waypoint on the stored route through the door, mission target untouched; fallbacks (memory
  off, planner plan on known corridors, empty map); real headless-sim smoke (watch row + the stack still drives).
- Registration is pinned by `av-stack.integration.test.ts` (flat order) and `av-stack-global-pipe.integration.test.ts`
  (15 transformers after a copy).

Fixture note: `src/test/fixtures/avEvasionArena.ts` strips the `memory` binding param when it loads its source world, so
the demo setting of `self_hunt_flexible` does not leak into the evasion/maze scenarios.

## Status

Not yet part of any preset default: `memory: true` is set per world (demo: the focus car of
`public/exampleWorlds/self_hunt_flexible/world.json`). Open follow-ups: enable it for the maze-escape world, compare
headless runs memory on/off once a labyrinth evolution run exists.
