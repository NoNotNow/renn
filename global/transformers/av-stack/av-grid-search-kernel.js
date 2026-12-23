// AV stack · shared grid-search kernel (av-grid-search-kernel.js).
// NOT a stage and never exported as one: AV_STACK_STAGE_FILES in src/globalPipeline/avStackStagePaths.ts is the
// export list, and this file declares no @params of its own. Plain sandboxed ES5-ish JS, no imports, no Node
// APIs at runtime — typed arrays OK.
// Consuming stages carry the marker line `// @kernel: av-grid-search-kernel.js`: readAvStackStageCode() splices
// the region after the begin sentinel below VERBATIM into the stage code at library build time (the body keeps
// its trailing newline and fills the marker line), so every generated stage stays fully self-contained at
// runtime and the executed bodies stay byte-identical to the former private copy inside av-route-memory.js.
// Drift guard: src/globalPipeline/avStackKernel.test.ts goes red when a consuming stage's inlined kernel no
// longer matches this source. After editing the kernel regenerate with
//   npx tsx tools/renn-mcp/export-shipped-global-behavior-library.ts && npm run sync:global-pipeline
// @kernel-begin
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
 *
 * Incremental rebuild: with `o.prev` (the previous result, cache in its non-enumerable `rmc`) and an occupancy grid
 * whose tiles carry a `ver` counter (av-perception's occSetAt / dyn decay bump it; av.map publishes `ver` per frame),
 * only what changed since that build is recomputed: the dirty tiles (changed/new/evicted keys) re-sample their
 * analysis cells into the cached state array, then the chamfer distances are recomputed inside the dirty bounding box
 * plus a propagation margin, seeded at the window edge with the previous distances. Invariant (induction over the
 * updates, base case = the exact full rebuild): a stored distance below `need + 2` is exact, and every stored distance
 * is on the same side of `need` as the full two-pass value — the core set [dist >= need] is exact everywhere, because
 * a cell whose core membership can flip lies within `need` of a changed cell, i.e. inside the margin window. When no
 * core flips inside the window the region list and the dead-end bitmap are reused wholesale; otherwise the flood fill
 * and the bitmap marking rerun over the whole grid (the full-rebuild loops, on the reused arrays), which keeps the
 * region ids byte-identical to a full rebuild. Any incompatibility (other map, moved bounds, other analysis params,
 * tiles without version counters) falls back to the full rebuild, so `mapRegions(mp, o)` without `prev` behaves
 * exactly like the former monolithic implementation.
 */
function mapRegions(mp, o) {
  o = o || {}
  var openHalf = o.openHalf != null ? o.openHalf : 3
  var decim = o.decim != null ? o.decim : 2
  var free = o.freeStates || { 1: 1, 2: 1 }
  var freeSrc = o.freeStates || null
  var markDead = o.markDead !== false
  var bounds = mp.bounds()
  if (!bounds) return { regions: [], regionOf: new Map(), deadCells: new Set() }
  var minX = bounds.minX, maxX = bounds.maxX, minZ = bounds.minZ, maxZ = bounds.maxZ
  var cell = mp.cell * decim
  var w = Math.max(1, Math.ceil((maxX - minX) / cell))
  var h = Math.max(1, Math.ceil((maxZ - minZ) / cell))
  if (w * h > 400 * 400) return { regions: [], regionOf: new Map(), deadCells: new Set() }
  var need = openHalf / cell
  var prev = o.prev || null
  var pc = prev && prev.rmc ? prev.rmc : null
  var out = null
  // bounds moves are handled inside the incremental rebuild (re-anchored arrays), so ox/oz/w/h are NOT part of the
  // compatibility check — only the map identity and the analysis params must match
  if (pc && pc.tiles === mp.tiles && pc.openHalf === openHalf && pc.decim === decim && pc.freeSrc === freeSrc &&
    pc.markDead === markDead && pc.mpCell === mp.cell && pc.span === mp.cell * mp.tile && typeof mp.ver === 'number') {
    out = rmRegionsIncr(mp, prev, pc, minX, minZ, cell, w, h, need, free, markDead)
  }
  if (!out) out = rmRegionsFull(mp, minX, minZ, cell, w, h, need, free, markDead, openHalf, decim, freeSrc)
  return out
}

/** Assemble the analysis result: the public fields plus the non-enumerable `rmc` cache the next incremental build
 * reuses (sampled states, chamfer distances, region labels, dead-end bitmap, tile-version snapshot). */
function rmRegionOut(regions, deadCells, deadCount, w, h, minX, minZ, cell, rmc) {
  var deadRegions = {}
  for (var r = 0; r < regions.length; r++) deadRegions[r] = 1
  var out = { regions: regions, deadRegions: deadRegions, deadCells: deadCells, w: w, h: h, ox: minX, oz: minZ, cell: cell }
  rmc.deadCount = deadCount
  Object.defineProperty(out, 'rmc', { value: rmc, writable: true, enumerable: false, configurable: true })
  return out
}

/** The full rebuild: the former monolithic analysis over the whole map bounds, plus the cache snapshot (tile
 * versions) that makes the NEXT build incremental. Output-identical to the pre-incremental mapRegions. */
function rmRegionsFull(mp, minX, minZ, cell, w, h, need, free, markDead, openHalf, decim, freeSrc) {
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
  if (markDead) {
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
  // cache snapshot for the next incremental build: the live tile versions (missing/changed keys are the dirty tiles)
  var tvers = new Map()
  if (mp.tiles && mp.tiles.forEach) mp.tiles.forEach(function (t) {
    if (typeof t.ver === 'number') tvers.set((t.x + 4194304) * 8388608 + (t.z + 4194304), t.ver)
  })
  var rmc = {
    tiles: mp.tiles, ver: typeof mp.ver === 'number' ? mp.ver : null, openHalf: openHalf, decim: decim,
    freeSrc: freeSrc, markDead: markDead, mpCell: mp.cell, span: mp.cell * mp.tile, ox: minX, oz: minZ, w: w, h: h,
    st: st, dist: dist, regionOfCell: regionOfCell, bits: bits, deadCount: deadCount,
    bx0: bwx0, bz0: bwz0, bw: fw, bh: fh, tvers: tvers, full: 1, dirty: 0,
  }
  return rmRegionOut(regions, deadCells, deadCount, w, h, minX, minZ, cell, rmc)
}
/** The incremental rebuild over the previous analysis (`pc` = its cache). Returns null when the tile versions are
 * unavailable, so the caller falls back to the full rebuild. Bounds moves are handled by re-anchoring the cached
 * arrays (row-wise copy of the overlap; the new margins become dirty ranges) — the region ids stay those of a full
 * rebuild because the scan order of core cells is a property of the world, not of the window. See mapRegions for
 * the distance-exactness argument. */
function rmRegionsIncr(mp, prev, pc, minX, minZ, cell, w, h, need, free, markDead) {
  var tiles = mp.tiles
  var tvers = pc.tvers
  var span = pc.span
  // geometry: the window may have moved (bounds grew or shrank). The cached arrays are re-anchored with row copies;
  // anything outside the old window is a dirty margin range. A non-integral shift (decim does not divide the tile
  // span) cannot be copied — the caller falls back to the full rebuild.
  var shiftX = (minX - pc.ox) / cell
  var shiftZ = (minZ - pc.oz) / cell
  var moved = shiftX !== 0 || shiftZ !== 0 || pc.w !== w || pc.h !== h
  if (moved && (shiftX !== Math.floor(shiftX) || shiftZ !== Math.floor(shiftZ))) return null
  var dropped = false // a moved window dropped cells of a previous region (forces the flood rerun)
  var st = pc.st
  var dist = pc.dist
  var regionOfCell = pc.regionOfCell
  var ranges = null
  var dMinX = Infinity, dMaxX = -Infinity, dMinZ = Infinity, dMaxZ = -Infinity
  var nDirty = 0
  var markRange = function (ix0, ix1, iz0, iz1) {
    if (ix1 <= ix0 || iz1 <= iz0 || ix1 < 0 || iz1 < 0 || ix0 > w - 1 || iz0 > h - 1) return
    if (ix0 < 0) ix0 = 0
    if (iz0 < 0) iz0 = 0
    if (ix1 > w) ix1 = w
    if (iz1 > h) iz1 = h
    if (!ranges) ranges = []
    ranges.push(ix0, ix1 - 1, iz0, iz1 - 1)
    if (ix0 < dMinX) dMinX = ix0
    if (ix1 - 1 > dMaxX) dMaxX = ix1 - 1
    if (iz0 < dMinZ) dMinZ = iz0
    if (iz1 - 1 > dMaxZ) dMaxZ = iz1 - 1
    nDirty++
  }
  if (moved) {
    var st2 = new Uint8Array(w * h)
    var dist2 = new Float32Array(w * h)
    var roc2 = new Int32Array(w * h)
    var ixLo = Math.max(0, -shiftX), ixHi = Math.min(w, pc.w - shiftX)
    var izLo = Math.max(0, -shiftZ), izHi = Math.min(h, pc.h - shiftZ)
    if (ixHi > ixLo) {
      for (var iz = izLo; iz < izHi; iz++) {
        var q = iz * w
        var oq = (iz + shiftZ) * pc.w + shiftX
        st2.set(pc.st.subarray(oq + ixLo, oq + ixHi), q + ixLo)
        dist2.set(pc.dist.subarray(oq + ixLo, oq + ixHi), q + ixLo)
        roc2.set(pc.regionOfCell.subarray(oq + ixLo, oq + ixHi), q + ixLo)
      }
    }
    st = st2
    dist = dist2
    regionOfCell = roc2
    // the margins were unknown to the previous build: they are dirty ranges (sampled, then chamfered)
    markRange(0, w, 0, izLo)
    markRange(0, w, izHi, h)
    markRange(0, ixLo, izLo, izHi)
    markRange(ixHi, w, izLo, izHi)
    // a shrunken window silently drops cells of the previous regions (their tiles were evicted): when any region
    // lost cells the flood must run again, or the region list would keep areas that no longer exist
    dropped = false
    var counts = new Int32Array(prev.regions.length)
    for (var c9 = 0; c9 < w * h; c9++) {
      var l9 = regionOfCell[c9]
      if (l9 >= 0) {
        if (l9 >= counts.length) { dropped = true; break }
        counts[l9]++
      }
    }
    if (!dropped) {
      for (var r9 = 0; r9 < prev.regions.length; r9++) {
        if (counts[r9] !== prev.regions[r9].cells) { dropped = true; break }
      }
    }
  }
  // dirty tiles: a changed/new tile key re-samples its analysis cells, an evicted key's cells read unknown now
  var newVers = tvers
  if (pc.ver !== mp.ver) {
    newVers = new Map()
    var ok = true
    tiles.forEach(function (t) {
      if (typeof t.ver !== 'number') { ok = false; return }
      var pk = (t.x + 4194304) * 8388608 + (t.z + 4194304)
      newVers.set(pk, t.ver)
      var v0 = tvers.get(pk)
      if (v0 === undefined || v0 !== t.ver) {
        var x0 = t.x * span
        var z0 = t.z * span
        markRange(Math.floor((x0 - minX) / cell - 0.5), Math.ceil((x0 + span - minX) / cell - 0.5),
          Math.floor((z0 - minZ) / cell - 0.5), Math.ceil((z0 + span - minZ) / cell - 0.5))
      }
    })
    if (!ok) return null
    tvers.forEach(function (v0, pk) {
      if (newVers.has(pk)) return
      var tx = Math.floor(pk / 8388608) - 4194304
      var tz = pk - (tx + 4194304) * 8388608 - 4194304
      var x0e = tx * span
      var z0e = tz * span
      markRange(Math.floor((x0e - minX) / cell - 0.5), Math.ceil((x0e + span - minX) / cell - 0.5),
        Math.floor((z0e - minZ) / cell - 0.5), Math.ceil((z0e + span - minZ) / cell - 0.5))
    })
  }
  var rmcOf = function (tvers2, ver2, full2, dirty2) {
    return {
      tiles: pc.tiles, ver: ver2, openHalf: pc.openHalf, decim: pc.decim, freeSrc: pc.freeSrc, markDead: pc.markDead,
      mpCell: pc.mpCell, span: pc.span, ox: minX, oz: minZ, w: w, h: h,
      st: st, dist: dist, regionOfCell: regionOfCell, bits: pc.bits, deadCount: pc.deadCount,
      bx0: pc.bx0, bz0: pc.bz0, bw: pc.bw, bh: pc.bh, tvers: tvers2, full: full2, dirty: dirty2,
    }
  }
  if (!nDirty && !moved) {
    // nothing changed since the previous build: regions, bitmap and distances are still current
    return rmRegionOut(prev.regions, prev.deadCells, pc.deadCount, w, h, minX, minZ, cell, rmcOf(tvers, mp.ver, 0, 0))
  }
  // 1) re-sample the dirty analysis cells into the cached state array
  if (ranges) {
    for (var ri = 0; ri < ranges.length; ri += 4) {
      var rx0 = ranges[ri]
      var rx1 = ranges[ri + 1]
      var rz0 = ranges[ri + 2]
      var rz1 = ranges[ri + 3]
      for (var iz2 = rz0; iz2 <= rz1; iz2++) {
        for (var ix2 = rx0; ix2 <= rx1; ix2++) {
          st[ix2 + iz2 * w] = mp.stateAt(minX + (ix2 + 0.5) * cell, minZ + (iz2 + 0.5) * cell)
        }
      }
    }
  }
  // 2) windowed chamfer: re-initialize the dirty bbox plus the propagation margin, two passes whose edge reads fall
  //    through to the previous distances outside the window (the exactness bound of the invariant)
  var wx0 = 0, wx1 = -1, wz0 = 0, wz1 = -1
  if (ranges) {
    var margin = Math.ceil(need) + 3
    wx0 = dMinX - margin
    if (wx0 < 0) wx0 = 0
    wx1 = dMaxX + margin
    if (wx1 > w - 1) wx1 = w - 1
    wz0 = dMinZ - margin
    if (wz0 < 0) wz0 = 0
    wz1 = dMaxZ + margin
    if (wz1 > h - 1) wz1 = h - 1
  }
  var INF = 1e6
  for (var z = wz0; z <= wz1; z++) {
    for (var x = wx0; x <= wx1; x++) {
      var qi = x + z * w
      dist[qi] = free[st[qi]] ? INF : 0
    }
  }
  for (var z1 = wz0; z1 <= wz1; z1++) {
    for (var x1 = wx0; x1 <= wx1; x1++) {
      var q = x1 + z1 * w
      var d = dist[q]
      if (d === 0) continue
      if (x1 > 0) d = Math.min(d, dist[q - 1] + 1)
      if (z1 > 0) d = Math.min(d, dist[q - w] + 1)
      if (x1 > 0 && z1 > 0) d = Math.min(d, dist[q - w - 1] + 1.4142)
      if (x1 < w - 1 && z1 > 0) d = Math.min(d, dist[q - w + 1] + 1.4142)
      dist[q] = d
    }
  }
  for (var z2 = wz1; z2 >= wz0; z2--) {
    for (var x2 = wx1; x2 >= wx0; x2--) {
      var q2 = x2 + z2 * w
      var d2 = dist[q2]
      if (d2 === 0) continue
      if (x2 < w - 1) d2 = Math.min(d2, dist[q2 + 1] + 1)
      if (z2 < h - 1) d2 = Math.min(d2, dist[q2 + w] + 1)
      if (x2 < w - 1 && z2 < h - 1) d2 = Math.min(d2, dist[q2 + w + 1] + 1.4142)
      if (x2 > 0 && z2 < h - 1) d2 = Math.min(d2, dist[q2 + w - 1] + 1.4142)
      dist[q2] = d2
    }
  }
  // 3) did any core cell inside the window flip, or did the window move drop region cells? (outside the window
  //    the invariant pins the core set)
  var changed = dropped
  for (var z4 = wz0; z4 <= wz1 && !changed; z4++) {
    for (var x4 = wx0; x4 <= wx1; x4++) {
      var q4 = x4 + z4 * w
      if ((dist[q4] >= need) !== (regionOfCell[q4] >= 0)) { changed = true; break }
    }
  }
  // the dead-end bitmap geometry follows the bounds: after a window move it must be rebuilt even without flips
  var fw = Math.max(1, Math.ceil(w * cell / mp.cell))
  var fh = Math.max(1, Math.ceil(h * cell / mp.cell))
  var bwx0 = Math.floor(minX / mp.cell)
  var bwz0 = Math.floor(minZ / mp.cell)
  if (!changed) {
    // the core set is unchanged: the region list of the previous build is still exact (ids and centroids are
    // properties of the world cells, not of the window)
    if (!moved) return rmRegionOut(prev.regions, prev.deadCells, pc.deadCount, w, h, minX, minZ, cell, rmcOf(newVers, mp.ver, 0, nDirty))
    var bits2 = new Uint8Array((fw * fh + 7) >> 3)
    var deadCount2 = 0
    if (markDead) {
      for (var c5b = 0; c5b < w * h; c5b++) {
        if (regionOfCell[c5b] < 0) continue
        var cx5b = c5b % w
        var cz5b = (c5b - cx5b) / w
        var bx5b = Math.floor((minX + (cx5b + 0.5) * cell) / mp.cell) - bwx0
        var bz5b = Math.floor((minZ + (cz5b + 0.5) * cell) / mp.cell) - bwz0
        if (bx5b < 0 || bz5b < 0 || bx5b >= fw || bz5b >= fh) continue
        var bi5b = bz5b * fw + bx5b
        if (!(bits2[bi5b >> 3] & (1 << (bi5b & 7)))) {
          bits2[bi5b >> 3] |= 1 << (bi5b & 7)
          deadCount2++
        }
      }
    }
    var deadCells2 = {
      size: deadCount2, bits: bits2, x0: bwx0, z0: bwz0, w: fw, h: fh,
      has: function (k) {
        var cxk = Math.floor(k / 8388608) - 4194304
        var czk = k - (cxk + 4194304) * 8388608 - 4194304
        var bxk = cxk - bwx0
        var bzk = czk - bwz0
        if (bxk < 0 || bzk < 0 || bxk >= fw || bzk >= fh) return false
        var bik = bzk * fw + bxk
        return (bits2[bik >> 3] & (1 << (bik & 7))) !== 0
      },
    }
    var rmc2 = rmcOf(newVers, mp.ver, 0, nDirty)
    rmc2.bits = bits2
    rmc2.deadCount = deadCount2
    rmc2.bx0 = bwx0
    rmc2.bz0 = bwz0
    rmc2.bw = fw
    rmc2.bh = fh
    return rmRegionOut(prev.regions, deadCells2, deadCount2, w, h, minX, minZ, cell, rmc2)
  }
  // 4) core topology changed: rerun the full-rebuild flood fill and bitmap marking over the updated arrays
  //    (same loops, same scan order — region ids stay byte-identical to a full rebuild)
  regionOfCell.fill(-1)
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
        var n0 = nx2 + nz2 * w
        if (regionOfCell[n0] >= 0 || dist[n0] < need) continue
        regionOfCell[n0] = rid
        stack.push(n0)
      }
    }
    regions.push({ id: rid, cells: cnt, cx: minX + (sx2 / cnt + 0.5) * cell, cz: minZ + (sz2 / cnt + 0.5) * cell })
  }
  var bits = moved || pc.bw !== fw || pc.bh !== fh ? new Uint8Array((fw * fh + 7) >> 3) : pc.bits
  var deadCount = 0
  if (markDead) {
    bits.fill(0)
    for (var c5 = 0; c5 < w * h; c5++) {
      var rr = regionOfCell[c5]
      if (rr < 0) continue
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
  var rmc3 = rmcOf(newVers, mp.ver, 0, nDirty)
  rmc3.bits = bits
  rmc3.deadCount = deadCount
  rmc3.bx0 = bwx0
  rmc3.bz0 = bwz0
  rmc3.bw = fw
  rmc3.bh = fh
  return rmRegionOut(regions, deadCells, deadCount, w, h, minX, minZ, cell, rmc3)
}
// @kernel-end
