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
// @kernel-end
