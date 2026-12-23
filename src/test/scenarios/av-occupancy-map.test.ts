/* eslint-disable @typescript-eslint/no-explicit-any -- the stage is plain JS evaluated from source */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { readAvStackStageCode } from '@/globalPipeline/avStackStagePaths'

/**
 * Occupancy grid helpers of `av-perception.js` (tri-state area memory): free evidence from rays, driven evidence from
 * the hull, static/dynamic occupied cells with precedence and decay, distance eviction under the cell budget.
 * Driven end-to-end behaviour is covered by the maze/evasion/fleet suites and the route-memory acceptance tests.
 */
const src = fs.readFileSync(path.resolve(__dirname, '../../../public/global/transformers/av-stack/av-perception.js'), 'utf8')
// the generated stage code (shared grid-search kernel inlined, exactly what the shipped library executes)
const memSrc = readAvStackStageCode('routeMemory')
const mem = new Function(`${memSrc}; return { readAreaMap, gridPlan, adaptiveGridPlan, leadPoint, mapRegions }`)() as {
  readAreaMap: (mp: any) => any
  gridPlan: (mp: any, fx: number, fz: number, gx: number, gz: number, o?: any) => { path: Array<[number, number]>; cost: number; reached: boolean; frontier: boolean; expanded: number }
  adaptiveGridPlan: (mp: any, fx: number, fz: number, gx: number, gz: number, o: any) => { path: Array<[number, number]>; reached: boolean; expanded: number; passes: number }
  leadPoint: (p: Array<[number, number]>, lead: number) => [number, number] | null
  mapRegions: (mp: any, o?: any) => { regions: Array<{ id: number; cells: number; cx: number; cz: number }>; deadRegions: Record<number, number>; deadCells: { size: number; has: (key: number) => boolean; bits?: Uint8Array } }
}
const { readAreaMap, gridPlan, leadPoint, mapRegions } = mem
const transformMemory = new Function(`${memSrc}; return transform`)() as
  (input: any, dt: number, params: any, state: any, api: any) => unknown

const api = new Function(
  `${src}; return { occStore, occSetAt, occRead, occMarkFree, occMarkDrive, occEvict, occPublish, OCC_FREE, OCC_DRIVEN, OCC_OCC, OCC_DYN }`,
)() as {
  occStore: (state: any, cell: number, tile: number) => any
  occSetAt: (g: any, x: number, z: number, v: number, now: number, ttl: number, create: boolean) => number
  occRead: (g: any, x: number, z: number) => number
  occMarkFree: (g: any, x0: number, z0: number, x1: number, z1: number, now: number, ttl: number) => void
  occMarkDrive: (g: any, px: number, pz: number, yaw: number, hl: number, hw: number, now: number, ttl: number) => void
  occEvict: (g: any, px: number, pz: number, maxCells: number) => void
  occPublish: (g: any) => any
  OCC_FREE: number
  OCC_DRIVEN: number
  OCC_OCC: number
  OCC_DYN: number
}
const { occStore, occSetAt, occRead, occMarkFree, occMarkDrive, occEvict, occPublish, OCC_FREE, OCC_DRIVEN, OCC_OCC, OCC_DYN } = api

function grid() {
  return occStore({}, 0.5, 16)
}

describe('occupancy grid: tri-state evidence', () => {
  it('starts unknown and marks only the cells a ray passed through', () => {
    const g = grid()
    expect(occRead(g, 0, 0)).toBe(0) // never observed
    occMarkFree(g, 0, 0, 5, 0, 1, 2) // a ray from (0,0) to (5,0)
    expect(occRead(g, 0.2, 0.2)).toBe(OCC_FREE)
    expect(occRead(g, 4.8, 0)).toBe(OCC_FREE)
    expect(occRead(g, 0, 3)).toBe(0) // beside the ray: still unknown
    expect(occRead(g, 9, 0)).toBe(0) // beyond it: still unknown
  })

  it('precedence: static occupied is permanent, driven beats seen, dynamic occupied yields to a fresh free ray', () => {
    const g = grid()
    occSetAt(g, 0, 0, OCC_OCC, 1, 2, true) // a wall
    occMarkFree(g, -5, 0, 5, 0, 2, 2) // a ray straight through the wall cell
    expect(occRead(g, 0, 0)).toBe(OCC_OCC) // never erased by a grazing ray
    occMarkDrive(g, 3, 0, 0, 1, 1, 3, 2)
    expect(occRead(g, 3, 0)).toBe(OCC_DRIVEN)
    occMarkFree(g, 2, 0, 4, 0, 4, 2)
    expect(occRead(g, 3, 0)).toBe(OCC_DRIVEN) // seen does not downgrade driven
    occSetAt(g, 6, 0, OCC_DYN, 5, 2, true) // a car stands there
    expect(occRead(g, 6, 0)).toBe(OCC_DYN)
    occMarkFree(g, 5, 0, 7, 0, 6, 2)
    expect(occRead(g, 6, 0)).toBe(OCC_FREE) // it drove on: no ghost
  })

  it('a dynamic blocker decays back to free after the dynamic ttl', () => {
    const g = grid()
    occSetAt(g, 2, 0, OCC_DYN, 10, 2, true)
    expect(occRead(g, 2, 0)).toBe(OCC_DYN)
    // any later write into the same tile first decays the stale dynamic blockers
    occSetAt(g, 2.5, 0.5, OCC_FREE, 13, 2, true)
    expect(occRead(g, 2, 0)).toBe(OCC_FREE)
    expect(g.n[OCC_DYN]).toBe(0)
  })

  it('a static blocker does not decay', () => {
    const g = grid()
    occSetAt(g, 2, 0, OCC_OCC, 10, 2, true)
    occSetAt(g, 2.5, 0.5, OCC_FREE, 100, 2, true)
    expect(occRead(g, 2, 0)).toBe(OCC_OCC)
  })

  it('counts every cell state and keeps the counters consistent', () => {
    const g = grid()
    occMarkFree(g, 0, 0, 2, 0, 1, 2)
    occSetAt(g, 10, 0, OCC_OCC, 1, 2, true)
    occMarkDrive(g, 20, 0, 0, 1, 1, 1, 2)
    const pub = occPublish(g)
    expect(pub.free).toBe(g.n[OCC_FREE])
    expect(pub.occ).toBe(g.n[OCC_OCC] + g.n[OCC_DYN])
    expect(pub.driven).toBe(g.n[OCC_DRIVEN])
    expect(g.n[0] + g.n[1] + g.n[2] + g.n[3] + g.n[4]).toBe(g.cells)
    expect(g.n[OCC_OCC]).toBe(1)
    expect(g.n[OCC_DRIVEN]).toBeGreaterThan(0)
  })

  it('publishes the read-only view the stages consume', () => {
    const g = grid()
    occMarkFree(g, 0, 0, 3, 0, 1, 2)
    const pub = occPublish(g)
    expect(pub.cell).toBe(0.5)
    expect(pub.ver).toBe(g.ver)
    expect(pub.cells).toBe(g.cells)
    expect(typeof pub.bytes).toBe('number')
    expect(pub.stateAt(1, 0)).toBe(OCC_FREE)
    expect(pub.cellState(2, 0)).toBe(OCC_FREE)
    expect(pub.stateAt(-0.5, 0)).toBe(0)
    expect(pub.bounds()).toEqual({ minX: 0, maxX: 8, minZ: 0, maxZ: 8 })
    expect(Object.keys(pub)).not.toContain('stateAt')

    const visits: number[][] = []
    const cursor = pub.visitCells(0, (x: number, z: number, state: number) => {
      visits.push([x, z, state])
      return true
    })
    pub.visitCells(cursor, (x: number, z: number, state: number) => {
      visits.push([x, z, state])
      return true
    })
    expect(visits).toEqual([[0.25, 0.25, OCC_FREE], [0.75, 0.25, OCC_FREE]])

    // A structured clone retains the older data shape and takes the compatibility path.
    const wireMap = structuredClone(pub)
    expect(wireMap.tiles).toBeInstanceOf(Map)
    expect(wireMap.stateAt).toBeUndefined()
    const legacy = readAreaMap(wireMap)
    expect(legacy.bounds()).toEqual(pub.bounds())
    expect(legacy.stateAt(1, 0)).toBe(pub.stateAt(1, 0))
    const legacyVisits: number[][] = []
    expect(legacy.visitCells(0, (x: number, z: number, state: number) => {
      legacyVisits.push([x, z, state])
      return true
    })).toBe(cursor)
    expect(legacyVisits).toEqual(visits.slice(0, 1))
  })

  it('the version counter moves on every change (consumers cache on it)', () => {
    const g = grid()
    const v0 = g.ver
    occMarkFree(g, 0, 0, 2, 0, 1, 2)
    const v1 = g.ver
    expect(v1).toBeGreaterThan(v0)
    occMarkFree(g, 0, 0, 2, 0, 2, 2) // same cells, same state: no change
    expect(g.ver).toBe(v1)
  })

  it('evicts the tiles farthest from the car when the cell budget is exceeded', () => {
    const g = grid()
    // 0.5 m cells, 16 x 16 per tile = 8 m tiles: three tiles in a row along x, the far one at x = 100
    occMarkFree(g, 0, 0, 0.4, 0, 1, 2)
    occMarkFree(g, 10, 0, 10.4, 0, 1, 2)
    occMarkFree(g, 100, 0, 100.4, 0, 1, 2)
    expect(g.tiles.size).toBe(3)
    const before = g.cells
    occEvict(g, 0, 0, 2 * 256) // budget = two tiles (eviction drains to 0.85 of it)
    expect(g.cells).toBeLessThan(before)
    expect(g.tiles.size).toBeLessThan(3)
    expect(occRead(g, 100, 0)).toBe(0) // the far tile is gone
    expect(occRead(g, 0, 0)).toBe(OCC_FREE) // the near ones stay
    expect(g.n[0] + g.n[1] + g.n[2] + g.n[3] + g.n[4]).toBe(g.cells)
  })

  it('does not evict while the budget holds', () => {
    const g = grid()
    occMarkFree(g, 0, 0, 3, 0, 1, 2)
    const size = g.tiles.size
    occEvict(g, 0, 0, 600000)
    expect(g.tiles.size).toBe(size)
  })
})

/** Synthetic occupancy map: world rects are filled with a state, everything else stays unknown (0). */
function makeMap() {
  const g = grid()
  const cell = 0.5
  const rect = (x0: number, z0: number, x1: number, z1: number, v: number) => {
    for (let x = x0; x < x1; x += cell) {
      for (let z = z0; z < z1; z += cell) occSetAt(g, x, z, v, 0, 2, true)
    }
  }
  return { map: () => occPublish(g), rect }
}

describe('grid route search cadence', () => {
  it('uses unrestricted routing at low speed and switches when moving', () => {
    const av: any = { ego: { t: 1, speedF: 2, fwd: [1, 0, 0] }, map: occPublish(grid()) }
    const input = { position: [0, 0, 0], target: { pose: { position: [50, 0, 0] } }, av }
    const state: any = {}
    const api = { watch: () => {} }
    const params = { memory: true, memAdaptive: true, memDebugDraw: false }
    transformMemory(input, 1 / 60, params, state, api)
    expect(state.gridPlan.adaptive).toBe(false)
    av.ego.t += 1 / 60
    av.ego.speedF = 10
    transformMemory(input, 1 / 60, params, state, api)
    expect(state.gridPlan.adaptive).toBe(true)
    expect(av.mem.ops).toBeGreaterThan(0)
  })

  it('does not survey or build the unused lane graph while routing on the grid', () => {
    const av: any = { ego: { t: 1, fwd: [1, 0, 0] }, map: occPublish(grid()) }
    const input = { position: [0, 0, 0], target: { pose: { position: [20, 0, 0] } }, av }
    const state: any = {}
    const api = { watch: () => {}, raycast: () => { throw new Error('unexpected survey') } }
    for (let i = 0; i < 120; i++) {
      av.ego.t += 1 / 60
      input.position[0] += 0.1
      transformMemory(input, 1 / 60, { memory: true, memDebugDraw: false }, state, api)
    }
    expect(state.g.nodes).toHaveLength(0)
    expect(state.surveyT).toBeUndefined()
  })

  it('reuses searches briefly and replans for a moved goal or newly blocked path', () => {
    const g = grid()
    const state: any = {}
    const api = { watch: () => {}, raycast: () => ({ hit: false, distance: 0 }), raycastSpread: () => ({ hit: false, distance: 0 }) }
    const av: any = { ego: { t: 1, fwd: [1, 0, 0] }, map: occPublish(g) }
    const input: any = { position: [0, 0, 0], target: { pose: { position: [20, 0, 0] } }, av }
    const params = { memory: true, memDebugDraw: false }
    const step = () => { transformMemory(input, 1 / 60, params, state, api); return av.mem.ops }
    expect(step()).toBeGreaterThan(0)
    av.ego.t += 1 / 60
    av.map = occPublish(g)
    expect(step()).toBe(0)
    input.target.pose.position[0] = 40
    av.ego.t += 1 / 60
    expect(step()).toBeGreaterThan(0)
    const blocked = state.gridPlan.plan.path[2]
    occSetAt(g, blocked[0], blocked[1], OCC_OCC, 1, 2, true)
    av.map = occPublish(g)
    av.ego.t += 1 / 60
    expect(step()).toBeGreaterThan(0)
    av.ego.t += 1
    expect(step()).toBeGreaterThan(0)
  })

  it('can search every frame when the interval is zero', () => {
    const av: any = { ego: { t: 1, fwd: [1, 0, 0] }, map: occPublish(grid()) }
    const input = { position: [0, 0, 0], target: { pose: { position: [10, 0, 0] } }, av }
    const state = {}
    const params = { memory: true, memDebugDraw: false, memPlanEvery: 0 }
    const api = { watch: () => {}, raycast: () => ({ hit: false, distance: 0 }), raycastSpread: () => ({ hit: false, distance: 0 }) }
    transformMemory(input, 1 / 60, params, state, api)
    expect(av.mem.ops).toBeGreaterThan(0)
    av.ego.t += 1 / 60
    transformMemory(input, 1 / 60, params, state, api)
    expect(av.mem.ops).toBeGreaterThan(0)
  })
})

describe('occupancy grid: A* router', () => {
  it('uses the first corridor when the target is reachable', () => {
    const { map } = makeMap()
    const plan = mem.adaptiveGridPlan(map(), 0, 0, 20, 0, { maxCells: 24000 })
    expect(plan.reached).toBe(true)
    expect(plan.passes).toBe(1)
    expect(plan.expanded).toBeLessThan(4000)
  })

  it('widens around a wall and keeps all passes within the budget', () => {
    const mp = {
      cell: 2,
      cellState: (x: number, z: number) => x === 4 && Math.abs(z) < 33 ? 3 : 0,
      stateAt: (x: number, z: number) => Math.floor(x / 2) === 4 && Math.abs(Math.floor(z / 2)) < 33 ? 3 : 0,
    }
    const plan = mem.adaptiveGridPlan(mp, 0, 0, 20, 0, { maxCells: 24000 })
    expect(plan.passes).toBe(3)
    expect(plan.reached).toBe(true)
    expect(plan.expanded).toBeLessThanOrEqual(24000)
    for (const p of plan.path) expect(mp.stateAt(p[0], p[1])).not.toBe(3)
  })

  it('returns a bounded partial path when the target is enclosed', () => {
    const { map, rect } = makeMap()
    rect(8, -100, 9, 100, 3)
    const plan = mem.adaptiveGridPlan(map(), 0, 0, 20, 0, { maxCells: 500 })
    expect(plan.reached).toBe(false)
    expect(plan.expanded).toBeLessThanOrEqual(500)
    expect(plan.path.length).toBeGreaterThan(0)
  })

  it('routes through a door between two rooms and leaves the walls alone', () => {
    const { map, rect } = makeMap()
    rect(0, 0, 10, 20, 2) // room A, driven
    rect(10, 8, 12, 12, 2) // door
    rect(12, 0, 22, 20, 2) // room B, driven
    rect(9.5, 0, 10, 8, 3) // wall south of the door
    rect(9.5, 12, 10, 20, 3) // wall north of the door
    const mp = map()
    const plan = gridPlan(mp, 2, 10, 20, 10, { unknownCost: 4 })
    expect(plan.reached).toBe(true)
    expect(plan.path.length).toBeGreaterThan(20)
    // the door is the only connection: the route crosses x ~ 11
    expect(plan.path.some((p) => Math.abs(p[0] - 11) < 1.5)).toBe(true)
    // never through a static blocker
    for (const p of plan.path) expect(mp.stateAt(p[0], p[1]) === 3).toBe(false)
  })

  it('a known detour wins over a shorter unknown shortcut (memUnknownCost)', () => {
    const { map, rect } = makeMap()
    rect(0, 0, 32, 4, 2) // near driven corridor (start)
    rect(0, 16, 32, 20, 2) // far driven corridor (goal)
    rect(30, 0, 34, 20, 2) // driven connection at the east end: the detour
    rect(0, 4, 30, 16, 0) // unseen band between the corridors: the straight shortcut
    // start bottom-left, goal top-left: straight through the unknown band, or the long known way round
    const mp = map()
    const cheap = gridPlan(mp, 2, 2, 2, 18, { unknownCost: 1, maxCells: 40000 })
    const costly = gridPlan(mp, 2, 2, 2, 18, { unknownCost: 8, maxCells: 40000 })
    expect(cheap.reached).toBe(true)
    expect(costly.reached).toBe(true)
    // a cheap unknown cuts through the band interior; an expensive one keeps to the driven corridors
    const inBand = (p: [number, number]) => p[0] < 28 && p[1] > 6 && p[1] < 14
    expect(cheap.path.some(inBand)).toBe(true)
    expect(costly.path.some(inBand)).toBe(false)
    expect(costly.cost).toBeGreaterThan(cheap.cost)
  })

  it('pushes into unknown space toward a goal it cannot reach and reports it as a frontier', () => {
    const { map, rect } = makeMap()
    rect(0, 0, 10, 10, 2) // one small known area
    const mp = map()
    const plan = gridPlan(mp, 2, 5, 60, 5, { unknownCost: 4, maxCells: 4000 })
    expect(plan.reached).toBe(false)
    expect(plan.frontier).toBe(true)
    const last = plan.path[plan.path.length - 1]
    expect(last[0]).toBeGreaterThan(20) // it pushed well beyond the known area
  })

  it('never plans into a static blocker even when the goal sits behind one', () => {
    const { map, rect } = makeMap()
    rect(0, 0, 10, 10, 2)
    rect(9.5, 0, 10.5, 10, 3) // wall
    const mp = map()
    const plan = gridPlan(mp, 2, 5, 20, 5, { unknownCost: 1, maxCells: 4000 })
    for (const p of plan.path) expect(mp.stateAt(p[0], p[1])).not.toBe(3)
  })
})

describe('occupancy grid: free regions and dead ends', () => {
  it('separates two wide areas by a narrow passage and reports both', () => {
    const { map, rect } = makeMap()
    rect(0, 0, 10, 20, 2)
    rect(10, 9, 12, 11, 2) // 2 m passage: narrower than 2 x memOpenHalf, so not part of a core
    rect(12, 0, 22, 20, 2)
    const mp = map()
    const rg = mapRegions(mp, { openHalf: 3 })
    expect(rg.regions.length).toBe(2)
    // the two cores touch each other through the passage
    expect(rg.regions[0].cells).toBeGreaterThan(10)
    expect(rg.regions[1].cells).toBeGreaterThan(10)
    // each has exactly one neighbour: by definition a single-connection area
    expect(Object.keys(rg.deadRegions).length).toBe(2)
    expect(rg.deadCells.size).toBeGreaterThan(0)
  })

  it('a stub pocket is a dead end, and a goal inside it is still reached', () => {
    const { map, rect } = makeMap()
    rect(0, 0, 20, 20, 2) // wide room
    rect(20, 9, 26, 11, 2) // 2 m corridor out (no core: too narrow)
    rect(26, 4, 32, 16, 2) // stub pocket at the end
    const mp = map()
    const rg = mapRegions(mp, { openHalf: 3 })
    expect(rg.regions.length).toBe(2)
    // the goal sits in the stub: the dead-end penalty must not make it unreachable
    const plan = gridPlan(mp, 2, 10, 29, 10, { deadCells: rg.deadCells, deadCost: 3 })
    expect(plan.reached).toBe(true)
    expect(plan.path[plan.path.length - 1][0]).toBeGreaterThan(27)
  })

  it('deadCells is a typed bitmap with the same packed-key contract as the boxed Set it replaced', () => {
    const { map, rect } = makeMap()
    rect(0, 0, 10, 10, 2) // room
    rect(10, 4, 16, 6, 2) // narrow corridor out (no core: too narrow)
    rect(16, 0, 24, 10, 2) // pocket at the end
    const mp = map()
    const rg = mapRegions(mp, { openHalf: 3 })
    expect(rg.deadCells.size).toBeGreaterThan(0)
    // typed bitmap, not a boxed Set: one bit per full-resolution cell over the region window
    expect(rg.deadCells.bits).toBeInstanceOf(Uint8Array)
    // has() takes the same packed router key: the marked keys are the full-resolution cells containing the
    // decimated region-cell centres (the same cells the boxed Set marked)
    const keyOf = (x: number, z: number) => (Math.floor(x / mp.cell) + 4194304) * 8388608 + (Math.floor(z / mp.cell) + 4194304)
    expect(rg.deadCells.has(keyOf(19.5, 4.5))).toBe(true) // pocket region cell centre
    expect(rg.deadCells.has(keyOf(4.5, 4.5))).toBe(true) // room region cell centre
    expect(rg.deadCells.has(keyOf(20, 5))).toBe(false) // not a decimated cell centre (unchanged contract)
    expect(rg.deadCells.has(keyOf(200, 200))).toBe(false) // outside the region window
  })

  it('routing keeps the lead point ahead of the car and stops before sharp corners', () => {
    const path: Array<[number, number]> = [
      [0, 0],
      [10, 0],
      [10, 10],
    ]
    const p = leadPoint(path, 18)
    expect(p).not.toBeNull()
    // the corner at (10, 0) is a ~90 degree turn: the waypoint stops there instead of turning
    expect(p![0]).toBeCloseTo(10, 1)
    expect(p![1]).toBeCloseTo(0, 1)
    // on a straight run the waypoint is `lead` metres ahead
    const straight = leadPoint([
      [0, 0],
      [30, 0],
    ], 18)
    expect(straight![0]).toBeCloseTo(18, 1)
  })
})

/** Incremental mapRegions: with `prev` (the previous analysis result) mapRegions only recomputes what changed since
 * that build — dirty occupancy tiles feed a windowed chamfer update; the flood fill and the dead-end bitmap are
 * reused unless a core cell flipped inside the window. Every extension here compares the incremental result against
 * a full rebuild of the same map, so any drift between the two goes red immediately. */
describe('mapRegions: incremental rebuild stays equivalent to the full rebuild', () => {
  const opts = { openHalf: 3 }

  /** Full and incremental rebuild of the same published map; `prev` is the previous incremental result. */
  const buildBoth = (g: any, prev?: any) => {
    const mp = occPublish(g)
    const full = mapRegions(mp, { ...opts }) as any
    const incr = mapRegions(mp, prev ? { ...opts, prev } : { ...opts }) as any
    return { mp, full, incr }
  }

  const expectEquivalent = (full: any, incr: any) => {
    expect(incr.regions).toEqual(full.regions)
    expect(incr.deadRegions).toEqual(full.deadRegions)
    expect(incr.w).toBe(full.w)
    expect(incr.h).toBe(full.h)
    expect(incr.ox).toBe(full.ox)
    expect(incr.oz).toBe(full.oz)
    expect(incr.cell).toBe(full.cell)
    expect(incr.deadCells.size).toBe(full.deadCells.size)
    expect(incr.deadCells.x0).toBe(full.deadCells.x0)
    expect(incr.deadCells.z0).toBe(full.deadCells.z0)
    expect(incr.deadCells.w).toBe(full.deadCells.w)
    expect(incr.deadCells.h).toBe(full.deadCells.h)
    const fb = full.deadCells.bits as Uint8Array | undefined
    const ib = incr.deadCells.bits as Uint8Array | undefined
    if (fb) {
      expect(ib).toBeInstanceOf(Uint8Array)
      expect([...(ib as Uint8Array)]).toEqual([...fb])
    } else {
      expect(ib).toBeUndefined() // the no-evidence early exit keeps the legacy Set shape
    }
    // the packed-key contract stays identical too
    const mp = { cell: 0.5 }
    const keyOf = (x: number, z: number) => (Math.floor(x / mp.cell) + 4194304) * 8388608 + (Math.floor(z / mp.cell) + 4194304)
    expect(incr.deadCells.has(keyOf(4.5, 4.5))).toBe(full.deadCells.has(keyOf(4.5, 4.5)))
    expect(incr.deadCells.has(keyOf(19.5, 4.5))).toBe(full.deadCells.has(keyOf(19.5, 4.5)))
  }

  it('follows a sequence of occupancy updates with outputs identical to the full rebuild', () => {
    const g = grid()
    const rect = (x0: number, z0: number, x1: number, z1: number, v: number, now = 0) => {
      for (let x = x0; x < x1; x += 0.5) for (let z = z0; z < z1; z += 0.5) occSetAt(g, x, z, v, now, 2, true)
    }
    // two rooms joined by a narrow passage, plus a stub pocket behind the second room
    rect(0, 0, 10, 10, 2)
    rect(10, 4.5, 12, 5.5, 2)
    rect(12, 0, 22, 10, 2)
    rect(22, 3, 26, 7, 2)
    rect(26, 0, 34, 10, 2)
    let prev: any = null
    let step = buildBoth(g, prev)
    expectEquivalent(step.full, step.incr)
    expect(step.incr.regions.length).toBeGreaterThan(1)
    prev = step.incr
    expect(prev.rmc).toBeDefined()
    expect(prev.rmc.full).toBe(1) // the first analysis has no previous build to reuse

    // nothing changed: the incremental rebuild reuses the previous regions and bitmap wholesale
    step = buildBoth(g, prev)
    expectEquivalent(step.full, step.incr)
    expect(step.incr.rmc.full).toBe(0)
    expect(step.incr.rmc.dirty).toBe(0)
    prev = step.incr

    // new free evidence in cells that were unknown inside existing tiles (bounds unchanged: incremental path)
    occMarkFree(g, 8.5, 0.5, 11.5, 4, 5, 2)
    step = buildBoth(g, prev)
    expectEquivalent(step.full, step.incr)
    expect(step.incr.rmc.full).toBe(0)
    expect(step.incr.rmc.dirty).toBeGreaterThan(0)
    prev = step.incr

    // a wall appears inside the first room: cores split, the flood fill must run again
    rect(4, 2, 4.5, 8, OCC_OCC, 6)
    step = buildBoth(g, prev)
    expectEquivalent(step.full, step.incr)
    expect(step.incr.rmc.full).toBe(0)
    prev = step.incr

    // free evidence beyond the current bounds: the window is re-anchored incrementally (row copies, not a rescan)
    occMarkFree(g, 24, 12, 40, 20, 7, 2)
    step = buildBoth(g, prev)
    expectEquivalent(step.full, step.incr)
    expect(step.incr.rmc.full).toBe(0)
    expect(step.incr.rmc.dirty).toBeGreaterThan(0)
    prev = step.incr

    // dynamic blockers cut the passage and the pocket entrance
    rect(10.5, 4.5, 11.5, 5.5, OCC_DYN, 8)
    rect(22, 3.5, 22.5, 6.5, OCC_DYN, 8)
    step = buildBoth(g, prev)
    expectEquivalent(step.full, step.incr)
    expect(step.incr.rmc.full).toBe(0)
    prev = step.incr

    // the dynamic blockers decay back to free (a write into their tiles after the ttl scans the stale cells)
    rect(12.5, 0.5, 13, 0.8, OCC_FREE, 20)
    step = buildBoth(g, prev)
    expectEquivalent(step.full, step.incr)
    expect(occRead(g, 11, 5)).toBe(OCC_FREE) // the decay really happened
    expect(step.incr.rmc.full).toBe(0)
    prev = step.incr

    // the hull drives through the second room: driven evidence is free like seen
    occMarkDrive(g, 16, 5, 0, 2.15, 1.15, 22, 2)
    step = buildBoth(g, prev)
    expectEquivalent(step.full, step.incr)
    expect(step.incr.rmc.full).toBe(0)
    prev = step.incr

    // eviction drops the farthest tiles and shrinks the bounds: the cached window is re-anchored (row copies of
    // the overlap, the margins re-sampled) instead of starting over
    const tilesBefore = g.tiles.size
    occEvict(g, 0, 0, Math.max(600, Math.floor(tilesBefore * 0.4)))
    step = buildBoth(g, prev)
    expectEquivalent(step.full, step.incr)
    expect(g.tiles.size).toBeLessThan(tilesBefore)
    expect(step.incr.rmc.full).toBe(0)
    prev = step.incr

    // and incremental updates keep working on the shrunken map (a wall inside a remaining room)
    occSetAt(g, 3, 3, OCC_OCC, 30, 2, true)
    step = buildBoth(g, prev)
    expectEquivalent(step.full, step.incr)
    expect(step.incr.rmc.full).toBe(0)
    expect(step.incr.rmc.dirty).toBeGreaterThan(0)
  })

  it('a stale or incompatible prev falls back to the full rebuild without changing the output', () => {
    const g = grid()
    occMarkFree(g, 0, 0, 10, 10, 1, 2)
    const other = grid()
    occMarkFree(other, 0, 0, 10, 10, 1, 2)
    const otherPrev = mapRegions(occPublish(other), { ...opts }) as any
    expect(otherPrev.rmc).toBeDefined()
    const { full, incr } = buildBoth(g, otherPrev) // prev built from a different occupancy grid
    expectEquivalent(full, incr)
    expect(incr.rmc.full).toBe(1) // tiles identity mismatch: no incremental update
    // a prev from a map with different bounds is also rejected
    const small = grid()
    occMarkFree(small, 100, 100, 104, 104, 1, 2)
    const smallPrev = mapRegions(occPublish(small), { ...opts }) as any
    const again = buildBoth(g, smallPrev)
    expectEquivalent(again.full, again.incr)
    expect(again.incr.rmc.full).toBe(1)
  })

  it('a dyn wall that splits a core decays back to free, and only the decay tile-version bump tells the incremental rebuild', () => {
    const g = grid()
    // a 14 x 14 m driven room: the unknown tiles around it inside the bounds give the clearance contrast
    for (let x = 0; x < 14; x += 0.5) for (let z = 0; z < 14; z += 0.5) occSetAt(g, x, z, OCC_DRIVEN, 0, 2, true)
    let step = buildBoth(g)
    expectEquivalent(step.full, step.incr)
    expect(step.full.regions.length).toBe(1)
    let prev = step.incr
    // a dynamic wall across the room splits the core into two regions
    for (let z = 0; z < 14; z += 0.5) for (let x = 6; x < 7; x += 0.5) occSetAt(g, x, z, OCC_DYN, 10, 2, true)
    step = buildBoth(g, prev)
    expectEquivalent(step.full, step.incr)
    expect(step.incr.rmc.full).toBe(0)
    expect(step.incr.rmc.dirty).toBeGreaterThan(0)
    expect(step.full.regions.length).toBe(2) // the wall really splits the core
    prev = step.incr
    // the wall decays: no-op writes into its tiles well after the ttl scan the stale cells. The writes change
    // nothing themselves (driven stays driven), so the decay's tile-version bump is the ONLY dirty signal a
    // missing bump here must fail the equivalence below: the incremental rebuild would keep the split core
    occSetAt(g, 1, 1, OCC_FREE, 30, 2, true)
    occSetAt(g, 1, 9, OCC_FREE, 30, 2, true)
    expect(occRead(g, 6, 5)).toBe(OCC_FREE) // the wall really decayed (both of its tiles)
    expect(occRead(g, 6, 10)).toBe(OCC_FREE)
    step = buildBoth(g, prev)
    expect(step.incr.rmc.full).toBe(0)
    expect(step.incr.rmc.dirty).toBeGreaterThan(0) // the decayed tiles must show up as dirty
    expect(step.full.regions.length).toBe(1) // the core is whole again
    expectEquivalent(step.full, step.incr)
  })

  it('a randomized update sequence keeps incremental and full rebuilds identical', () => {
    const g = grid()
    let s = 123456789
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
    let now = 0
    // a starting maze-ish layout: several rooms, passages and walls
    for (let room = 0; room < 6; room++) {
      const x0 = (room % 3) * 16, z0 = Math.floor(room / 3) * 16
      for (let x = x0 + 1; x < x0 + 12; x += 0.5)
        for (let z = z0 + 1; z < z0 + 12; z += 0.5) occSetAt(g, x, z, OCC_FREE, now, 2, true)
      for (let x = x0; x <= x0 + 12; x += 0.5) { occSetAt(g, x, z0, OCC_OCC, now, 2, true); occSetAt(g, x, z0 + 12, OCC_OCC, now, 2, true) }
      for (let z = z0; z <= z0 + 12; z += 0.5) { occSetAt(g, x0, z, OCC_OCC, now, 2, true); occSetAt(g, x0 + 12, z, OCC_OCC, now, 2, true) }
      if (room < 5) occMarkFree(g, x0 + 12, z0 + 6, x0 + 16, z0 + 6, now, 2) // door to the next room
    }
    let prev: any = null
    let incrRuns = 0
    let fullRuns = 0
    let maxRegions = 0
    let maxDead = 0
    let lastDyn: [number, number] | null = null
    for (let stepI = 0; stepI < 80; stepI++) {
      now += 1 + Math.floor(rnd() * 3)
      const kind = stepI % 9
      const cx = Math.floor(rnd() * 44) + 0.5
      const cz = Math.floor(rnd() * 30) + 0.5
      if (kind === 0 || kind === 1) {
        // new free evidence around a random point (a ray)
        occMarkFree(g, cx, cz, cx + (rnd() - 0.5) * 20, cz + (rnd() - 0.5) * 20, now, 2)
      } else if (kind === 2) {
        // a small static wall cluster
        for (let i = 0; i < 1 + Math.floor(rnd() * 4); i++)
          occSetAt(g, cx + i * 0.5, cz, OCC_OCC, now, 2, true)
      } else if (kind === 3) {
        // dynamic blockers (decay later)
        for (let i = 0; i < 1 + Math.floor(rnd() * 6); i++)
          occSetAt(g, cx + i * 0.5, cz, OCC_DYN, now, 2, true)
        lastDyn = [cx, cz]
      } else if (kind === 4) {
        // the hull drives a stretch
        occMarkDrive(g, cx, cz, rnd() * Math.PI, 2.15, 1.15, now, 2)
      } else if (kind === 5) {
        // trigger the dyn decay of stale tiles well after the ttl: write free over the last dyn cluster's driven
        // neighbour cell (a no-op change-wise, so the decay's tile-version bump is the only dirty signal)
        if (lastDyn) occSetAt(g, lastDyn[0], lastDyn[1] + 0.5, OCC_FREE, now + 30, 2, true)
      } else if (kind === 6 && g.tiles.size > 40) {
        // evict the farthest tiles (sometimes shrinks the bounds: a full rebuild next)
        occEvict(g, cx, cz, Math.floor(g.cells * (0.5 + rnd() * 0.4)))
      }
      // kinds 7 and 8: no change this step
      const { full, incr } = buildBoth(g, prev)
      expectEquivalent(full, incr)
      if (prev) {
        if (incr.rmc.full === 0) incrRuns++
        else fullRuns++
      }
      maxRegions = Math.max(maxRegions, full.regions.length)
      maxDead = Math.max(maxDead, full.deadCells.size)
      prev = incr
    }
    // the incremental path must actually have run for the large majority of updates
    expect(incrRuns).toBeGreaterThan(50)
    expect(incrRuns + fullRuns).toBe(79)
    expect(maxRegions).toBeGreaterThan(0)
    expect(maxDead).toBeGreaterThan(0)
  })
})
