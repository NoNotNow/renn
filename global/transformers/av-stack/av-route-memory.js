/* @params
[
  {"key": "memory", "type": "boolean", "default": false, "label": "Route memory", "group": "Memory", "description": "Learn a per-car route memory graph (driven lanes + observed openings) and supply an optional next waypoint to the local planner via av.carrot when the route planner has no plan on known corridors. Off = the stage does nothing."},
  {"key": "memNodeRun", "type": "number", "default": 24, "group": "Memory", "unit": "m", "min": 4, "description": "Maximum driven run before a support node is committed (long straight stretches stay one edge)."},
  {"key": "memTurnThresh", "type": "number", "default": 0.6, "group": "Memory", "unit": "rad", "min": 0.1, "description": "Cumulative heading change that commits a turn node (the junctions of a labyrinth)."},
  {"key": "memNodeMerge", "type": "number", "default": 4, "group": "Memory", "unit": "m", "min": 0.5, "description": "Nodes closer than this snap together when the car drove the connection (corridors either side of a thin wall stay separate)."},
  {"key": "memOpenMin", "type": "number", "default": 14, "group": "Memory", "unit": "m", "min": 2, "description": "Minimum free ray length for an observed opening (a gap between walls)."},
  {"key": "memSightMax", "type": "number", "default": 60, "group": "Memory", "unit": "m", "min": 5, "description": "Maximum length of a seen corridor edge; only the actually seen, vehicle-wide corridor is confirmed."},
  {"key": "memSurveyEvery", "type": "number", "default": 1.5, "group": "Memory", "unit": "s", "min": 0.2, "description": "Period of the opening survey (~12 rays plus up to 3 corridor fans per survey)."},
  {"key": "memSeenPenalty", "type": "number", "default": 1, "group": "Memory", "unit": "x", "min": 0, "description": "Route cost surcharge of merely seen edges (per metre: 1 + penalty on top of driven edges). At similar length the driven way wins; on a big detour the short seen way wins."},
  {"key": "memTurnPenalty", "type": "number", "default": 6, "group": "Memory", "unit": "m/rad", "min": 0, "description": "Route cost per radian of heading change at a node (manoeuvre room: tight connections cost more)."},
  {"key": "memLead", "type": "number", "default": 18, "group": "Memory", "unit": "m", "min": 5, "description": "Look-ahead of the memory waypoint along the route (stops before sharp corners)."},
  {"key": "memOffMapShare", "type": "number", "default": 0.4, "group": "Memory", "min": 0, "max": 1, "description": "Share of the route planner's path that may lie beyond the known corridors before the memory carrot takes over. The planner's optimistic routes through unknown maze interior activate the memory."},
  {"key": "memCorridorR", "type": "number", "default": 12, "group": "Memory", "unit": "m", "min": 3, "description": "Radius of the known corridors around the graph (planner-path off-map test, goal and car connection radius)."},
  {"key": "memBlockTime", "type": "number", "default": 1, "group": "Memory", "unit": "s", "min": 0.1, "description": "Seconds of a blocked local plan while driving a memory edge before that edge is temporarily blocked."},
  {"key": "memBlockTtl", "type": "number", "default": 12, "group": "Memory", "unit": "s", "min": 1, "description": "How long a temporarily blocked edge stays out of the route (moved obstacles are re-tested after this)."},
  {"key": "memGatewayHold", "type": "number", "default": 8, "group": "Memory", "unit": "s", "min": 1, "description": "Seconds the car may sit at a gateway (observed opening leading to an unknown goal) without goal progress before the attempt is marked failed for this goal."},
  {"key": "memGatewayFailTtl", "type": "number", "default": 60, "group": "Memory", "unit": "s", "min": 1, "description": "How long a failed gateway is not retried for the same goal."},
  {"key": "memMaxNodes", "type": "integer", "default": 4000, "group": "Memory limits", "min": 100, "description": "Node cap per car; the farthest tile is evicted first (junctions, openings and the active route are kept longest)."},
  {"key": "memMaxEdges", "type": "integer", "default": 6000, "group": "Memory limits", "min": 100, "description": "Edge cap per car."},
  {"key": "memMaxBytes", "type": "number", "default": 8388608, "group": "Memory limits", "unit": "B", "min": 100000, "description": "Memory estimate cap per car (graph, index and work data). Default 8 MiB keeps a ~11-car world under the 100 MB route-memory budget."},
  {"key": "memTile", "type": "number", "default": 16, "group": "Memory limits", "unit": "m", "min": 4, "description": "Tile size of the spatial node index (the eviction unit)."},
  {"key": "memDebugDraw", "type": "boolean", "default": true, "label": "Draw memory graph", "group": "Debug", "description": "Draw the memory graph, the active memory route and its waypoint (cyan) in the Builder visualize mode."},
  {"key": "memMapDraw", "type": "boolean", "default": true, "label": "Draw the area memory", "group": "Debug", "description": "Draw the occupancy grid (av.map) as cell ticks: dark green free, bright green driven, red static blockers, orange dynamic blockers. A rotating window per frame keeps the overlay budget."},
  {"key": "memMapCells", "type": "number", "default": 90, "group": "Debug", "min": 0, "step": 10, "advanced": true, "description": "Cell ticks drawn per frame (the window rotates through the grid, so the whole map builds up over a few frames)."},
  {"key": "memMapRange", "type": "number", "default": 70, "group": "Debug", "unit": "m", "min": 0, "advanced": true, "description": "Cell ticks are drawn within this distance of the car."},
  {"key": "memGrid", "type": "boolean", "default": true, "label": "Route on the area memory", "group": "Area memory", "description": "When av.map (the occupancy grid) is present, route on the grid instead of the driven-lane graph: cell costs keep a known route ahead and only push into unknown cells when no known way exists."},
  {"key": "memUnknownCost", "type": "number", "default": 4, "group": "Area memory", "unit": "x", "min": 1, "description": "Cost multiplier of an unknown cell relative to a driven one. 4 = unknown is only entered as a push when no known route exists."},
  {"key": "memDeadPenalty", "type": "number", "default": 3, "group": "Area memory", "unit": "x", "min": 0, "description": "Extra cost multiplier inside a dead-end region (a free area with at most one neighbouring region) when the goal is not there."},
  {"key": "memOpenHalf", "type": "number", "default": 3, "group": "Area memory", "unit": "m", "min": 1, "description": "Half width that separates wide areas (regions) from narrow passages: free space narrower than 2x this is an opening, not a region."},
  {"key": "memRegionEvery", "type": "number", "default": 1, "group": "Area memory", "unit": "s", "min": 0.2, "advanced": true, "description": "Period of the region analysis (cores, openings, dead ends)."},
  {"key": "memPlanEvery", "type": "number", "default": 0.1, "label": "Grid search interval", "group": "Area memory", "unit": "s", "min": 0, "advanced": true, "description": "Simulation seconds between grid searches while the car and goal stay within 5 m of the cached search. A static blocker near the cached path triggers an immediate search. Zero searches every frame."},
  {"key": "memAdaptive", "type": "boolean", "default": false, "group": "Area memory", "advanced": true, "description": "Search a target-aligned corridor first, widening it when progress is poor. All passes share the expansion budget."},
  {"key": "memPlanCells", "type": "number", "default": 24000, "group": "Area memory", "min": 500, "step": 500, "advanced": true, "description": "A* expansion budget per plan (bounds the CPU cost of one routing step)."}
]
*/
// AV stack · PLAN / route memory (Arbeitstitel av-route-memory).
// Per-car, per-loaded-world graph memory of driven lanes and observed openings; Dijkstra over it delivers an OPTIONAL
// next waypoint to the local route planning. End goal, goal arrival, flee decisions, obstacle avoidance and AEB keep
// their owners (av-ego, av-motion-planner, av-aeb): this stage only ever sets `av.carrot`, and only when the route
// planner has no plan on known corridors. Without `memory: true` it returns {} before touching anything (bit-identical
// off).
//
// Graph (state, RAM only for this trip):
//   nodes: support points on long runs, turn nodes (the junctions of a labyrinth), observed openings (gaps between
//          walls, confirmed by ray), kind 0/1/3.
//   edges: simplified drivable path, length, evidence 'driven' (0) / 'seen' (1), temporary block (blkT).
// Learning: the pose trail is committed at turns / run length; nodes snap together only where the car drove the
// connection; seen corridors are confirmed vehicle-wide (raycastSpread) up to the sight limit and wall-checked against
// the static map (av.smap), so two corridors either side of a thin wall never merge. A pose jump (teleport / reset /
// crash) breaks the trail: no edge is invented across it. Edges upgrade 'seen' -> 'driven' when the car drives them.
// Routing: Dijkstra, edge cost = length * (1 + memSeenPenalty for seen edges) + memTurnPenalty * heading change at
// nodes; temporarily blocked edges are excluded. The carrot activates when the route planner has no plan on known
// corridors (no carrot / partial plan / the plan's path leaves the known corridors) — otherwise the existing planner
// keeps steering. The route is kept; it is re-planned on a goal change, a blocked edge or a stale route. When the goal
// is not connected to the graph, the route may end at the best observed opening (drive cost + straight-line estimate);
// failed gateway attempts are remembered per goal so the same dead end is not retried.
// Limits: tiles (memTile) are the spatial index and the eviction unit; long straight runs are simplified first,
// junctions, openings and the active route are kept longest; evicting a tile drops all incident edges. The memory
// estimate includes the graph, the index and work data; per-car cap memMaxBytes (default 8 MiB) keeps a ~11-car world
// under the 100 MB route-memory budget.
// Visualization (Builder visualize mode, Debug group): green driven / light-blue seen / red blocked edges, node ticks
// at junctions and openings, cyan active memory route + cyan waypoint mast. Lean (<= ~50 lines) so the later stages
// keep their overlay budget.
// Diagnostics: watch row `av.mem` (on/off, nodes, edges, KiB, ops, waypoint, cost) in the existing Watch panel —
// assembled only while a watch consumer is active (api.isWatchActive).
// Simulated time only (av.ego.t) — no wall-clock time anywhere.
// ---------------------------------------------------------------------------------------------------------------------
// Area memory — grid router and free-region analysis over av.map (published by av-perception).
// Pure functions (no api calls), unit-testable on their own. Cell states: 0 unknown | 1 free seen | 2 free driven
// | 3 static blocker | 4 dynamic blocker. The router prefers driven over seen over unknown, so a known route wins
// automatically and an unknown area is only entered as a frontier push.
/** A saved world can still override perception with a stage that publishes the original tiled view. */
function readAreaMap(map) {
  if (!map || typeof map.cellState === 'function') return map
  if (!map.tiles) return null
  var cell = map.cell
  var tile = map.tile
  var span = cell * tile
  var per = tile * tile
  function cellState(cx, cz) {
    var tx = Math.floor(cx / tile)
    var tz = Math.floor(cz / tile)
    var t = map.tiles.get(tx + ',' + tz)
    return t ? t.a[cx - tx * tile + (cz - tz * tile) * tile] : 0
  }
  return {
    cell: cell,
    cells: map.cells,
    cellState: cellState,
    stateAt: function (x, z) { return cellState(Math.floor(x / cell), Math.floor(z / cell)) },
    bounds: function () {
      if (!map.tiles.size) return null
      var minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
      map.tiles.forEach(function (t) {
        minX = Math.min(minX, t.x * span)
        maxX = Math.max(maxX, (t.x + 1) * span)
        minZ = Math.min(minZ, t.z * span)
        maxZ = Math.max(maxZ, (t.z + 1) * span)
      })
      return { minX: minX, maxX: maxX, minZ: minZ, maxZ: maxZ }
    },
    visitCells: function (cursor, visit) {
      var tiles = Array.from(map.tiles.values())
      var total = tiles.length * per
      if (!total) return 0
      var idx = cursor % total
      for (var count = 0; count < total; count++) {
        var ti = Math.floor(idx / per)
        var ci = idx - ti * per
        var t = tiles[ti]
        var st = t.a[ci]
        idx = idx + 1 === total ? 0 : idx + 1
        if (!st) continue
        var x = t.x * span + (ci % tile + 0.5) * cell
        var z = t.z * span + (Math.floor(ci / tile) + 0.5) * cell
        if (visit(x, z, st)) break
      }
      return idx
    },
  }
}

/** Typed search scratch for the grid router (the route planner's field pattern): typed arrays instead of boxed-key
 * Map/Set, one flat binary heap in typed arrays (no [p, v] pair allocation per push), open addressing over the
 * cell coordinates. One scratch per stage instance, reused by every search; the three adaptive passes of a plan
 * share it. Cleared per search (n = 0, heap empty, table fill(-1) — a memset), grown amortized on demand. */
function rmScratchNew() {
  var cap = 1024
  var tcap = 4096
  return {
    n: 0, cap: cap, // entries = cells touched by the current search
    cx: new Int32Array(cap), cz: new Int32Array(cap),
    g: new Float64Array(cap), from: new Int32Array(cap), closed: new Uint8Array(cap),
    tab: new Int32Array(tcap).fill(-1), tmask: tcap - 1, // open addressing: slot = entry index, -1 empty
    hp: new Float64Array(2048), he: new Int32Array(2048), hn: 0, // flat binary min-heap (priority, entry)
  }
}

function rmEntriesEnsure(sc, need) {
  if (need <= sc.cap) return
  var cap = sc.cap
  while (cap < need) cap *= 2
  var cx = new Int32Array(cap), cz = new Int32Array(cap), g = new Float64Array(cap)
  var from = new Int32Array(cap), closed = new Uint8Array(cap)
  cx.set(sc.cx); cz.set(sc.cz); g.set(sc.g); from.set(sc.from); closed.set(sc.closed)
  sc.cx = cx; sc.cz = cz; sc.g = g; sc.from = from; sc.closed = closed
  sc.cap = cap
}

/** Entry index of the cell, or -1. Linear probing; the spread mixes both coordinates (ToInt32 wrap is fine). */
function rmFind(sc, cx, cz) {
  var mask = sc.tmask
  var tab = sc.tab
  var s = ((cx * 40503) ^ (cz * 34283)) & mask
  for (var i = 0; i <= mask; i++) {
    var e = tab[s]
    if (e < 0) return -1
    if (sc.cx[e] === cx && sc.cz[e] === cz) return e
    s = (s + 1) & mask
  }
  return -1
}

/** Append an entry for the cell and place it in the table (rehash at load > 0.5 keeps probes short). */
function rmInsert(sc, cx, cz) {
  var e = sc.n
  rmEntriesEnsure(sc, e + 1)
  sc.n = e + 1
  sc.cx[e] = cx
  sc.cz[e] = cz
  sc.closed[e] = 0
  sc.g[e] = 0
  sc.from[e] = -1
  if (sc.n * 2 > sc.tab.length) {
    var size = sc.tab.length * 2
    var tab = new Int32Array(size).fill(-1)
    var mask = size - 1
    for (var k = 0; k < sc.n; k++) {
      var s = ((sc.cx[k] * 40503) ^ (sc.cz[k] * 34283)) & mask
      while (tab[s] >= 0) s = (s + 1) & mask
      tab[s] = k
    }
    sc.tab = tab
    sc.tmask = mask
  } else {
    var mask2 = sc.tmask
    var tab2 = sc.tab
    var s2 = ((cx * 40503) ^ (cz * 34283)) & mask2
    while (tab2[s2] >= 0) s2 = (s2 + 1) & mask2
    tab2[s2] = e
  }
  return e
}

/** Flat binary min-heap push (same tie-break as the former pair heap: parent <= child stays). */
function rmHeapPush(sc, p, e) {
  var i = sc.hn
  if (i >= sc.hp.length) {
    var cap = sc.hp.length * 2
    var hp = new Float64Array(cap), he = new Int32Array(cap)
    hp.set(sc.hp); he.set(sc.he)
    sc.hp = hp; sc.he = he
  }
  sc.hn = i + 1
  sc.hp[i] = p
  sc.he[i] = e
  while (i > 0) {
    var pi = (i - 1) >> 1
    if (sc.hp[pi] <= sc.hp[i]) break
    var tp = sc.hp[pi]; sc.hp[pi] = sc.hp[i]; sc.hp[i] = tp
    var te = sc.he[pi]; sc.he[pi] = sc.he[i]; sc.he[i] = te
    i = pi
  }
}

/** Flat binary min-heap pop: the entry with the smallest priority (ties: left child, like the former heap). */
function rmHeapPop(sc) {
  var e = sc.he[0]
  var last = sc.hn - 1
  sc.hn = last
  if (last > 0) {
    sc.hp[0] = sc.hp[last]
    sc.he[0] = sc.he[last]
    var i = 0
    for (;;) {
      var l = 2 * i + 1
      var r = l + 1
      var m = i
      if (l < sc.hn && sc.hp[l] < sc.hp[m]) m = l
      if (r < sc.hn && sc.hp[r] < sc.hp[m]) m = r
      if (m === i) break
      var tp = sc.hp[m]; sc.hp[m] = sc.hp[i]; sc.hp[i] = tp
      var te = sc.he[m]; sc.he[m] = sc.he[i]; sc.he[i] = te
      i = m
    }
  }
  return e
}

/**
 * A* over the occupancy grid, on the typed scratch (`o.scratch`, created and remembered in `o` when absent — the
 * adaptive passes share one scratch). Cell costs: driven 1, seen 1 + memSeenPenalty, dynamic blocker 1 + penalty,
 * unknown memUnknownCost, static blocker impassable. A goal in unknown space is approached by the closest cell the
 * search reaches (frontier push), so one rule covers "shortest known route" and "explore toward the goal".
 * Returns { path: [[x, z], ...], cost, reached, frontier } — path starts at the start cell centre.
 */
function gridPlan(mp, fx, fz, gxw, gzw, o) {
  o = o || {}
  var cell = mp.cell
  var seenPen = o.seenPenalty != null ? o.seenPenalty : 1
  var unkCost = o.unknownCost != null ? o.unknownCost : 4
  var maxN = o.maxCells != null ? o.maxCells : 24000
  var deadCost = o.deadCost != null ? o.deadCost : 3
  var dead = o.deadCells || null
  // typed bitmap from mapRegions (inline bit test in the hot loop); a plain Set of router keys also works
  var deadBits = dead && dead.bits ? dead.bits : null
  var deadX0 = deadBits ? dead.x0 : 0
  var deadZ0 = deadBits ? dead.z0 : 0
  var deadW = deadBits ? dead.w : 0
  var deadH = deadBits ? dead.h : 0
  var sx = Math.floor(fx / cell)
  var sz = Math.floor(fz / cell)
  var gx = Math.floor(gxw / cell)
  var gz = Math.floor(gzw / cell)
  var weight = o.heuristicWeight != null ? o.heuristicWeight : 1
  var corridor = o.corridorWidth > 0 ? o.corridorWidth / cell : 0
  var vx = gx - sx, vz = gz - sz
  var v2 = vx * vx + vz * vz
  var corridor2 = corridor * corridor
  var sc = o.scratch || (o.scratch = rmScratchNew())
  sc.n = 0
  sc.hn = 0
  sc.tab.fill(-1)
  var hEst = function (cx, cz) {
    var dx = cx - gx
    var dz = cz - gz
    return Math.sqrt(dx * dx + dz * dz) * cell
  }
  var sk = rmInsert(sc, sx, sz)
  sc.g[sk] = 0
  rmHeapPush(sc, hEst(sx, sz) * weight, sk)
  var bestEntry = sk
  var bestH = hEst(sx, sz)
  var expanded = 0
  var dirs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]]
  while (sc.hn > 0 && expanded < maxN) {
    var ce = rmHeapPop(sc)
    if (sc.closed[ce]) continue
    sc.closed[ce] = 1
    expanded++
    var ccx = sc.cx[ce], ccz = sc.cz[ce]
    var ch = hEst(ccx, ccz)
    if (ch < bestH) { bestH = ch; bestEntry = ce }
    if (ccx === gx && ccz === gz) break
    var cg = sc.g[ce]
    for (var di = 0; di < 8; di++) {
      var nx = ccx + dirs[di][0]
      var nz = ccz + dirs[di][1]
      if (corridor) {
        var u = v2 ? Math.max(0, Math.min(1, ((nx - sx) * vx + (nz - sz) * vz) / v2)) : 0
        var ex = nx - sx - u * vx, ez = nz - sz - u * vz
        if (ex * ex + ez * ez > corridor2) continue
      }
      var ne = rmFind(sc, nx, nz)
      if (ne >= 0 && sc.closed[ne]) continue
      var st = mp.cellState(nx, nz)
      var cc
      if (st === 3) continue
      else if (st === 2) cc = 1
      else if (st === 1) cc = 1 + seenPen
      else if (st === 4) cc = 1 + seenPen
      else cc = unkCost
      if (dead) {
        var isDead
        if (deadBits) {
          var bx2 = nx - deadX0
          var bz2 = nz - deadZ0
          if (bx2 < 0 || bz2 < 0 || bx2 >= deadW || bz2 >= deadH) isDead = false
          else {
            var bi2 = bz2 * deadW + bx2
            isDead = (deadBits[bi2 >> 3] & (1 << (bi2 & 7))) !== 0
          }
        } else {
          isDead = dead.has((nx + 4194304) * 8388608 + (nz + 4194304))
        }
        if (isDead && !(nx === gx && nz === gz)) cc += deadCost
      }
      var ng = cg + cc * dirs[di][2] * cell
      if (ne >= 0) {
        if (sc.g[ne] <= ng) continue
        sc.g[ne] = ng
        sc.from[ne] = ce
      } else {
        ne = rmInsert(sc, nx, nz)
        sc.g[ne] = ng
        sc.from[ne] = ce
      }
      rmHeapPush(sc, ng + weight * hEst(nx, nz), ne)
    }
  }
  var reached = bestEntry === rmFind(sc, gx, gz)
  var path = []
  var kk = bestEntry
  var guard = 0
  while (kk >= 0 && guard++ < 200000) {
    path.push([(sc.cx[kk] + 0.5) * cell, (sc.cz[kk] + 0.5) * cell])
    kk = sc.from[kk]
  }
  path.reverse()
  var lastState = mp.cellState(sc.cx[bestEntry], sc.cz[bestEntry])
  return { path: path, cost: sc.g[bestEntry] || 0, reached: reached, frontier: lastState === 0, expanded: expanded }
}

/**
 * Search narrow and wide target corridors before the unrestricted search.
 * The passes share one expansion budget. A partial route is useful when it
 * supplies enough forward progress for the local waypoint.
 */
function adaptiveGridPlan(mp, fx, fz, gx, gz, options) {
  var maxN = Math.max(0, Math.floor(options.maxCells != null ? options.maxCells : 24000))
  if (maxN < 4) return gridPlan(mp, fx, fz, gx, gz, options)
  var sc = options.scratch || (options.scratch = rmScratchNew())
  var dx = gx - fx, dz = gz - fz
  var goalDist = Math.sqrt(dx * dx + dz * dz)
  var needed = Math.min(100, goalDist * 0.9)
  var used = 0
  var best = null
  var bestDist = goalDist
  function consider(plan) {
    used += plan.expanded
    var end = plan.path[plan.path.length - 1]
    var d = end ? Math.sqrt((end[0] - gx) * (end[0] - gx) + (end[1] - gz) * (end[1] - gz)) : Infinity
    if (!best || (plan.reached && !best.reached) || (plan.reached === best.reached && d <= bestDist)) {
      best = plan
      bestDist = d
    }
    return plan.reached || goalDist - d >= needed
  }
  var budgets = [Math.min(4000, Math.floor(maxN / 4)), Math.min(4000, Math.floor(maxN / 4))]
  var widths = [20, 60]
  for (var i = 0; i < 2; i++) {
    var pass = gridPlan(mp, fx, fz, gx, gz, {
      seenPenalty: options.seenPenalty, unknownCost: options.unknownCost, deadCost: options.deadCost,
      deadCells: options.deadCells, maxCells: budgets[i], corridorWidth: widths[i], heuristicWeight: 4, scratch: sc,
    })
    if (consider(pass)) {
      pass.expanded = used
      pass.passes = i + 1
      return pass
    }
  }
  var fallback = gridPlan(mp, fx, fz, gx, gz, {
    seenPenalty: options.seenPenalty, unknownCost: options.unknownCost, deadCost: options.deadCost,
    deadCells: options.deadCells, maxCells: maxN - used, scratch: sc,
  })
  consider(fallback)
  best.expanded = used
  best.passes = 3
  return best
}

/** Waypoint `lead` metres along a polyline, stopping before a corner sharper than ~49 degrees. */
function leadPoint(path, lead) {
  if (!path || path.length === 0) return null
  var acc = 0
  var out = path[path.length - 1]
  for (var i = 1; i < path.length; i++) {
    var sx = path[i][0] - path[i - 1][0]
    var sz = path[i][1] - path[i - 1][1]
    var segL = Math.sqrt(sx * sx + sz * sz)
    if (segL <= 0) continue
    if (i > 1) {
      var hx = path[i - 1][0] - path[i - 2][0]
      var hz = path[i - 1][1] - path[i - 2][1]
      var hl2 = Math.sqrt(hx * hx + hz * hz)
      if (hl2 > 0 && (sx * hx + sz * hz) / (segL * hl2) < 0.65) return [path[i - 1][0], path[i - 1][1]]
    }
    if (acc + segL >= lead) {
      var r = (lead - acc) / segL
      return [path[i - 1][0] + sx * r, path[i - 1][1] + sz * r]
    }
    acc += segL
    out = path[i]
  }
  return out
}

/**
 * Free regions of the grid: cores = free cells at least `openHalf` from anything not free (rooms, wide areas),
 * connected components of the cores are the regions. Cells of a core with at most one neighbouring region form a
 * dead end. Returns { regions: [{ id, cells, cx, cz }], regionOf: Map(cellKey -> id), deadCells: { size, has(key) } —
 * a typed bitmap of the router keys (same packed key, no boxed Set).
 * `decim` decimates the grid (1 m analysis on a 0.5 m grid keeps this cheap enough to run every second).
 */
function mapRegions(mp, o) {
  o = o || {}
  var openHalf = o.openHalf != null ? o.openHalf : 3
  var decim = o.decim != null ? o.decim : 2
  var cell = mp.cell * decim
  var free = o.freeStates || { 1: 1, 2: 1 }
  var bounds = mp.bounds()
  if (!bounds) return { regions: [], regionOf: new Map(), deadCells: new Set() }
  var minX = bounds.minX, maxX = bounds.maxX, minZ = bounds.minZ, maxZ = bounds.maxZ
  var w = Math.max(1, Math.ceil((maxX - minX) / cell))
  var h = Math.max(1, Math.ceil((maxZ - minZ) / cell))
  if (w * h > 400 * 400) return { regions: [], regionOf: new Map(), deadCells: new Set() }
  var idx = function (cx, cz) { return cx + cz * w }
  var st = new Uint8Array(w * h)
  for (var ix = 0; ix < w; ix++) {
    for (var iz = 0; iz < h; iz++) {
      var wx = minX + (ix + 0.5) * cell
      var wz = minZ + (iz + 0.5) * cell
      st[idx(ix, iz)] = mp.stateAt(wx, wz)
    }
  }
  // clearance from anything that is not free (blocked or unknown), two-pass chamfer in cell units
  var INF = 1e6
  var dist = new Float32Array(w * h)
  for (var p = 0; p < dist.length; p++) dist[p] = free[st[p]] ? INF : 0
  for (var z1 = 0; z1 < h; z1++) {
    for (var x1 = 0; x1 < w; x1++) {
      var q = idx(x1, z1)
      var d = dist[q]
      if (d === 0) continue
      if (x1 > 0) d = Math.min(d, dist[q - 1] + 1)
      if (z1 > 0) d = Math.min(d, dist[q - w] + 1)
      if (x1 > 0 && z1 > 0) d = Math.min(d, dist[q - w - 1] + 1.4142)
      if (x1 < w - 1 && z1 > 0) d = Math.min(d, dist[q - w + 1] + 1.4142)
      dist[q] = d
    }
  }
  for (var z2 = h - 1; z2 >= 0; z2--) {
    for (var x2 = w - 1; x2 >= 0; x2--) {
      var q2 = idx(x2, z2)
      var d2 = dist[q2]
      if (d2 === 0) continue
      if (x2 < w - 1) d2 = Math.min(d2, dist[q2 + 1] + 1)
      if (z2 < h - 1) d2 = Math.min(d2, dist[q2 + w] + 1)
      if (x2 < w - 1 && z2 < h - 1) d2 = Math.min(d2, dist[q2 + w + 1] + 1.4142)
      if (x2 > 0 && z2 < h - 1) d2 = Math.min(d2, dist[q2 + w - 1] + 1.4142)
      dist[q2] = d2
    }
  }
  // cores: free and at least openHalf clear; connected components of the cores are the regions
  var need = openHalf / cell
  var regionOfCell = new Int32Array(w * h).fill(-1)
  var regions = []
  var stack = []
  for (var s0 = 0; s0 < w * h; s0++) {
    if (regionOfCell[s0] >= 0 || dist[s0] < need) continue
    var rid = regions.length
    var cnt = 0
    var sx2 = 0
    var sz2 = 0
    regionOfCell[s0] = rid
    stack.push(s0)
    while (stack.length > 0) {
      var c0 = stack.pop()
      var cxx = c0 % w
      var czz = (c0 - cxx) / w
      cnt++
      sx2 += cxx
      sz2 += czz
      for (var d3 = 0; d3 < 4; d3++) {
        var nx2 = cxx + (d3 === 0 ? 1 : d3 === 1 ? -1 : 0)
        var nz2 = czz + (d3 === 2 ? 1 : d3 === 3 ? -1 : 0)
        if (nx2 < 0 || nz2 < 0 || nx2 >= w || nz2 >= h) continue
        var n0 = idx(nx2, nz2)
        if (regionOfCell[n0] >= 0 || dist[n0] < need) continue
        regionOfCell[n0] = rid
        stack.push(n0)
      }
    }
    regions.push({ id: rid, cells: cnt, cx: minX + (sx2 / cnt + 0.5) * cell, cz: minZ + (sz2 / cnt + 0.5) * cell })
  }
  // Four-neighbour core cells are already joined by the flood fill above.
  // Therefore no adjacent core cells can have different region IDs, and the
  // former adjacency scan always left every region with zero neighbours.
  var deadRegions = {}
  for (var r3 = 0; r3 < regions.length; r3++) deadRegions[r3] = 1
  // cells of dead-end regions, as a typed bitmap over the window (router keys in a Set were the boxed hot spot;
  // `has` takes the same packed key, so callers cannot tell the difference). One bit per full-resolution cell.
  var fw = Math.max(1, Math.ceil(w * cell / mp.cell))
  var fh = Math.max(1, Math.ceil(h * cell / mp.cell))
  var bwx0 = Math.floor(minX / mp.cell)
  var bwz0 = Math.floor(minZ / mp.cell)
  var bits = new Uint8Array((fw * fh + 7) >> 3)
  var deadCount = 0
  if (o.markDead !== false) {
    for (var c5 = 0; c5 < w * h; c5++) {
      var rr = regionOfCell[c5]
      if (rr < 0 || !deadRegions[rr]) continue
      var cx5 = c5 % w
      var cz5 = (c5 - cx5) / w
      var wx5 = minX + (cx5 + 0.5) * cell
      var wz5 = minZ + (cz5 + 0.5) * cell
      var bx5 = Math.floor(wx5 / mp.cell) - bwx0
      var bz5 = Math.floor(wz5 / mp.cell) - bwz0
      if (bx5 < 0 || bz5 < 0 || bx5 >= fw || bz5 >= fh) continue
      var bi5 = bz5 * fw + bx5
      var by5 = bi5 >> 3
      if (!(bits[by5] & (1 << (bi5 & 7)))) {
        bits[by5] |= 1 << (bi5 & 7)
        deadCount++
      }
    }
  }
  var deadCells = {
    size: deadCount, bits: bits, x0: bwx0, z0: bwz0, w: fw, h: fh,
    has: function (k) {
      var cxk = Math.floor(k / 8388608) - 4194304
      var czk = k - (cxk + 4194304) * 8388608 - 4194304
      var bxk = cxk - bwx0
      var bzk = czk - bwz0
      if (bxk < 0 || bzk < 0 || bxk >= fw || bzk >= fh) return false
      var bik = bzk * fw + bxk
      return (bits[bik >> 3] & (1 << (bik & 7))) !== 0
    },
  }
  return { regions: regions, deadRegions: deadRegions, deadCells: deadCells, w: w, h: h, ox: minX, oz: minZ, cell: cell }
}

function transform(input, dt, params, state, api) {
  if (params.memory !== true) return {}
  var av = input.av
  if (!av || !av.ego) return {}
  // av-ego's preset table + mazeProfile under this stage's params (binding / scope / stage params win); cached while the sources are the same objects
  if (av.preset || av.profile) params = state.pmP === params && state.pmB === av.preset && state.pmO === av.profile ? state.pm : ((state.pmP = params), (state.pmB = av.preset), (state.pmO = av.profile), (state.pm = Object.assign({}, av.preset, params, av.profile)))
  var e = av.ego
  var now = e.t
  var g = state.g || (state.g = { nodes: [], edges: [], tiles: {}, bytes: 0 })
  if (state.node === undefined) state.node = -1
  var trail = state.trail || (state.trail = [])
  var pos = input.position
  var px = pos[0], pz = pos[2]
  var hdg = Math.atan2(e.fwd[2], e.fwd[0])
  var vw = av.vehicle && av.vehicle.width ? av.vehicle.width : 4
  var halfW = vw / 2
  var out = { planOps: 0 }
  var areaMap = readAreaMap(av.map)
  var useGrid = !!areaMap && params.memGrid !== false

  // Grid routing does not read the lane graph. Avoid building it or
  // surveying openings for every car while the grid owns routing.
  if (!useGrid && state.lastT !== undefined) {
    var dStep = Math.sqrt((px - state.lastX) * (px - state.lastX) + (pz - state.lastZ) * (pz - state.lastZ))
    var dtNow = now - state.lastT
    // teleport / reset / crash: a pose jump never becomes an edge
    if (dStep > Math.max(6, (e.speedF || 0) * dtNow * 4 + 3) || dtNow > 2 || dtNow < 0) {
      trail.length = 0
      state.node = -1
      state.trailLen = 0
      state.hdgAcc = 0
      state.lastTrailX = undefined
    } else {
      // push a trail point when the car moved >= 0.5 m since the LAST TRAIL POINT (per-tick displacement at
      // 10-15 m/s is only 0.17-0.25 m: a per-tick threshold would never push)
      if (state.lastTrailX === undefined) { state.lastTrailX = state.lastX; state.lastTrailZ = state.lastZ }
      var dTrail = Math.sqrt((px - state.lastTrailX) * (px - state.lastTrailX) + (pz - state.lastTrailZ) * (pz - state.lastTrailZ))
      if (dTrail >= 0.5) {
        trail.push([px, pz])
        state.trailLen = (state.trailLen || 0) + dTrail
        state.lastTrailX = px
        state.lastTrailZ = pz
      }
      var dh = Math.abs(angDelta(hdg, state.lastHdg))
      state.hdgAcc = (state.hdgAcc || 0) + dh
      if (state.hdgAcc >= (params.memTurnThresh != null ? params.memTurnThresh : 0.6)) commitNode(1)
      else if ((state.trailLen || 0) >= (params.memNodeRun != null ? params.memNodeRun : 24)) commitNode(0)
    }
  }
  state.lastX = px; state.lastZ = pz; state.lastHdg = hdg; state.lastT = now

  // blocked local plan while the memory drives (last frame's local plan, carried by av-ego) -> block evidence
  if (!useGrid && av.prevBlocked && state.carrotOn) {
    state.blockAcc = (state.blockAcc || 0) + dt
    if (state.blockAcc >= (params.memBlockTime != null ? params.memBlockTime : 1)) {
      state.blockAcc = 0
      var eb = nearestEdgeTo(px, pz)
      if (eb >= 0) {
        g.edges[eb].blkT = now + (params.memBlockTtl != null ? params.memBlockTtl : 12)
        state.route = null
      }
    }
  } else state.blockAcc = 0

  // opening survey (budgeted: ~12 rays + up to 3 corridor fans, every memSurveyEvery s)
  if (!useGrid && now - (state.surveyT || -1e9) >= (params.memSurveyEvery != null ? params.memSurveyEvery : 1.5)) {
    state.surveyT = now
    survey()
  }

  // --- route ---------------------------------------------------------------
  var tgt = input.target && input.target.pose && input.target.pose.position
  if (!tgt || av.escape || av.override) {
    state.carrotOn = false
    state.route = null
    state.gridPlan = null
  } else {
    routeStep()
  }

  // --- diagnostics + viz -----------------------------------------------------
  // watch text is assembled only when a consumer listens (api.isWatchActive seam); values stay correct whenever
  // the panel / agent observation / a snapshot recording is active
  if (!api.isWatchActive || api.isWatchActive('av.mem')) api.watch('av.mem', watchText())
  if (params.memDebugDraw !== false && (!api.isLineVisualizationActive || api.isLineVisualizationActive())) draw()
  return {}

  function angDelta(a, b) {
    var d = a - b
    while (d > Math.PI) d -= 2 * Math.PI
    while (d < -Math.PI) d += 2 * Math.PI
    return d
  }

  function tileKey(x, z) {
    var t = params.memTile != null ? params.memTile : 16
    return Math.floor(x / t) + ',' + Math.floor(z / t)
  }

  function nearestNode(x, z, r) {
    var t = params.memTile != null ? params.memTile : 16
    var tx = Math.floor(x / t), tz = Math.floor(z / t)
    var best = -1, bestD = r * r
    for (var ix = tx - 1; ix <= tx + 1; ix++) {
      for (var iz = tz - 1; iz <= tz + 1; iz++) {
        var bucket = g.tiles[ix + ',' + iz]
        if (!bucket) continue
        for (var i = 0; i < bucket.length; i++) {
          var n = g.nodes[bucket[i]]
          if (!n) continue
          var dx = n.x - x, dz = n.z - z, d2 = dx * dx + dz * dz
          if (d2 <= bestD) { bestD = d2; best = bucket[i] }
        }
      }
    }
    return best
  }

  function addNode(x, z, kind, t) {
    var idx = g.nodes.length
    g.nodes.push({ x: x, z: z, kind: kind, t: t })
    var k = tileKey(x, z)
    ;(g.tiles[k] || (g.tiles[k] = [])).push(idx)
    g.bytes += 96
    return idx
  }

  function edgeBetween(a, b) {
    for (var i = 0; i < g.edges.length; i++) {
      var ed = g.edges[i]
      if ((ed.a === a && ed.b === b) || (ed.a === b && ed.b === a)) return ed
    }
    return null
  }

  function pathLen(pts) {
    var L = 0
    for (var i = 1; i < pts.length; i++) L += Math.sqrt((pts[i][0] - pts[i - 1][0]) * (pts[i][0] - pts[i - 1][0]) + (pts[i][1] - pts[i - 1][1]) * (pts[i][1] - pts[i - 1][1]))
    return L
  }

  // pts ordered from a to b; evidence 0 = driven, 1 = seen
  function addEdge(a, b, pts, ev) {
    var ex = edgeBetween(a, b)
    var L = pathLen(pts)
    if (ex) {
      if (ex.ev === 1 && ev === 0) { // the car drove it: ground truth replaces the seen corridor
        g.bytes += 24 * (pts.length - ex.pts.length)
        ex.pts = pts
        ex.len = L
        ex.ev = 0
      }
      return ex
    }
    var ordered = g.nodes[a].x === pts[0][0] && g.nodes[a].z === pts[0][1] ? pts : pts.slice().reverse()
    g.edges.push({ a: a < b ? a : b, b: a < b ? b : a, pts: ordered, len: L, ev: ev, blkT: -1 })
    g.bytes += 128 + 24 * pts.length
    return g.edges[g.edges.length - 1]
  }

  function dropFromTile(nodeIdx) {
    var n = g.nodes[nodeIdx]
    if (!n) return
    var bucket = g.tiles[tileKey(n.x, n.z)]
    if (bucket) {
      var i = bucket.indexOf(nodeIdx)
      if (i >= 0) bucket.splice(i, 1)
    }
  }

  // simplify long straight runs: a support node with exactly two incident edges and no real bend dissolves into one edge
  function simplifyAt(nodeIdx) {
    var n = g.nodes[nodeIdx]
    if (!n || n.kind !== 0) return
    var inc = []
    for (var i = 0; i < g.edges.length && inc.length <= 2; i++) {
      var ed = g.edges[i]
      if (ed.a === nodeIdx || ed.b === nodeIdx) inc.push(ed)
    }
    if (inc.length !== 2) return
    var e1 = inc[0], e2 = inc[1]
    var a = e1.a === nodeIdx ? e1.b : e1.a
    var c = e2.a === nodeIdx ? e2.b : e2.a
    var ptsA = e1.a === nodeIdx ? e1.pts : e1.pts.slice().reverse()
    var ptsC = e2.a === nodeIdx ? e2.pts : e2.pts.slice().reverse()
    var pA = ptsA[0], pC = ptsC[ptsC.length - 1]
    var dx = pC[0] - pA[0], dz = pC[1] - pA[1]
    var L2 = dx * dx + dz * dz
    if (L2 < 1) return
    var tt = ((n.x - pA[0]) * dx + (n.z - pA[1]) * dz) / L2
    var cx = pA[0] + dx * Math.max(0, Math.min(1, tt)), cz = pA[1] + dz * Math.max(0, Math.min(1, tt))
    if (Math.sqrt((n.x - cx) * (n.x - cx) + (n.z - cz) * (n.z - cz)) > 0.5) return
    // do not dissolve the active route's nodes
    if (state.route && state.route.nodes && state.route.nodes.indexOf(nodeIdx) >= 0) return
    var pts = ptsA.slice(0, -1).concat(ptsC)
    g.bytes -= 128 + 24 * ptsA.length + 128 + 24 * ptsC.length + 96
    g.edges.splice(g.edges.indexOf(e1), 1)
    g.edges.splice(g.edges.indexOf(e2), 1)
    g.nodes[nodeIdx] = null
    dropFromTile(nodeIdx)
    addEdge(a, c, pts, e1.ev === 0 || e2.ev === 0 ? 0 : 1)
    if (state.node === nodeIdx) state.node = a
  }

  // commit the current trail at the car pose as a node (kind 0 support, 1 turn, 2 junction)
  function commitNode(kind) {
    var p = trail.length ? trail[trail.length - 1] : [px, pz]
    var snap = nearestNode(p[0], p[1], params.memNodeMerge != null ? params.memNodeMerge : 4)
    if (snap >= 0 && snap !== state.node && (state.trailLen || 0) >= 0.5) {
      // spatially close counts as connected ONLY with a proven drivable link: the drive proves trail -> p, but the
      // last hop p -> node (up to memNodeMerge) must be wall-free, or two corridors either side of a thin wall merge
      var grid0 = wallGrid()
      var np = g.nodes[snap]
      if (np && !segmentFree(grid0, p[0], p[1], np.x, np.z, halfW + 0.5)) snap = -1
    }
    if (snap >= 0) {
      // the car drove the connection: a drivable link is proven, nodes may merge
      if (state.node >= 0 && state.node !== snap && (state.trailLen || 0) > 0.5) {
        var full = [[g.nodes[state.node].x, g.nodes[state.node].z]].concat(trail.slice(0, -1)).concat([p])
        addEdge(state.node, snap, full, 0)
      }
      state.node = snap
      state.trailLen = 0
      state.hdgAcc = 0
      trail.length = 0
      trail.push(p)
      return snap
    }
    var idx = addNode(p[0], p[1], kind, now)
    if (state.node >= 0 && (state.trailLen || 0) > 0.5) {
      var full2 = [[g.nodes[state.node].x, g.nodes[state.node].z]].concat(trail.slice(0, -1)).concat([p])
      addEdge(state.node, idx, full2, 0)
      simplifyAt(state.node)
    }
    state.node = idx
    state.trailLen = 0
    state.hdgAcc = 0
    trail.length = 0
    trail.push(p)
    enforceCaps()
    return idx
  }

  // wall cells of the persistent static map on a 2 m grid, rebuilt when the map version moves
  function wallGrid() {
    var smap = av.smap || av.prevSmap
    if (!smap || !smap.list) return null
    if (state.wall && state.wallVer === smap.ver) return state.wall
    var grid = {}
    var list = smap.list
    for (var i = 0; i < list.length; i++) {
      var k = Math.floor(list[i][0] / 2) + ',' + Math.floor(list[i][1] / 2)
      grid[k] = 1
    }
    state.wall = grid
    state.wallVer = smap.ver
    return grid
  }

  function segmentFree(grid, x1, z1, x2, z2, half) {
    if (!grid) return true
    var d = Math.sqrt((x2 - x1) * (x2 - x1) + (z2 - z1) * (z2 - z1))
    var steps = Math.max(1, Math.ceil(d))
    for (var i = 0; i <= steps; i++) {
      var x = x1 + ((x2 - x1) * i) / steps, z = z1 + ((z2 - z1) * i) / steps
      var cx = Math.floor(x / 2), cz = Math.floor(z / 2)
      for (var ix = cx - 1; ix <= cx + 1; ix++) {
        for (var iz = cz - 1; iz <= cz + 1; iz++) {
          if (!grid[ix + ',' + iz]) continue
          var wx = ix * 2 + 1, wz = iz * 2 + 1
          var dx = wx - x, dz = wz - z
          if (dx * dx + dz * dz <= (half + 1) * (half + 1)) return false
        }
      }
    }
    return true
  }

  // observe openings: free rays flanked by blocked neighbours, vehicle-wide corridor confirmed, wall-checked to the current node
  function survey() {
    var grid = wallGrid()
    var rays = 12
    var openMin = params.memOpenMin != null ? params.memOpenMin : 14
    var sightMax = params.memSightMax != null ? params.memSightMax : 60
    var reach = []
    for (var k = 0; k < rays; k++) {
      var a = hdg + (k * 2 * Math.PI) / rays
      var dx = Math.cos(a), dz = Math.sin(a)
      var rr = api.raycast([px + dx * 2.5, pos[1] + 0.5, pz + dz * 2.5], [dx, 0, dz], sightMax + 2)
      reach.push(rr.hit ? rr.distance : sightMax + 2)
    }
    var cands = []
    for (var c = 0; c < rays && cands.length < 3; c++) {
      var prevR = reach[(c + rays - 1) % rays], nextR = reach[(c + 1) % rays]
      if (reach[c] >= openMin && (prevR < openMin * 0.8 || nextR < openMin * 0.8)) cands.push(c)
    }
    for (var ci = 0; ci < cands.length; ci++) {
      var ang = hdg + (cands[ci] * 2 * Math.PI) / rays
      var dir = [Math.cos(ang), 0, Math.sin(ang)]
      var far = Math.min(reach[cands[ci]], (params.memSightMax != null ? params.memSightMax : 60) + 2)
      var spread = api.raycastSpread([px + dir[0] * 2.5, pos[1] + 0.5, pz + dir[2] * 2.5], dir, far + 2, vw + 1.0, 3)
      var corridor = spread.hit ? spread.distance - 1.5 : far
      if (corridor < openMin) continue
      var ox = px + dir[0] * Math.min(corridor, params.memSightMax != null ? params.memSightMax : 60)
      var oz = pz + dir[2] * Math.min(corridor, params.memSightMax != null ? params.memSightMax : 60)
      if (state.node < 0) continue
      var nx = g.nodes[state.node]
      if (!segmentFree(grid, nx.x, nx.z, ox, oz, halfW + 0.5)) {
        // the line from the last node clips a wall: commit the trail first (the car pose is where the ray was cast)
        // and connect from there; if even the pose -> opening line is walled (stale ray), skip
        commitNode(0)
        if (state.node < 0) continue
        nx = g.nodes[state.node]
        if (!segmentFree(grid, nx.x, nx.z, ox, oz, halfW + 0.5)) continue
      }
      var snap = nearestNode(ox, oz, params.memNodeMerge != null ? params.memNodeMerge : 4)
      var target = snap >= 0 ? snap : addNode(ox, oz, 3, now)
      if (target !== state.node) {
        var existing = edgeBetween(state.node, target)
        if (!existing || existing.ev === 1) addEdge(state.node, target, [[nx.x, nx.z], [ox, oz]], 1)
      }
      enforceCaps()
    }
  }

  function nearestNodeDist(x, z) {
    var n = nearestNode(x, z, params.memCorridorR != null ? params.memCorridorR : 12)
    if (n < 0) return 1e9
    var nd = g.nodes[n]
    return Math.sqrt((nd.x - x) * (nd.x - x) + (nd.z - z) * (nd.z - z))
  }

  // dijkstra over the sparse graph (heap array, linear extract on small graphs); node chain or null
  function shortestPath(fromNode, toNode) {
    var n = g.nodes.length
    var dist = new Array(n), prev = new Array(n), done = new Array(n)
    for (var i = 0; i < n; i++) { dist[i] = Infinity; prev[i] = -1; done[i] = false }
    dist[fromNode] = 0
    var heap = [fromNode], ops = 0
    while (heap.length) {
      // pop the smallest dist (small graphs: linear extract keeps this allocation-free)
      var u = -1, bu = Infinity, ui = -1
      for (var h = 0; h < heap.length; h++) if (dist[heap[h]] < bu) { bu = dist[heap[h]]; u = heap[h]; ui = h }
      heap[ui] = heap[heap.length - 1]; heap.pop()
      if (done[u]) continue
      done[u] = true
      if (u === toNode) break
      for (var ei = 0; ei < g.edges.length; ei++) {
        var ed = g.edges[ei]
        if (ed.blkT > now) continue
        var v = -1, outDir = null
        if (ed.a === u) { v = ed.b; outDir = [g.nodes[ed.b].x - g.nodes[ed.a].x, g.nodes[ed.b].z - g.nodes[ed.a].z] }
        else if (ed.b === u) { v = ed.a; outDir = [g.nodes[ed.a].x - g.nodes[ed.b].x, g.nodes[ed.a].z - g.nodes[ed.b].z] }
        if (v < 0 || g.nodes[v] == null || done[v]) continue
        var turn = 0
        if (prev[u] >= 0) {
          var inDir = [g.nodes[u].x - g.nodes[prev[u]].x, g.nodes[u].z - g.nodes[prev[u]].z]
          turn = Math.abs(angDelta(Math.atan2(inDir[1], inDir[0]), Math.atan2(outDir[1], outDir[0])))
        }
        var w = ed.len * (ed.ev === 1 ? 1 + (params.memSeenPenalty != null ? params.memSeenPenalty : 1) : 1) + turn * (params.memTurnPenalty != null ? params.memTurnPenalty : 6)
        ops++
        if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; prev[v] = u; heap.push(v) }
      }
    }
    if (!isFinite(dist[toNode])) return null
    var chain = []
    for (var c = toNode; c >= 0; c = prev[c]) chain.push(c)
    chain.reverse()
    out.planOps += ops
    return { nodes: chain, cost: dist[toNode] }
  }

  function connectGoalToGraph(gx, gz, grid) {
    // the goal joins the graph only over a verified connection (wall-free corridor on the static map)
    var cand = nearestNode(gx, gz, params.memCorridorR != null ? params.memCorridorR : 12)
    if (cand >= 0 && segmentFree(grid, gx, gz, g.nodes[cand].x, g.nodes[cand].z, halfW + 0.5)) return cand
    return -1
  }

  function nearestEdgeTo(x, z) {
    var best = -1, bestD = 1e18
    for (var i = 0; i < g.edges.length; i++) {
      var ed = g.edges[i]
      var mx = (g.nodes[ed.a].x + g.nodes[ed.b].x) / 2 - x, mz = (g.nodes[ed.a].z + g.nodes[ed.b].z) / 2 - z
      var d2 = mx * mx + mz * mz
      if (d2 < bestD) { bestD = d2; best = i }
    }
    return best
  }

  function countNodes() {
    var c = 0
    for (var i = 0; i < g.nodes.length; i++) if (g.nodes[i]) c++
    return c
  }

  function enforceCaps() {
    var maxN = params.memMaxNodes != null ? params.memMaxNodes : 4000
    var maxE = params.memMaxEdges != null ? params.memMaxEdges : 6000
    var maxB = params.memMaxBytes != null ? params.memMaxBytes : 8388608
    var guard = 0
    while ((countNodes() > maxN || g.edges.length > maxE || g.bytes > maxB) && guard++ < 8) {
      var keep = {}
      if (state.route && state.route.nodes) for (var ri = 0; ri < state.route.nodes.length; ri++) keep[state.route.nodes[ri]] = 1
      if (state.node >= 0) keep[state.node] = 1
      var t = params.memTile != null ? params.memTile : 16
      var bestKey = null, bestD = -1
      for (var key in g.tiles) {
        if (!g.tiles[key] || !g.tiles[key].length) continue
        var parts = key.split(',')
        var cx = (Number(parts[0]) + 0.5) * t, cz = (Number(parts[1]) + 0.5) * t
        var bad = false
        for (var bi = 0; bi < g.tiles[key].length && !bad; bi++) if (keep[g.tiles[key][bi]]) bad = true
        if (bad) continue
        var d2 = (cx - px) * (cx - px) + (cz - pz) * (cz - pz)
        if (d2 > bestD) { bestD = d2; bestKey = key }
      }
      if (bestKey === null) return
      var bucket = g.tiles[bestKey]
      for (var di = 0; di < bucket.length; di++) {
        g.nodes[bucket[di]] = null
        g.bytes -= 96
      }
      for (var ei = g.edges.length - 1; ei >= 0; ei--) {
        var edg = g.edges[ei]
        if (g.nodes[edg.a] == null || g.nodes[edg.b] == null) {
          g.bytes -= 128 + 24 * edg.pts.length
          g.edges.splice(ei, 1)
        }
      }
      delete g.tiles[bestKey]
      if (state.route && state.route.nodes) {
        for (var ri2 = 0; ri2 < state.route.nodes.length; ri2++) {
          if (g.nodes[state.route.nodes[ri2]] == null) { state.route = null; break }
        }
      }
    }
  }

  // Grid router: A* over av.map with cell costs (driven < seen < unknown), dead-end penalty from the region analysis,
  // frontier push when the goal lies in unknown space. Same av.carrot contract as the lane router: it only ever
  // proposes a waypoint, never clears one, and stays out of flee / override.
  function routeGrid(mp) {
    var every = params.memRegionEvery != null ? params.memRegionEvery : 1
    var rg = state.rg
    if (!rg || rg.nextT == null || now >= rg.nextT || now < rg.t) {
      // Spread the expensive region rebuilds across cars after the first
      // analysis. A stable entity hash keeps headless runs deterministic.
      var firstRegion = !rg || now < rg.t
      rg = state.rg = mapRegions(mp, { openHalf: params.memOpenHalf != null ? params.memOpenHalf : 3 })
      rg.t = now
      if (firstRegion) {
        var id = input.entityId || ''
        var hash = 0
        for (var hi = 0; hi < id.length; hi++) hash = (hash * 31 + id.charCodeAt(hi)) >>> 0
        rg.nextT = now + every * (0.1 + 0.9 * (hash % 1000) / 999)
      } else {
        rg.nextT = now + every
      }
    }
    // The grid search is advisory and can expand thousands of cells. Reuse it
    // briefly while the car and goal remain close to the searched positions.
    // The local planner and emergency braking still run independently.
    var planEvery = params.memPlanEvery != null ? params.memPlanEvery : 0.1
    var seenPenalty = params.memSeenPenalty != null ? params.memSeenPenalty : 1
    var unknownCost = params.memUnknownCost != null ? params.memUnknownCost : 4
    var deadCost = params.memDeadPenalty != null ? params.memDeadPenalty : 3
    var maxCells = params.memPlanCells != null ? params.memPlanCells : 24000
    // At low speed a partial corridor can keep a car in a pocket. Use the
    // unrestricted search until it is moving again.
    var adaptive = params.memAdaptive === true && Math.abs(e.speedF || 0) >= 6
    var cached = state.gridPlan
    var reuse = planEvery > 0 && cached && now >= cached.t && now - cached.t < planEvery &&
      cached.tiles === av.map.tiles && cached.cell === mp.cell && cached.regions === rg &&
      cached.seenPenalty === seenPenalty && cached.unknownCost === unknownCost &&
      cached.deadCost === deadCost && cached.maxCells === maxCells && cached.adaptive === adaptive &&
      (px - cached.x) * (px - cached.x) + (pz - cached.z) * (pz - cached.z) < 25 &&
      (tgt[0] - cached.gx) * (tgt[0] - cached.gx) + (tgt[2] - cached.gz) * (tgt[2] - cached.gz) < 25
    var reuseStart = 0
    if (reuse) {
      // Advance the cached path origin as the car moves along it.
      var nearPath = cached.plan.path
      var nearD = Infinity
      for (var pi = 0; pi < nearPath.length && pi <= 16; pi++) {
        var pdx = nearPath[pi][0] - px, pdz = nearPath[pi][1] - pz
        var pd = pdx * pdx + pdz * pdz
        if (pd < nearD) { nearD = pd; reuseStart = pi }
      }
      // Replan if a static blocker appears. Dynamic cells remain traversable
      // in gridPlan and are handled by the local obstacle planner.
      for (var ni = reuseStart + 1; ni < nearPath.length && ni <= reuseStart + 12; ni++) {
        var ns = mp.stateAt(nearPath[ni][0], nearPath[ni][1])
        if (ns === 3) { reuse = false; break }
      }
    }
    var plan
    if (reuse) {
      plan = cached.plan
    } else {
      var searchOptions = {
        seenPenalty: seenPenalty,
        unknownCost: unknownCost,
        deadCost: deadCost,
        maxCells: maxCells,
        deadCells: rg.deadCells,
        scratch: state.rmScr || (state.rmScr = rmScratchNew()),
      }
      plan = adaptive ? adaptiveGridPlan(mp, px, pz, tgt[0], tgt[2], searchOptions) : gridPlan(mp, px, pz, tgt[0], tgt[2], searchOptions)
      out.planOps = plan.expanded
      state.gridPlan = {
        t: now, x: px, z: pz, gx: tgt[0], gz: tgt[2], tiles: av.map.tiles, cell: mp.cell,
        regions: rg, seenPenalty: seenPenalty, unknownCost: unknownCost, deadCost: deadCost,
        maxCells: maxCells, adaptive: adaptive, plan: plan,
      }
    }
    if (!plan.path || plan.path.length < 2) {
      state.route = null
      state.carrotOn = false
      av.mem = { on: 0, nodes: countNodes(), edges: g.edges.length, kb: Math.round(g.bytes / 1024), map: mp.cells, regions: rg.regions.length, ops: out.planOps, passes: plan.passes || 1 }
      av.memRoute = null
      return
    }
    var path = plan.path.slice(reuse ? reuseStart : 0)
    path[0] = [px, pz]
    var lead = params.memLead != null ? params.memLead : 18
    var remain = pathLen(path)
    var active = remain > lead + 10 && !av.override
    if (active) {
      // the planner keeps control while its plan stays on observed ground; unknown share hands over
      var offMap = 0
      var samples = 0
      if (av.routePath && av.routePath.length > 1) {
        var stride = Math.max(1, Math.ceil(av.routePath.length / 40))
        for (var si = 0; si < av.routePath.length; si += stride) {
          samples++
          if (mp.stateAt(av.routePath[si][0], av.routePath[si][1]) === 0) offMap++
        }
      }
      var plannerReach = !!(av.route && av.route.reached !== false)
      var activate = !av.carrot || plannerReach === false || av.goalBad === true || (samples > 0 && offMap / samples > (params.memOffMapShare != null ? params.memOffMapShare : 0.4))
      if (activate) {
        var wp = leadPoint(path, lead)
        if (wp) {
          state.carrotOn = true
          av.carrot = [wp[0], wp[1]]
          av.mem = { on: 1, nodes: countNodes(), edges: g.edges.length, kb: Math.round(g.bytes / 1024), map: mp.cells, regions: rg.regions.length, wp: [Math.round(wp[0] * 10) / 10, Math.round(wp[1] * 10) / 10], cost: Math.round(plan.cost), gateway: plan.frontier ? 1 : 0, ops: out.planOps, passes: plan.passes || 1 }
          av.memRoute = path
          return
        }
      }
    }
    state.carrotOn = false
    av.mem = { on: 0, nodes: countNodes(), edges: g.edges.length, kb: Math.round(g.bytes / 1024), map: mp.cells, regions: rg.regions.length, ops: out.planOps }
    av.memRoute = null
  }

  function routeStep() {
    // Area memory first: with av.map present the grid router owns the waypoint (cell costs instead of lanes).
    if (areaMap && params.memGrid !== false) return routeGrid(areaMap)
    var grid = wallGrid()
    var goalKey = Math.floor(tgt[0] / 4) + ',' + Math.floor(tgt[2] / 4)
    var fails = state.fails || (state.fails = {})
    var route = state.route
    var stale = !route || route.goalKey !== goalKey || g.edges.length !== route.edgeN || now - route.t > 10
    if (stale) {
      var carNode = state.node
      if (carNode < 0 || g.nodes[carNode] == null) {
        var nearCar = nearestNode(px, pz, (params.memCorridorR != null ? params.memCorridorR : 12) / 2)
        if (nearCar >= 0 && segmentFree(grid, px, pz, g.nodes[nearCar].x, g.nodes[nearCar].z, halfW + 0.5)) carNode = nearCar
      }
      if (carNode < 0 || g.nodes[carNode] == null) { state.route = null; state.carrotOn = false; return }
      var goalNode = connectGoalToGraph(tgt[0], tgt[2], grid)
      var gateway = false
      if (goalNode < 0) {
        // goal in unknown space: route to the best reachable observed opening (drive cost + straight-line estimate)
        var best = -1, bestScore = Infinity, bestPath = null
        for (var i = 0; i < g.nodes.length; i++) {
          var nn = g.nodes[i]
          if (!nn || nn.kind !== 3) continue
          if (fails[goalKey + ':' + i] > now) continue
          var res = shortestPath(carNode, i)
          if (!res) continue
          var est = Math.sqrt((nn.x - tgt[0]) * (nn.x - tgt[0]) + (nn.z - tgt[2]) * (nn.z - tgt[2]))
          var score = res.cost + est
          if (score < bestScore) { bestScore = score; best = i; bestPath = res }
        }
        if (best < 0) { state.route = null; state.carrotOn = false; return }
        route = { goalKey: goalKey, nodes: bestPath.nodes, cost: bestScore, gateway: true, edgeN: g.edges.length, t: now, gnode: best }
        state.route = route
      } else {
        var res2 = shortestPath(carNode, goalNode)
        if (!res2) { state.route = null; state.carrotOn = false; return }
        route = { goalKey: goalKey, nodes: res2.nodes, cost: res2.cost, gateway: false, edgeN: g.edges.length, t: now }
        state.route = route
      }
    }
    // gateway progress guard: sitting at the gateway without goal progress is a failed attempt for this goal
    if (route.gateway) {
      var gn = g.nodes[route.gnode]
      var dg = Math.sqrt((gn.x - px) * (gn.x - px) + (gn.z - pz) * (gn.z - pz))
      if (dg < 10 && now - route.t > (params.memGatewayHold != null ? params.memGatewayHold : 8)) {
        fails[goalKey + ':' + route.gnode] = now + (params.memGatewayFailTtl != null ? params.memGatewayFailTtl : 60)
        state.route = null
        state.carrotOn = false
        return
      }
    }
    // route polyline from the car pose along the trail back to the node chain
    var path = [[px, pz]]
    for (var ti = trail.length - 1; ti >= 0; ti--) path.push(trail[ti])
    for (var ni = 1; ni < route.nodes.length; ni++) {
      var ed2 = edgeBetween(route.nodes[ni - 1], route.nodes[ni])
      if (!ed2) { state.route = null; state.carrotOn = false; return } // edge evicted / lost
      var pts = ed2.pts
      var fwdDir = g.nodes[route.nodes[ni - 1]].x === pts[0][0] && g.nodes[route.nodes[ni - 1]].z === pts[0][1]
      var seq = fwdDir ? pts : pts.slice().reverse()
      for (var pi = 1; pi < seq.length; pi++) path.push(seq[pi])
    }
    // carrot: memLead ahead along the path, stopping before sharp corners
    var lead = params.memLead != null ? params.memLead : 18
    var acc = 0, carrot = path[path.length - 1]
    for (var wi = 1; wi < path.length; wi++) {
      var sx = path[wi][0] - path[wi - 1][0], sz = path[wi][1] - path[wi - 1][1]
      var segL = Math.sqrt(sx * sx + sz * sz)
      if (segL <= 0) continue
      if (wi > 1) {
        var hx = path[wi - 1][0] - path[wi - 2][0], hz = path[wi - 1][1] - path[wi - 2][1]
        var hl = Math.sqrt(hx * hx + hz * hz)
        if (hl > 0 && (sx * hx + sz * hz) / (segL * hl) < 0.65) break // corner > ~49 deg: stop here
      }
      if (acc + segL >= lead) {
        var r = (lead - acc) / segL
        carrot = [path[wi - 1][0] + sx * r, path[wi - 1][1] + sz * r]
        break
      }
      acc += segL
      carrot = path[wi]
    }
    var remain = pathLen(path)
    var active = remain > lead + 10 && !av.override
    if (active) {
      // take over only when the route planner has no plan on known corridors
      var offMap = 0, samples = 0
      if (av.routePath && av.routePath.length > 1) {
        var stride = Math.max(1, Math.ceil(av.routePath.length / 40))
        for (var si = 0; si < av.routePath.length; si += stride) {
          samples++
          if (nearestNodeDist(av.routePath[si][0], av.routePath[si][1]) > (params.memCorridorR != null ? params.memCorridorR : 12)) offMap++
        }
      }
      var plannerReach = !!(av.route && av.route.reached !== false)
      var activate = !av.carrot || plannerReach === false || av.goalBad === true || (samples > 0 && offMap / samples > (params.memOffMapShare != null ? params.memOffMapShare : 0.4))
      if (activate) {
        state.carrotOn = true
        av.carrot = [carrot[0], carrot[1]]
        av.mem = { on: 1, nodes: countNodes(), edges: g.edges.length, kb: Math.round(g.bytes / 1024), ops: out.planOps, wp: [Math.round(carrot[0] * 10) / 10, Math.round(carrot[1] * 10) / 10], cost: Math.round(route.cost), gateway: route.gateway ? 1 : 0 }
        av.memRoute = path
        return
      }
    }
    state.carrotOn = false
    av.mem = { on: 0, nodes: countNodes(), edges: g.edges.length, kb: Math.round(g.bytes / 1024), ops: out.planOps }
    av.memRoute = null
  }

  function watchText() {
    var nn = countNodes(), ne = g.edges.length, kb = Math.round(g.bytes / 1024)
    // area memory (av.map from av-perception): total cells and their split, so the grid is visible in the Watch panel
    var mp = av.map
    var mt = mp ? ' map' + mp.cells + 'c ' + (mp.free + mp.driven) + 'f ' + mp.occ + 'o' : ''
    if (state.carrotOn && state.route) {
      var wp = av.mem && av.mem.wp ? av.mem.wp : null
      return 'on n' + nn + ' e' + ne + ' ' + kb + 'kb' + mt + (wp ? ' wp(' + wp[0] + ',' + wp[1] + ')' : '') + ' c' + (state.route.cost | 0) + (state.route.gateway ? ' gw' : '')
    }
    return 'off n' + nn + ' e' + ne + ' ' + kb + 'kb' + mt
  }

  // Builder visualize mode: cyan memory route + waypoint mast, green driven / light-blue seen / red blocked edges,
  // node ticks at junctions and openings (<= ~50 lines so the later stages keep their overlay budget)
  function draw() {
    var y = pos[1]
    var CY = '#00e5ff'
    // area memory: a rotating window of cell ticks per frame, so the whole free area builds up over a few frames
    // without spending the overlay budget at once. dark green = free (seen), bright green = driven, red = static
    // blocker, orange = dynamic blocker. Unknown cells are simply not drawn.
    if (areaMap && params.memMapDraw !== false) {
      var cellsPer = params.memMapCells != null ? params.memMapCells : 90
      var mapR = params.memMapRange != null ? params.memMapRange : 70
      if (cellsPer > 0) {
        var drawn = 0
        state.mapCur = areaMap.visitCells(state.mapCur || 0, function (x, z, cellState) {
          var dxm = x - px
          var dzm = z - pz
          if (dxm * dxm + dzm * dzm > mapR * mapR) return false
          api.visualizeLine([x, y + 0.15, z], [x, y + 0.6, z], cellState === 3 ? '#ff1744' : cellState === 4 ? '#ff9100' : cellState === 2 ? '#00e676' : '#2e7d32')
          drawn++
          return drawn >= cellsPer
        })
      }
    }
    if (state.carrotOn && av.memRoute && av.memRoute.length > 1) {
      var path = av.memRoute
      var maxSeg = 24
      var step = Math.max(1, Math.ceil((path.length - 1) / maxSeg))
      var prev = path[0]
      for (var i = step; i < path.length + step - 1; i += step) {
        var cp = path[Math.min(i, path.length - 1)]
        api.visualizeLine([prev[0], y + 0.7, prev[1]], [cp[0], y + 0.7, cp[1]], CY)
        prev = cp
      }
    }
    if (state.carrotOn && av.carrot) {
      api.visualizeLine([av.carrot[0], y - 0.5, av.carrot[1]], [av.carrot[0], y + 10, av.carrot[1]], CY)
      api.visualizeLine([av.carrot[0] - 1.5, y + 0.4, av.carrot[1]], [av.carrot[0], y + 0.4, av.carrot[1] + 1.5], CY)
      api.visualizeLine([av.carrot[0], y + 0.4, av.carrot[1] + 1.5], [av.carrot[0] + 1.5, y + 0.4, av.carrot[1]], CY)
      api.visualizeLine([av.carrot[0] + 1.5, y + 0.4, av.carrot[1]], [av.carrot[0], y + 0.4, av.carrot[1] - 1.5], CY)
      api.visualizeLine([av.carrot[0], y + 0.4, av.carrot[1] - 1.5], [av.carrot[0] - 1.5, y + 0.4, av.carrot[1]], CY)
    }
    // nearest edges as a->b lines, coloured by evidence / block
    var cand = []
    for (var ei = 0; ei < g.edges.length; ei++) {
      var ed = g.edges[ei]
      var na = g.nodes[ed.a], nb = g.nodes[ed.b]
      if (!na || !nb) continue
      var mx = (na.x + nb.x) / 2 - px, mz = (na.z + nb.z) / 2 - pz
      cand.push([mx * mx + mz * mz, ei])
    }
    cand.sort(function (a, b) { return a[0] - b[0] })
    var maxEdgeLines = 12
    for (var di = 0; di < cand.length && di < maxEdgeLines; di++) {
      var e2 = g.edges[cand[di][1]]
      var a2 = g.nodes[e2.a], b2 = g.nodes[e2.b]
      var col = e2.blkT > now ? '#ff1744' : e2.ev === 1 ? '#40c4ff' : '#00e676'
      api.visualizeLine([a2.x, y + 0.6, a2.z], [b2.x, y + 0.6, b2.z], col)
    }
    // node ticks: junctions / openings only, nearest 8
    var nodesCand = []
    for (var ni = 0; ni < g.nodes.length; ni++) {
      var n2 = g.nodes[ni2 = ni]
      if (!n2 || n2.kind === 0) continue
      var dx2 = n2.x - px, dz2 = n2.z - pz
      nodesCand.push([dx2 * dx2 + dz2 * dz2, ni2])
    }
    nodesCand.sort(function (a, b) { return a[0] - b[0] })
    for (var di2 = 0; di2 < nodesCand.length && di2 < 8; di2++) {
      var n3 = g.nodes[nodesCand[di2][1]]
      api.visualizeLine([n3.x, y + 0.5, n3.z], [n3.x, y + 5, n3.z], n3.kind === 3 ? '#40c4ff' : '#e0e0e0')
    }
  }
}
