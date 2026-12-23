/* @params
[
  {"key": "budget", "type": "enum", "options": [{"value": "full"}, {"value": "normal"}, {"value": "eco"}], "default": "full", "label": "CPU budget", "group": "Performance", "description": "CPU budget: 'full' (default), 'normal' or 'eco' (economy paths, less sensing work)."},
  {"key": "debugDraw", "type": "boolean", "default": true, "label": "Draw debug vectors", "group": "Debug", "description": "Draw debug vectors (visible in the Builder visualize mode)."},
  {"key": "drivableArea", "type": "numberList", "label": "Drivable area [xmin, xmax, zmin, zmax]", "group": "Sensing", "description": "World box [xmin, xmax, zmin, zmax]; virtual walls at its edge."},
  {"key": "passIgnoreIds", "type": "json", "group": "Passing", "description": "Entity ids the keep-side logic ignores (e.g. static bodies)."},
  {"key": "passSide", "type": "enum", "options": [{"value": "off"}, {"value": "right"}, {"value": "left"}], "default": "off", "label": "Keep to one side (passing)", "group": "Passing", "description": "Opt-in keep-right / keep-left bias when passing bodies head-on: 'right', 'left' or 'off'."},
  {"key": "sensorRange", "type": "number", "group": "Sensing", "unit": "m", "description": "Ray range in metres (default: stopping distance based, 24 to 150 m)."},
  {"key": "staticMap", "type": "boolean", "default": false, "group": "Sensing", "description": "Keep a persistent static map (needed by the goal-distance field / maze mode)."},
  {"key": "vehicleLength", "type": "number", "default": 4, "label": "Vehicle length", "group": "Vehicle", "unit": "m", "min": 0, "description": "Body length used for clearance; the box collider can only enlarge it."},
  {"key": "vehicleWidth", "type": "number", "default": 2, "label": "Vehicle width", "group": "Vehicle", "unit": "m", "min": 0, "description": "Body width used for clearance; the box collider can only enlarge it."},
  {"key": "comfortDecel", "type": "number", "default": 5, "label": "Braking for obstacles in the path", "group": "Speed", "unit": "m/s²", "min": 0, "description": "Braking deceleration used for obstacles in the path.", "advanced": true},
  {"key": "cruiseSpeed", "type": "number", "default": 10, "label": "Cruise speed", "group": "Speed", "unit": "m/s", "min": 0, "description": "Upper bound of the target speed; the car drives the minimum of all speed limits.", "advanced": true},
  {"key": "debugMaxPoints", "type": "number", "default": 60, "group": "Debug", "min": 0, "advanced": true},
  {"key": "debugRayStride", "type": "number", "default": 2, "group": "Debug", "min": 0, "advanced": true},
  {"key": "dynTtl", "type": "number", "default": 2, "group": "Sensing", "unit": "s", "min": 0, "advanced": true},
  {"key": "ecoManConeDeg", "type": "number", "default": 100, "group": "Performance", "unit": "°", "min": 0, "advanced": true},
  {"key": "ecoManeuver", "type": "boolean", "default": true, "group": "Performance", "advanced": true},
  {"key": "ecoPlane2", "type": "boolean", "default": true, "group": "Performance", "advanced": true},
  {"key": "ecoSideEvery", "type": "number", "default": 6, "group": "Performance", "min": 0, "advanced": true},
  {"key": "ecoSweepEvery", "type": "number", "default": 20, "group": "Performance", "min": 0, "advanced": true},
  {"key": "edgeStep", "type": "number", "default": 1.2, "group": "Sensing", "min": 0, "advanced": true},
  {"key": "fixConeDeg", "type": "number", "default": 24, "group": "Evasion", "unit": "°", "min": 0, "advanced": true},
  {"key": "fovDeg", "type": "number", "default": 360, "group": "Sensing", "unit": "°", "min": 0, "advanced": true},
  {"key": "fwdFovDeg", "type": "number", "default": 0, "group": "Sensing", "unit": "°", "min": 0, "advanced": true},
  {"key": "fwdStepDeg", "type": "number", "group": "Sensing", "unit": "°", "advanced": true},
  {"key": "hullClear", "type": "boolean", "default": true, "group": "Sensing", "advanced": true},
  {"key": "lowRayClearance", "type": "number", "group": "Sensing", "description": "m above the underside", "advanced": true},
  {"key": "memClearRange", "type": "number", "default": 45, "group": "Sensing", "unit": "m", "min": 0, "advanced": true},
  {"key": "memFollow", "type": "boolean", "default": true, "group": "Sensing", "advanced": true},
  {"key": "memFollowThreats", "type": "boolean", "default": false, "group": "Sensing", "advanced": true},
  {"key": "memoryCell", "type": "number", "default": 0.5, "group": "Sensing", "min": 0, "advanced": true},
  {"key": "memoryTtl", "type": "number", "default": 15, "group": "Sensing", "unit": "s", "min": 0, "advanced": true},
  {"key": "rayCount", "type": "number", "default": 72, "group": "Sensing", "min": 0, "advanced": true},
  {"key": "rayLevels", "type": "boolean", "default": true, "group": "Sensing", "advanced": true},
  {"key": "rearRange", "type": "number", "default": 8, "group": "Sensing", "unit": "m", "min": 0, "advanced": true},
  {"key": "scanConeDeg", "type": "number", "default": 30, "group": "Sensing", "unit": "°", "min": 0, "advanced": true},
  {"key": "scanFocus", "type": "boolean", "default": true, "group": "Sensing", "advanced": true},
  {"key": "scanFollowFree", "type": "boolean", "default": true, "group": "Sensing", "advanced": true},
  {"key": "scanSideEvery", "type": "number", "default": 4, "group": "Sensing", "min": 0, "advanced": true},
  {"key": "scanStartFrames", "type": "number", "default": 360, "group": "Sensing", "min": 0, "advanced": true},
  {"key": "scanSweepEvery", "type": "number", "default": 30, "group": "Sensing", "min": 0, "advanced": true},
  {"key": "scanThreatMin", "type": "number", "default": 20, "group": "Sensing", "min": 0, "advanced": true},
  {"key": "scanThreatOwn", "type": "boolean", "default": true, "group": "Sensing", "advanced": true},
  {"key": "scanThreatRange", "type": "number", "default": 90, "group": "Sensing", "unit": "m", "min": 0, "advanced": true},
  {"key": "scanThreatT", "type": "number", "default": 2, "group": "Sensing", "min": 0, "advanced": true},
  {"key": "sideEvery", "type": "number", "default": 2, "group": "Sensing", "min": 0, "advanced": true},
  {"key": "sideRange", "type": "number", "default": 45, "group": "Sensing", "unit": "m", "min": 0, "advanced": true},
  {"key": "sideStepDeg", "type": "number", "default": 12, "group": "Sensing", "unit": "°", "min": 0, "advanced": true},
  {"key": "staticLinkMax", "type": "number", "default": 10, "group": "Sensing", "min": 0, "advanced": true},
  {"key": "staticRange", "type": "number", "default": 130, "group": "Sensing", "unit": "m", "min": 0, "advanced": true},
  {"key": "sweepEvery", "type": "number", "default": 15, "group": "Sensing", "min": 0, "advanced": true},
  {"key": "sweepEverySlow", "type": "number", "default": 5, "group": "Sensing", "min": 0, "advanced": true},
  {"key": "sweepRange", "type": "number", "default": 45, "group": "Sensing", "unit": "m", "min": 0, "advanced": true},
  {"key": "sweepStepDeg", "type": "number", "default": 10, "group": "Sensing", "unit": "°", "min": 0, "advanced": true},
  {"key": "threatIds", "type": "json", "label": "Threat entity ids", "group": "Evasion", "description": "Entity ids of bodies to track and evade (e.g. pursuers).", "advanced": true},
  {"key": "tickEvery", "type": "number", "default": 1, "min": 1, "step": 1, "description": "Engine feature: this stage runs only every N-th frame (accumulated dt); 1 = every frame. Never use it on controllers.", "label": "Run every N-th frame", "group": "Performance", "advanced": true},
  {"key": "occGrid", "type": "boolean", "default": true, "label": "Occupancy grid (free / occupied / unknown)", "group": "Occupancy", "description": "Keep a tri-state cell grid of what the rays prove: free (seen through), driven (the hull passed), occupied (a hit, static bodies permanent) and unknown (never observed). Published as av.map; consumers read it read-only. Off = nothing is stored and no av.map is written."},
  {"key": "occCell", "type": "number", "default": 0.5, "group": "Occupancy", "unit": "m", "min": 0.25, "advanced": true, "description": "Grid cell size. 0.5 m resolves door widths and lane width; 1 m is four times cheaper."},
  {"key": "occTile", "type": "number", "default": 16, "group": "Occupancy", "min": 4, "step": 1, "advanced": true, "description": "Cells per tile edge (tiles are the eviction unit; 16 x 16 cells)."},
  {"key": "occRange", "type": "number", "default": 45, "group": "Occupancy", "unit": "m", "min": 0, "advanced": true, "description": "Free evidence is written up to this distance along each ray (matches memClearRange; beyond it the area stays unknown)."},
  {"key": "occCells", "type": "number", "default": 600000, "group": "Occupancy", "min": 10000, "step": 1000, "advanced": true, "description": "Cell budget per car. Beyond it the tiles farthest from the car are dropped first (0.5 m cells: ~0.6 MB)."},
  {"key": "occDynTtl", "type": "number", "default": 2, "group": "Occupancy", "unit": "s", "min": 0, "advanced": true, "description": "A cell blocked by a dynamic body decays back to free after this long without a fresh hit (matches dynTtl). Static bodies stay occupied forever."}
]
*/
// AV stack · SENSE / perception.
// 360° range-scan ring (lidar-like, mounted at the vehicle centre, rays start on the hull)
// + obstacle memory ("local costmap") so the planners also know what is behind / beside.
// Publishes: av.scan {angles, ranges, range}, av.points [[x,z],...] (world), av.rearClear. av.points / av.scan are
// BY-REFERENCE: stable buffers from a two-sided pool (the published side is never written mid-run) whose
// av.pointsVer / av.scanVer counter bumps on every rewrite (mirrored non-enumerably as `ver` on the published
// objects); readers treat them as read-only within a tick, consumers caching across ticks check the version.
// debug draw (params.debugDraw, debugRayStride, debugMaxPoints): red = lidar hit rays, magenta ticks = costmap points.
// Extra ray plane at the car's top edge (params.rayLevels false = off); params.lowRayClearance (m above the underside) adds a low plane.
// Memory clearing: remembered cells that fresh rays pass through (within memClearRange 45 m, 0 = off) are dropped, so moving obstacles leave no ghost trail. hullClear (default on, false = old): the sweep starts at the hull edge instead of one cell beyond it (marks hugging the hull were never cleared).
// Zoned scan (params.fwdFovDeg > 0, default off = uniform ring): ~half the rays of a dense ring, aimed where they are needed.
//  - dense long-range cone (fwdFovDeg, fwdStepDeg 2, range = sensorRange) in the DIRECTION OF TRAVEL: forward, or to the rear while reversing (velocity sign;
//    at rest / slow it aims at the freer of front / rear, free distances from the cone and the sweep, hysteresis, scanFollowFree false = always forward);
//  - sparse sides next to the cone (sideStepDeg 12, sideRange, every sideEvery 2nd frame);
//  - cheap coarse 360 sweep (sweepStepDeg 10, sweepRange) every sweepEvery 15 frames (sweepEverySlow 5 while slow / blocked) that finds the freest direction.
// Publishes av.scan {dir, freeFront, freeRear} for the planners / debugging.
// Persistent static map (params.staticMap true, default off): hits on STATIC bodies (walls, props; bodyType 'static', not planes) are kept forever in a 1 m cell map instead of the 15 s memory,
// consecutive hits on the same convex body (<= staticLinkMax 10 m apart in angle order) are linked by interpolated points so far-range scans leave no holes; dynamic / kinematic hits (chasers, props)
// stay in the short-lived memory only and are never burned into the map. av.points also contains the static points within staticRange (130 m) of the car; the route planner reads the whole map as av.smap {list, ver}.
// Moving-body marks (memFollow, default on): a hit on a non-static body is remembered RELATIVE to that body (offset to its live position), so the mark moves with it
// instead of staying behind as a pink ghost; once the body has moved (> 0.5 m since the hit) the mark expires after dynTtl (2 s) unless re-seen. Marks of bodies that
// stay put (parked dynamic cars, props) keep memoryTtl; static bodies keep memoryTtl / the static map. Tracked threats (threatIds) keep the old fixed marks unless memFollowThreats: true
// (the pursuit prediction covers them, and their recent trail measurably helps evasion: corner-trap min gap 5.7 -> 3.5 m, sweep 61 -> 59/75 with following). Followed marks are published as [x, z, 1] in av.points (live position: the motion planner keeps them even on a tracked fast body). Publishes av.dynNear = distance to the nearest moving mark (m, 1e9 = none) and av.movers [[x, z], ...] (moving marks within 150 m).
// passSide ('right' | 'left', default off): publishes av.oncoming [{id,x,z,vx,vz}] = moving bodies (not in threatIds / passIgnoreIds) with their velocity, for the motion planner's keep-right rule (see av-motion-planner.js).
// Economy (budget 'eco'): while the motion planner is fixated on a free, visible goal (av.prevFix, see av-motion-planner.js) the dense cone is a narrow one
// (fixConeDeg 24, fwdStepDeg 3) around the aim direction, sides every ecoSideEvery 6th frame, the coarse 360 sweep every ecoSweepEvery 20th frame, extra ray planes every 2nd frame.
// params: drivableArea [xmin, xmax, zmin, zmax] (virtual walls at the edge), edgeStep, rayCount, fovDeg, sensorRange, memoryTtl, memoryCell, vehicleWidth, vehicleLength
// ---------------------------------------------------------------------------------------------------------------------
// Occupancy grid — tri-state area memory (occupancy memory). Pure helpers, no api calls, so they are unit-testable on
// their own. Cell states: 0 unknown | 1 free (a ray passed through) | 2 free + driven (the hull passed)
// | 3 occupied by a static body (permanent) | 4 occupied by a dynamic body (decays to free after occDynTtl).
// Precedence: static occupied wins over everything; driven wins over seen; dynamic occupied is overwritten as soon as
// a ray proves the cell free (a car that drove on leaves no ghost). Tiles (occTile^2 cells) are the eviction unit.
// Storage lives in state.og (non-enumerable: scene dumps / state clones skip it) and is published read-only as
// av.map provides cell reads, bounds, and a cursor for visiting cells. Tile fields support older stages and clones.
var OCC_UNKNOWN = 0
var OCC_FREE = 1
var OCC_DRIVEN = 2
var OCC_OCC = 3
var OCC_DYN = 4

function occStore(state, cell, tile) {
  var g = state.og
  if (g && g.cell === cell && g.tile === tile) return g
  g = { cell: cell, tile: tile, tiles: new Map(), ver: 0, cells: 0, bytes: 0, n: [0, 0, 0, 0, 0] }
  Object.defineProperty(state, 'og', { value: g, writable: true, enumerable: false, configurable: true })
  return g
}

/** Repeated ray and planner lookups usually stay in one tile. Cache hits only,
 * since a previously missing tile can be created on the next write. */
function occFindTile(g, tx, tz) {
  var t = g.lastTile
  if (t && t.x === tx && t.z === tz) return t
  t = g.tiles.get(tx + ',' + tz)
  if (t) g.lastTile = t
  return t || null
}

/** Tile record for world (x, z), created on demand. A stale tile first decays its dynamic blockers back to free.
 * `ver` counts the read-visible changes of the tile (cell writes, dynamic decay); consumers doing incremental
 * work over the grid (mapRegions' dirty-tile tracking) compare it against their last-seen snapshot. Tile creation
 * and eviction need no bump: a fresh tile reads unknown like a missing one, and a removed tile is detected by its
 * cached key vanishing from the live tile map. */
function occTileAt(g, x, z, create, now, ttl) {
  var span = g.cell * g.tile
  var tx = Math.floor(x / span)
  var tz = Math.floor(z / span)
  var t = occFindTile(g, tx, tz)
  if (!t) {
    if (!create) return null
    t = { a: new Uint8Array(g.tile * g.tile), t: now, x: tx, z: tz, ver: 1 }
    g.tiles.set(tx + ',' + tz, t)
    g.lastTile = t
    g.cells += t.a.length
    g.bytes += t.a.length + 64
    g.n[OCC_UNKNOWN] += t.a.length
    return t
  }
  // A stale tile retains its timestamp until a cell changes. Remember the
  // timestamp and TTL already scanned so repeated reads do not rescan it.
  if (now - t.t > ttl && (t.scannedT !== t.t || t.scannedTtl !== ttl)) {
    var a = t.a
    var decayed = 0
    for (var i = 0; i < a.length; i++) if (a[i] === OCC_DYN) { a[i] = OCC_FREE; g.n[OCC_DYN]--; g.n[OCC_FREE]++; g.ver++; decayed = 1 }
    if (decayed) t.ver = (t.ver || 0) + 1
    t.scannedT = t.t
    t.scannedTtl = ttl
  }
  return t
}

/** Write one cell with the precedence rules; returns the stored state. */
function occSetAt(g, x, z, v, now, ttl, create) {
  var t = occTileAt(g, x, z, create, now, ttl)
  if (!t) return OCC_UNKNOWN
  var cx = Math.floor(x / g.cell)
  var cz = Math.floor(z / g.cell)
  var i = cx - t.x * g.tile + (cz - t.z * g.tile) * g.tile
  var cur = t.a[i]
  var nv = cur
  if (v === OCC_OCC) nv = OCC_OCC
  else if (v === OCC_DRIVEN) nv = cur === OCC_OCC ? OCC_OCC : OCC_DRIVEN
  else if (v === OCC_DYN) nv = cur === OCC_OCC ? OCC_OCC : OCC_DYN
  else if (v === OCC_FREE) nv = cur === OCC_OCC || cur === OCC_DRIVEN || cur === OCC_FREE ? cur : OCC_FREE
  if (nv !== cur) {
    t.a[i] = nv
    t.t = now
    t.ver = (t.ver || 0) + 1
    if (t.scannedT !== undefined) {
      t.scannedT = undefined
      t.scannedTtl = undefined
    }
    g.n[cur]--
    g.n[nv]++
    g.ver++
  }
  return nv
}

/** Cell state by integer grid coordinate; missing tiles are unknown. Reads never decay or create cells. */
function occReadCell(g, cx, cz) {
  var tx = Math.floor(cx / g.tile)
  var tz = Math.floor(cz / g.tile)
  var t = occFindTile(g, tx, tz)
  return t ? t.a[cx - tx * g.tile + (cz - tz * g.tile) * g.tile] : OCC_UNKNOWN
}

/** Cell state at world (x, z). */
function occRead(g, x, z) {
  return occReadCell(g, Math.floor(x / g.cell), Math.floor(z / g.cell))
}

/** Free evidence along a segment: exact grid traversal (Amanatides-Woo), one write per crossed cell. */
function occMarkFree(g, x0, z0, x1, z1, now, ttl) {
  var cell = g.cell
  var dx = x1 - x0
  var dz = z1 - z0
  if (!isFinite(dx) || !isFinite(dz)) return
  var cx = Math.floor(x0 / cell)
  var cz = Math.floor(z0 / cell)
  var ex = Math.floor(x1 / cell)
  var ez = Math.floor(z1 / cell)
  var stepX = dx > 0 ? 1 : -1
  var stepZ = dz > 0 ? 1 : -1
  var tMaxX = dx !== 0 ? ((dx > 0 ? cx + 1 : cx) * cell - x0) / dx : Infinity
  var tMaxZ = dz !== 0 ? ((dz > 0 ? cz + 1 : cz) * cell - z0) / dz : Infinity
  var tDx = dx !== 0 ? Math.abs(cell / dx) : Infinity
  var tDz = dz !== 0 ? Math.abs(cell / dz) : Infinity
  occSetAt(g, (cx + 0.5) * cell, (cz + 0.5) * cell, OCC_FREE, now, ttl, true)
  var guard = 0
  while ((cx !== ex || cz !== ez) && guard++ < 8192) {
    if (tMaxX < tMaxZ) {
      cx += stepX
      tMaxX += tDx
    } else {
      cz += stepZ
      tMaxZ += tDz
    }
    occSetAt(g, (cx + 0.5) * cell, (cz + 0.5) * cell, OCC_FREE, now, ttl, true)
  }
}

/** Driven evidence: every cell the hull covers this frame becomes OCC_DRIVEN (stronger than "seen free"). */
function occMarkDrive(g, px, pz, yaw, hl, hw, now, ttl) {
  var cell = g.cell
  var c = Math.cos(yaw)
  var s = Math.sin(yaw)
  var x0 = Math.floor((px - hl) / cell)
  var x1 = Math.floor((px + hl) / cell)
  var z0 = Math.floor((pz - hl) / cell)
  var z1 = Math.floor((pz + hl) / cell)
  for (var cx = x0; cx <= x1; cx++) {
    for (var cz = z0; cz <= z1; cz++) {
      var wx = (cx + 0.5) * cell - px
      var wz = (cz + 0.5) * cell - pz
      var lx = wx * c + wz * s
      var lz = -wx * s + wz * c
      if (lx > hw || lx < -hw || lz > hl || lz < -hl) continue
      occSetAt(g, (cx + 0.5) * cell, (cz + 0.5) * cell, OCC_DRIVEN, now, ttl, true)
    }
  }
}

/** Drop the tiles farthest from the car until the cell budget holds (0.85 of it, so eviction is not per frame). */
function occEvict(g, px, pz, maxCells) {
  if (g.cells <= maxCells) return
  var span = g.cell * g.tile
  var keys = []
  g.tiles.forEach(function (t, k) {
    var dx = (t.x + 0.5) * span - px
    var dz = (t.z + 0.5) * span - pz
    keys.push([k, dx * dx + dz * dz, t])
  })
  keys.sort(function (a, b) { return b[1] - a[1] })
  var target = maxCells * 0.85
  for (var i = 0; i < keys.length && g.cells > target; i++) {
    var t = keys[i][2]
    for (var c = 0; c < t.a.length; c++) g.n[t.a[c]]--
    g.cells -= t.a.length
    g.bytes -= t.a.length + 64
    g.tiles.delete(keys[i][0])
    if (g.lastTile === t) g.lastTile = null
    g.ver++
  }
}

/** World bounds of allocated cells, or null until there is any evidence. */
function occBounds(g) {
  if (g.tiles.size === 0) return null
  var minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
  var span = g.cell * g.tile
  g.tiles.forEach(function (t) {
    minX = Math.min(minX, t.x * span)
    maxX = Math.max(maxX, (t.x + 1) * span)
    minZ = Math.min(minZ, t.z * span)
    maxZ = Math.max(maxZ, (t.z + 1) * span)
  })
  return { minX: minX, maxX: maxX, minZ: minZ, maxZ: maxZ }
}

/** Visit known cell centers in storage order, wrapping once or stopping when visit returns true. */
function occVisitCells(g, cursor, visit) {
  if (!g.cells) return 0
  var tiles = Array.from(g.tiles.values())
  var per = g.tile * g.tile
  var span = g.cell * g.tile
  var idx = cursor % g.cells
  for (var count = 0; count < g.cells; count++) {
    var ti = Math.floor(idx / per)
    var ci = idx - ti * per
    var t = tiles[ti]
    var cellState = t.a[ci]
    idx = idx + 1 === g.cells ? 0 : idx + 1
    if (cellState === OCC_UNKNOWN) continue
    var x = t.x * span + (ci % g.tile + 0.5) * g.cell
    var z = t.z * span + (Math.floor(ci / g.tile) + 0.5) * g.cell
    if (visit(x, z, cellState)) break
  }
  return idx
}

/** Read-only view of the live grid. Lookup and iteration do not copy cell data. */
function occPublish(g) {
  // Keep the original data shape for saved stage overrides and structured clones.
  return Object.defineProperties({
    ver: g.ver, cell: g.cell, tile: g.tile, tiles: g.tiles, cells: g.cells,
    free: g.n[OCC_FREE], driven: g.n[OCC_DRIVEN], occ: g.n[OCC_OCC] + g.n[OCC_DYN], dyn: g.n[OCC_DYN], bytes: g.bytes,
  }, {
    stateAt: { value: function (x, z) { return occRead(g, x, z) } },
    cellState: { value: function (cx, cz) { return occReadCell(g, cx, cz) } },
    bounds: { value: function () { return occBounds(g) } },
    visitCells: { value: function (cursor, visit) { return occVisitCells(g, cursor, visit) } },
  })
}

function transform(input, dt, params, state, api) {
  var av = input.av
  // av-ego's preset table (params.preset) under this stage's own params (binding / scope / stage params win); cached while both are the same objects
  if (av && (av.preset || av.profile)) params = state.pmP === params && state.pmB === av.preset && state.pmO === av.profile ? state.pm : ((state.pmP = params), (state.pmB = av.preset), (state.pmO = av.profile), (state.pm = Object.assign({}, av.preset, params, av.profile)))
  if (!av || !av.ego) return {}
  var e = av.ego
  var n = params.rayCount || 72
  var fov = ((params.fovDeg || 360) * Math.PI) / 180
  // Sense far enough to stop: cruise speed needs v^2 / (2 * decel) of free view (default 24 m covers the stock 10 m/s).
  var cruiseV = params.cruiseSpeed != null ? params.cruiseSpeed : 10
  var stopD = (cruiseV * cruiseV) / (2 * (params.comfortDecel || 5))
  var range = params.sensorRange || Math.min(150, Math.max(24, 1.1 * stopD + 8))
  var ttl = params.memoryTtl != null ? params.memoryTtl : 15
  var cell = params.memoryCell || 0.5
  var hl = ((av.vehicle && av.vehicle.length) || params.vehicleLength || 4) / 2 + 0.15
  var hw = ((av.vehicle && av.vehicle.width) || params.vehicleWidth || 2) / 2 + 0.15
  if (!state.mem) state.mem = {}
  var mem = state.mem
  // ml = the records of mem in Object.keys(mem) order (derived index, non-enumerable: scene dumps / state clones skip it). The per-frame passes walk this array instead of Object.keys(mem) + dictionary lookups.
  // Each record carries its key (k) and its position in ml (i). Rebuilt when absent or when mem is another object (restored state).
  var ml = state.ml
  if (!ml || state.mlm !== mem) {
    ml = []
    var mk0 = Object.keys(mem)
    for (var mki = 0; mki < mk0.length; mki++) {
      var mr0 = mem[mk0[mki]]
      mr0.k = mk0[mki]
      mr0.i = mki
      ml.push(mr0)
    }
    Object.defineProperty(state, 'ml', { value: ml, writable: true, enumerable: false, configurable: true })
    Object.defineProperty(state, 'mlm', { value: mem, writable: true, enumerable: false, configurable: true })
  }
  var pos = input.position
  var full = fov >= 2 * Math.PI - 1e-3
  // By-reference publish buffers for av.points / av.scan (architecture review candidate 3): a two-sided pool, so the
  // side that is currently published is never written mid-run (this run fills the other side and swaps at the end) —
  // an aborted run leaves the last complete publish intact, the same tick-boundary guarantee fresh arrays gave.
  // av.pointsVer / av.scanVer (mirrored non-enumerably as `ver` on the published array / scan object) bump on every
  // rewrite, so a consumer that caches a reference across ticks detects staleness by the version instead of the
  // runtime copying the ~1000-point costmap each frame. state.pb is non-enumerable: scene dumps / state clones skip
  // it (rebuilt on demand, like state.og); the published side alternates, so refs come from a pool of two.
  var pb = state.pb
  if (!pb) {
    pb = { i: 0, ver: 0, pts: [[], []], ang: [[], []], rng: [[], []], scan: [null, null] }
    Object.defineProperty(state, 'pb', { value: pb, writable: true, enumerable: false, configurable: true })
    for (var ps = 0; ps < 2; ps++) {
      // the staleness marker lives on the published objects (non-enumerable: dumps keep the old shape); a plain
      // assignment per publish updates it (writable, stays non-enumerable)
      Object.defineProperty(pb.pts[ps], 'ver', { value: 0, writable: true, enumerable: false, configurable: true })
    }
  }
  var side = pb.i
  var angles = pb.ang[side]
  var ranges = pb.rng[side]
  angles.length = 0
  ranges.length = 0
  var rearClear = params.rearRange || 8
  var draw = params.debugDraw !== false && (!api.isLineVisualizationActive || api.isLineVisualizationActive())
  var rayInfo = []
  var rayStride = params.debugRayStride || 2
  // extra ray planes (offsets from the centre ray): the car's top edge (+ optionally just above its underside)
  var levels = []
  var carH = av.vehicle && av.vehicle.height ? av.vehicle.height : 0
  if (params.rayLevels !== false && carH > 0.3) {
    levels = [carH / 2 - 0.08]
    // optional underside plane for low bars (off by default: ground bumps then read as obstacles)
    if (params.lowRayClearance != null) levels.push(-carH / 2 + params.lowRayClearance)
  }
  // ray set: uniform ring (default) or zoned (dense cone in the direction of travel, sparse sides, periodic coarse 360 sweep)
  var scanSet = null
  state.frame = (state.frame || 0) + 1
  // ecoManeuver (default on in eco): while a multi-point manoeuvre drives (input.avMan from last frame's motion planner) the ring is narrowed too: dense cone (ecoManConeDeg 100) around the gear's direction, sides / sweep at the eco rates
  var ecoMan = params.budget === 'eco' && params.ecoManeuver !== false && !av.prevFix && !!input.avMan
  // scanFocus (default on in eco, false = off): CALM cruise = last frame's route reached a goal, forward gear, no manoeuvre / blocked plan, past the start-up (scanStartFrames 360 = 6 s of mapping the surroundings first), no tracked body reaching the car within
  // scanThreatT (2 s at the larger of its line-of-sight closing speed and its own speed (a homing body closes at its own speed; scanThreatOwn: false = closing speed only, loses maze flee-wall-ahead), or inside scanThreatMin 20 m; bodies beyond scanThreatRange 90 m never count). Only then the dense cone is narrow (scanConeDeg 30 around the middle of heading and route carrot),
  // sides every scanSideEvery (4th) frame, the coarse 360 sweep (detects moving vehicles) every scanSweepEvery (30th). Anything else keeps the normal zoned scan.
  var calm = false
  var calmAng = 0
  if (params.budget === 'eco' && params.scanFocus !== false && !av.prevFix && !ecoMan && state.frame > (params.scanStartFrames != null ? params.scanStartFrames : 360) && e.speed > 3 && av.prevRoute && av.prevRoute.reached && av.prevRoute.firstGear === 1 && !av.prevBlocked) {
    calm = true
    var cThrR = params.scanThreatRange != null ? params.scanThreatRange : 90
    var cThrT = params.scanThreatT != null ? params.scanThreatT : 2
    var cThrMin = params.scanThreatMin != null ? params.scanThreatMin : 20
    var cts = av.threats || []
    for (var cti = 0; cti < cts.length && calm; cti++) {
      var cdx = cts[cti].x - pos[0]
      var cdz = cts[cti].z - pos[2]
      var cd = Math.sqrt(cdx * cdx + cdz * cdz)
      if (cd >= cThrR) continue
      var cvx = cts[cti].vx - (input.velocity ? input.velocity[0] : e.speed * e.fwd[0])
      var cvz = cts[cti].vz - (input.velocity ? input.velocity[2] : e.speed * e.fwd[2])
      var ccl = cd > 1e-6 ? -(cdx * cvx + cdz * cvz) / cd : 1e9
      var csp = Math.sqrt(cts[cti].vx * cts[cti].vx + cts[cti].vz * cts[cti].vz)
      if (cd < cThrMin || cd < cThrT * Math.max(ccl, params.scanThreatOwn === false ? 0 : csp, 2)) calm = false
    }
    if (calm && av.prevCarrot) {
      var cax = av.prevCarrot[0] - pos[0]
      var caz = av.prevCarrot[1] - pos[2]
      calmAng = Math.max(-0.8, Math.min(0.8, Math.atan2(cax * e.left[0] + caz * e.left[2], cax * e.fwd[0] + caz * e.fwd[2])))
    }
  }
  var eco = params.budget === 'eco' && (!!av.prevFix || ecoMan || calm)
  var zoned = params.fwdFovDeg > 0 || eco
  var sideRange = Math.min(range, params.sideRange || 45)
  var sweepRay = Math.min(range, params.sweepRange || 45)
  if (zoned) {
    var half = ((ecoMan ? params.ecoManConeDeg || 100 : calm ? 2 * (params.scanConeDeg || 30) + (Math.abs(calmAng) * 180) / Math.PI : eco ? params.fixConeDeg || 24 : params.fwdFovDeg) * Math.PI) / 360
    var fs = ((params.fwdStepDeg || (eco ? 3 : 2)) * Math.PI) / 180
    var ss = ((params.sideStepDeg || 12) * Math.PI) / 180
    var sweepStep = ((params.sweepStepDeg || 10) * Math.PI) / 180
    var slow = Math.abs(e.speed) < 1.5
    // --- aim: the dense cone follows the direction of travel (velocity sign; gear reverse = cone to the rear). At rest / slow
    // it aims at the freer of front / rear (free distances from the dense cone and the coarse sweep), with hysteresis.
    if (state.dir === undefined) state.dir = 1
    if (e.speed > 1.5) state.dir = 1
    else if (e.speed < -1.5) state.dir = -1
    else if (params.scanFollowFree !== false && state.freeF !== undefined && state.freeR !== undefined) {
      var fOwn = state.dir > 0 ? state.freeF : state.freeR
      var fOther = state.dir > 0 ? state.freeR : state.freeF
      if (fOther > fOwn * 1.3 + 6) state.dir = -state.dir
    }
    var aim = calm ? calmAng / 2 : eco && !ecoMan ? av.prevFix.ang : state.dir > 0 ? 0 : Math.PI
    var sweepEvery = slow ? params.sweepEverySlow || 5 : calm ? params.scanSweepEvery || 30 : eco ? params.ecoSweepEvery || 20 : params.sweepEvery || 15
    var doSweep = state.frame === 1 || state.frame % sweepEvery === 0
    var sideEvery = calm ? params.scanSideEvery || 4 : eco ? params.ecoSideEvery || 6 : params.sideEvery || 2
    var doSides = state.frame % sideEvery === 0
    var zl = []
    var a
    for (a = -half; a <= half + 1e-6; a += fs) zl.push([aim + a, 0])
    if (doSides) {
      for (a = half + ss; a <= (3 * Math.PI) / 4 + 1e-6; a += ss) {
        zl.push([aim + a, 1])
        zl.push([aim - a, 1])
      }
    }
    if (doSweep) {
      for (a = 0; a < 2 * Math.PI - 1e-6; a += sweepStep) zl.push([a > Math.PI ? a - 2 * Math.PI : a, 2])
    }
    scanSet = zl
  }
  var nRays = scanSet ? scanSet.length : n
  var winF = null
  var winR = null
  var useSmap = params.staticMap === true
  var hits = []
  if (!state.bt) state.bt = {}
  // moving-body marks follow their body (see header): live positions once per frame per body
  var follow = params.memFollow !== false
  var dynTtl = params.dynTtl != null ? params.dynTtl : 2
  var livePos = {}
  function live(id) {
    var lp = livePos[id]
    if (lp === undefined) lp = livePos[id] = api.getWorldPosition(id)
    return lp
  }
  var dynNear = 1e9
  var threatSet = {}
  if (params.threatIds) for (var tsi = 0; tsi < params.threatIds.length; tsi++) threatSet[params.threatIds[tsi]] = 1
  var movers = []
  // passSide ('right' | 'left'): oncoming-traffic tracking for the motion planner (av.oncoming [{id,x,z,vx,vz}], body centres + finite-difference velocity of moving NON-threat bodies)
  var oncoming = null
  var seenBody = null
  if (params.passSide === 'right' || params.passSide === 'left') {
    oncoming = []
    seenBody = {}
    // passIgnoreIds: bodies the car must not make way for (a chaser's own target)
    if (params.passIgnoreIds) for (var pii = 0; pii < params.passIgnoreIds.length; pii++) seenBody[params.passIgnoreIds[pii]] = 1
    if (!state.pv) state.pv = {}
  }
  if (follow) {
    for (var fi = 0; fi < ml.length; fi++) {
      var fm = ml[fi]
      if (!fm.id) continue
      var lpp = live(fm.id)
      if (!lpp) continue
      fm.x = lpp[0] + fm.ox
      fm.z = lpp[2] + fm.oz
      if (!fm.mv && (lpp[0] - fm.bx) * (lpp[0] - fm.bx) + (lpp[2] - fm.bz) * (lpp[2] - fm.bz) > 0.25) fm.mv = 1
      if (fm.mv) {
        var fdx = fm.x - pos[0]
        var fdz = fm.z - pos[2]
        var fd = Math.sqrt(fdx * fdx + fdz * fdz)
        if (fd < dynNear) dynNear = fd
        if (fd < 150) movers.push([fm.x, fm.z])
        if (oncoming && fd < 150 && !threatSet[fm.id] && !seenBody[fm.id]) {
          seenBody[fm.id] = 1
          var pvr = state.pv[fm.id]
          if (!pvr) pvr = state.pv[fm.id] = { x: lpp[0], z: lpp[2], t: e.t, vx: 0, vz: 0, n: 0 }
          else if (e.t - pvr.t >= 0.04) {
            var pdt = e.t - pvr.t
            var pnx = (lpp[0] - pvr.x) / pdt
            var pnz = (lpp[2] - pvr.z) / pdt
            pvr.vx = pvr.n ? 0.5 * pvr.vx + 0.5 * pnx : pnx
            pvr.vz = pvr.n ? 0.5 * pvr.vz + 0.5 * pnz : pnz
            pvr.n++
            pvr.x = lpp[0]
            pvr.z = lpp[2]
            pvr.t = e.t
          }
          if (pvr.n > 0) oncoming.push({ id: fm.id, x: lpp[0], z: lpp[2], vx: pvr.vx, vz: pvr.vz })
        }
      }
    }
    if (oncoming) for (var pk in state.pv) if (!seenBody[pk] && e.t - state.pv[pk].t > 2) delete state.pv[pk]
  }
  // ecoPlane2 (default on): in eco the extra ray planes (top edge / low) are cast every 2nd frame in ALL frames, hunted ones too (the dense cone keeps its full density: thinning the cone itself failed maze flee-wall-ahead)
  var levelsNow = (eco || (params.budget === 'eco' && params.ecoPlane2 !== false)) && state.frame % 2 === 1 ? [] : levels
  for (var i = 0; i < nRays; i++) {
    var rayRange = range
    var th
    if (scanSet) {
      var zone = scanSet[i][1]
      if (zone === 2) rayRange = sweepRay
      else if (zone === 1) rayRange = sideRange
      th = scanSet[i][0]
    } else th = full ? -Math.PI + (2 * Math.PI * i) / n : n === 1 ? 0 : -fov / 2 + (fov * i) / (n - 1)
    var c = Math.cos(th)
    var s = Math.sin(th)
    var dir = [
      e.fwd[0] * c + e.left[0] * s,
      e.fwd[1] * c + e.left[1] * s,
      e.fwd[2] * c + e.left[2] * s,
    ]
    // start just outside the hull rectangle along this ray
    var tHull = Math.min(Math.abs(c) > 1e-6 ? hl / Math.abs(c) : 1e9, Math.abs(s) > 1e-6 ? hw / Math.abs(s) : 1e9)
    var origin = [pos[0] + dir[0] * tHull, pos[1] + dir[1] * tHull, pos[2] + dir[2] * tHull]
    // One horizontal plane misses what curves away from it (a sphere / dome is farther at the car's top edge than at the
    // equator, a low bar hides under the plane): cast at the car's top edge too and keep the nearest hit.
    var r = api.raycast(origin, dir, rayRange, { visualize: false })
    av.work.rays++
    for (var li = 0; li < levelsNow.length; li++) {
      var lo = [origin[0], origin[1] + levelsNow[li], origin[2]]
      var rl = api.raycast(lo, dir, rayRange, { visualize: false })
      av.work.rays++
      if (rl.hit && (!r.hit || rl.distance < r.distance)) {
        r = rl
        origin = lo
      }
    }
    angles.push(th)
    if (scanSet) {
      var dEff = r.hit ? r.distance : rayRange
      var thN = Math.atan2(s, c)
      if (Math.abs(thN) < 0.35) winF = winF === null || dEff < winF ? dEff : winF
      else if (Math.abs(thN) > Math.PI - 0.35) winR = winR === null || dEff < winR ? dEff : winR
    }
    if (r.hit) {
      if (draw && i % rayStride === 0) api.visualizeLine(origin, api.vec.offsetAlong(origin, dir, r.distance), '#ff4d4d')
      ranges.push(r.distance)
      rayInfo.push([dir, tHull, r.distance, 0])
      var hx = origin[0] + dir[0] * r.distance
      var hz = origin[2] + dir[2] * r.distance
      // body class per entity (cached): 1 = static (map / plain memory), 2 = plane, 0 = dynamic / kinematic (marks follow the body)
      var bt = 2
      if (r.entityId) {
        bt = state.bt[r.entityId]
        if (bt === undefined) {
          var he = api.getEntity(r.entityId)
          bt = state.bt[r.entityId] = !he ? 2 : he.shape && he.shape.type === 'plane' ? 2 : he.bodyType === 'static' ? 1 : 0
        }
      }
      rayInfo[rayInfo.length - 1][3] = bt
      if (useSmap && bt === 1) hits.push([Math.atan2(s, c), r.entityId, hx, hz])
      else {
        var mcx = Math.round(hx / cell)
        var mcz = Math.round(hz / cell)
        var mkey = mcx + ',' + mcz
        // one fixed object shape for every mark (id / ox.. / mv / dead / pt are set later; falsy = unset). cx / cz / cc: the cell of a fixed mark (the clearing index below skips re-dividing for it); pt: the shared [x, z] of a fixed mark (readers never mutate points)
        var mrec = { x: hx, z: hz, t: e.t, k: mkey, i: 0, cx: mcx, cz: mcz, cc: cell, id: 0, ox: 0, oz: 0, bx: 0, bz: 0, mv: 0, dead: 0, pt: null }
        var bp = follow && bt === 0 && !(params.memFollowThreats !== true && threatSet[r.entityId]) ? live(r.entityId) : null
        if (bp) {
          mrec.id = r.entityId
          mrec.ox = hx - bp[0]
          mrec.oz = hz - bp[2]
          mrec.bx = bp[0]
          mrec.bz = bp[2]
        }
        var mold = mem[mkey]
        mem[mkey] = mrec
        // an overwritten key keeps its place (object key order), a new / re-added key goes to the end
        if (mold !== undefined) {
          mrec.i = mold.i
          ml[mold.i] = mrec
        } else {
          mrec.i = ml.length
          ml.push(mrec)
        }
      }
      if (c < -0.9 && r.distance < rearClear) rearClear = r.distance
    } else {
      ranges.push(rayRange)
      rayInfo.push([dir, tHull, rayRange, -1])
    }
  }
  // Free-space clearing: a remembered obstacle that a fresh ray now passes straight through is gone (a car that drove
  // on). Without it moving traffic leaves ghost trails that box the car in for the whole memory time.
  // Cells written this frame are never cleared (a ray grazing a thin obstacle must not erase it).
  var cellInv = 1 / cell
  // for a power-of-two cell, x * (1 / cell) is exactly x / cell (the usual 0.5 m): multiply instead of divide
  var cellP2 = cellInv * cell === 1 && Math.log2(cellInv) % 1 === 0
  var clearRange = params.memClearRange != null ? params.memClearRange : 45
  var hullClear = params.hullClear !== false
  if (clearRange > 0) {
    // numeric cell index -> memory key (built once per frame; avoids building a string key per ray step)
    var cellIdx = new Map()
    // cheap bloom-style prefilter (small per-frame table): most ray steps pass through empty cells, so skip the Map lookup unless the cell hash is set
    var bloom = new Uint8Array(8192)
    for (var mk = 0; mk < ml.length; mk++) {
      var me = ml[mk]
      // a fixed mark's cell was computed when it was written (same expression, same cell size); a followed mark moves, so it is re-divided
      var fixedCell = me.cc === cell && !me.id
      var mix = fixedCell ? me.cx : Math.round(me.x / cell)
      var miz = fixedCell ? me.cz : Math.round(me.z / cell)
      bloom[(Math.imul(mix, 73856093) ^ Math.imul(miz, 19349663)) & 8191] = 1
      cellIdx.set((mix + 4194304) * 8388608 + (miz + 4194304), me)
    }
    for (var ri = 0; ri < rayInfo.length; ri++) {
      var rd = rayInfo[ri][0]
      var rs = rayInfo[ri][1]
      var rend = Math.min(rayInfo[ri][2] - 1.0, clearRange)
      // hullClear (default on, false = old): the sweep starts at the hull edge. Marks within one cell outside the hull (a chaser that waited right behind the bumper and drove off: its fixed marks) were never swept, so they walled the car in for the whole memoryTtl
      for (var rt = hullClear ? rs : rs + cell; rt < rend; rt += cell) {
        var kux = pos[0] + rd[0] * rt
        var kuz = pos[2] + rd[2] * rt
        var kix = Math.round(cellP2 ? kux * cellInv : kux / cell)
        var kiz = Math.round(cellP2 ? kuz * cellInv : kuz / cell)
        if (bloom[(Math.imul(kix, 73856093) ^ Math.imul(kiz, 19349663)) & 8191] === 0) continue
        var kk = (kix + 4194304) * 8388608 + (kiz + 4194304)
        var mm = cellIdx.get(kk)
        if (mm === undefined) continue
        if (mm.t < e.t - 1e-6) {
          delete mem[mm.k]
          mm.dead = 1
          cellIdx.delete(kk)
        }
      }
    }
  }
  // Occupancy grid (params.occGrid !== false): tri-state area memory from the rays that were cast anyway — no extra
  // raycasts. Free up to one metre before the hit, the hit cell occupied (static permanent, dynamic decaying after
  // occDynTtl), plus the hull footprint as driven evidence. Published read-only as av.map; off = nothing is stored.
  if (params.occGrid !== false) {
    var og = occStore(state, params.occCell || 0.5, params.occTile || 16)
    var occR = params.occRange != null ? params.occRange : 45
    var occTtl = params.occDynTtl != null ? params.occDynTtl : 2
    var oYaw = Math.atan2(e.fwd ? e.fwd[2] : 0, e.fwd ? e.fwd[0] : 1)
    occMarkDrive(og, pos[0], pos[2], oYaw, hl, hw, e.t, occTtl)
    for (var oi = 0; oi < rayInfo.length; oi++) {
      var oDir = rayInfo[oi][0]
      var oFrom = rayInfo[oi][1]
      var oTo = rayInfo[oi][2]
      var oCls = rayInfo[oi][3]
      var oEnd = Math.min(oTo - 1.0, occR)
      if (oEnd > oFrom) occMarkFree(og, pos[0] + oDir[0] * oFrom, pos[2] + oDir[2] * oFrom, pos[0] + oDir[0] * oEnd, pos[2] + oDir[2] * oEnd, e.t, occTtl)
      if (oCls === 1 || oCls === 0) occSetAt(og, pos[0] + oDir[0] * oTo, pos[2] + oDir[2] * oTo, oCls === 1 ? OCC_OCC : OCC_DYN, e.t, occTtl, true)
    }
    occEvict(og, pos[0], pos[2], params.occCells || 600000)
    av.map = occPublish(og)
  }
  if (useSmap) {
    if (!state.sm) state.sm = { cells: {}, list: [], buckets: {} }
    var sm = state.sm
    var addS = function (x, z) {
      var key = Math.round(x) + ',' + Math.round(z)
      if (sm.cells[key]) return
      sm.cells[key] = 1
      var pt = [x, z]
      sm.list.push(pt)
      var bk = Math.floor(x / 16) + ',' + Math.floor(z / 16)
      if (sm.buckets[bk]) sm.buckets[bk].push(pt)
      else sm.buckets[bk] = [pt]
    }
    hits.sort(function (a, b) { return a[0] - b[0] })
    var linkMax = params.staticLinkMax || 10
    for (var hi = 0; hi < hits.length; hi++) {
      var h0 = hits[hi]
      addS(h0[2], h0[3])
      var h1 = hits[hi + 1]
      if (h1 && h1[1] === h0[1]) {
        var cdx = h1[2] - h0[2]
        var cdz = h1[3] - h0[3]
        var clen = Math.sqrt(cdx * cdx + cdz * cdz)
        if (clen > 1 && clen <= linkMax) {
          var nl = Math.ceil(clen)
          for (var li2 = 1; li2 < nl; li2++) addS(h0[2] + (cdx * li2) / nl, h0[3] + (cdz * li2) / nl)
        }
      }
    }
  }
  if (winF !== null) state.freeF = winF
  if (winR !== null) state.freeR = winR
  var pts = pb.pts[side]
  var pi = 0 // fill index (direct writes: parity with the old concat, without the per-run array allocation)
  // virtual walls along the edge of the drivable area (map prior): [xmin, xmax, zmin, zmax]
  var area = params.drivableArea
  if (area && area.length === 4) {
    var step = params.edgeStep || 1.2
    var reach = range
    var xs = Math.max(area[0], pos[0] - reach)
    var xe = Math.min(area[1], pos[0] + reach)
    var zs = Math.max(area[2], pos[2] - reach)
    var ze = Math.min(area[3], pos[2] + reach)
    var j
    if (pos[2] - area[2] < reach) for (j = xs; j <= xe; j += step) pts[pi++] = [j, area[2]]
    if (area[3] - pos[2] < reach) for (j = xs; j <= xe; j += step) pts[pi++] = [j, area[3]]
    if (pos[0] - area[0] < reach) for (j = zs; j <= ze; j += step) pts[pi++] = [area[0], j]
    if (area[1] - pos[0] < reach) for (j = zs; j <= ze; j += step) pts[pi++] = [area[1], j]
  }
  if (useSmap && state.sm) {
    var sR = params.staticRange || 130
    var bx0 = Math.floor((pos[0] - sR) / 16)
    var bx1 = Math.floor((pos[0] + sR) / 16)
    var bz0 = Math.floor((pos[2] - sR) / 16)
    var bz1 = Math.floor((pos[2] + sR) / 16)
    // the static points of the bucket window only change when the window moves to other buckets or the map grows: cache them (non-enumerable, so scene dumps / state clones skip it)
    var spc = state.sm.pc
    if (!spc || spc.x0 !== bx0 || spc.x1 !== bx1 || spc.z0 !== bz0 || spc.z1 !== bz1 || spc.n !== state.sm.list.length) {
      var sa = []
      for (var bxi = bx0; bxi <= bx1; bxi++) {
        for (var bzi = bz0; bzi <= bz1; bzi++) {
          var bl = state.sm.buckets[bxi + ',' + bzi]
          if (bl) for (var bli = 0; bli < bl.length; bli++) sa.push(bl[bli])
        }
      }
      spc = { x0: bx0, x1: bx1, z0: bz0, z1: bz1, n: state.sm.list.length, a: sa }
      Object.defineProperty(state.sm, 'pc', { value: spc, writable: true, enumerable: false, configurable: true })
    }
    // the cached window array is shared by reference (its points are immutable once written): copying ~1000 refs
    // into a fresh array every run was the per-frame publish cost this buffer pool removes
    var spa = spc.a
    for (var pai = 0, sal = spa.length; pai < sal; pai++) pts[pi++] = spa[pai]
    av.smap = { list: state.sm.list, ver: state.sm.list.length }
  }
  // dynamic / kinematic obstacles only (short memory): the route planner overlays the STOPPED ones on its goal-distance field (a parked car is an obstacle for the plan, never part of the persistent map)
  // one pass over the memory: av.dyn (all marks that survived the clearing, expiring ones included), the expiry + compaction of ml (dead = cleared above) and the points; fixed marks publish one shared [x, z] (readers never mutate points)
  var dynPts = useSmap ? [] : null
  var mj = 0
  for (var k = 0; k < ml.length; k++) {
    var m = ml[k]
    if (m.dead) continue
    if (dynPts) dynPts.push(m.id ? [m.x, m.z] : m.pt || (m.pt = [m.x, m.z]))
    if (e.t - m.t > (m.mv ? dynTtl : ttl)) delete mem[m.k]
    else {
      m.i = mj
      ml[mj++] = m
      pts[pi++] = m.id ? [m.x, m.z, 1] : m.pt || (m.pt = [m.x, m.z])
    }
  }
  ml.length = mj
  pts.length = pi // truncate the reused buffer to this publish (stale entries beyond pi are invisible)
  if (dynPts) av.dyn = dynPts
  if (draw) {
    // magenta ticks: remembered obstacle points (costmap), nearest 60
    // partial selection (stable): keep only the nearest N in a sorted buffer instead of sorting every point
    var nearMax = params.debugMaxPoints || 60
    var nearD = []
    var near = []
    for (var ni = 0; ni < pts.length; ni++) {
      var ddx = pts[ni][0] - pos[0]
      var ddz = pts[ni][1] - pos[2]
      var dd2 = ddx * ddx + ddz * ddz
      if (nearD.length >= nearMax && dd2 >= nearD[nearD.length - 1]) continue
      var ins = nearD.length
      while (ins > 0 && nearD[ins - 1] > dd2) ins--
      nearD.splice(ins, 0, dd2)
      near.splice(ins, 0, [dd2, pts[ni]])
      if (nearD.length > nearMax) {
        nearD.pop()
        near.pop()
      }
    }
    for (var pi = 0; pi < near.length; pi++) {
      var q2 = near[pi][1]
      api.visualizeLine([q2[0], pos[1] - 0.4, q2[1]], [q2[0], pos[1] + 0.5, q2[1]], '#ff00ff')
    }
  }
  state.calmN = (state.calmN || 0) + (calm ? 1 : 0)
  if (!api.isWatchActive || api.isWatchActive('av.calm')) api.watch('av.calm', calm ? 'calm ' + state.calmN + '/' + state.frame : 'no ' + state.calmN + '/' + state.frame)
  // publish the filled side: stable references from the two-sided pool plus the version of this rewrite
  // (av.pointsVer / av.scanVer; consumers caching a reference across ticks compare versions to detect staleness)
  var scan = pb.scan[side]
  if (!scan) {
    scan = pb.scan[side] = { angles: null, ranges: null, range: 0, dir: 1, freeFront: null, freeRear: null }
    Object.defineProperty(scan, 'ver', { value: 0, writable: true, enumerable: false, configurable: true })
  }
  scan.angles = angles
  scan.ranges = ranges
  scan.range = range
  scan.dir = state.dir === undefined ? 1 : state.dir
  scan.freeFront = state.freeF
  scan.freeRear = state.freeR
  pb.ver = (pb.ver || 0) + 1
  pts.ver = pb.ver
  scan.ver = pb.ver
  av.scan = scan
  av.scanVer = pb.ver
  av.points = pts
  av.pointsVer = pb.ver
  pb.i = 1 - side
  av.rearClear = rearClear
  av.dynNear = dynNear
  av.movers = movers
  if (oncoming) av.oncoming = oncoming
  return {}
}
