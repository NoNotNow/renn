/* eslint-disable @typescript-eslint/no-explicit-any -- the stage is plain JS evaluated from source */
import { describe, expect, it } from 'vitest'
import { readAvStackStageCode } from '@/globalPipeline/avStackStagePaths'

/**
 * Route memory (av-route-memory.js): graph learning from a synthetic pose stream (no simulation) — support/turn nodes,
 * driven edges, thin-wall separation, seen openings (stubbed rays), teleport trail break, memory caps/eviction,
 * carrot activation gates, off = bit-identical. The driven end-to-end cases are `av-route-memory.integration.test.ts`.
 */
// the generated stage code (shared grid-search kernel inlined, exactly what the shipped library executes)
const src = readAvStackStageCode('routeMemory')
const transform = new Function(`${src}; return transform`)() as (input: any, dt: number, params: any, state: any, api: any) => any

type P = [number, number]
type Seg = { a: P; b: P }

/** Wall points of an axis-aligned wall every 1 m (smap list shape). */
function wall(a: P, b: P): P[] {
  const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1])))
  return Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n] as P)
}

/** Ray-vs-wall-segments stub (2D, origin z index 2, direction z index 2). */
function rayWalls(walls: Seg[]) {
  return function raycast(origin: number[], fwd: number[], _maxDistance?: number) {
    const ox = origin[0], oz = origin[2]
    const dx = fwd[0], dz = fwd[2]
    let best = Infinity
    for (const w of walls) {
      const sx = w.b[0] - w.a[0], sz = w.b[1] - w.a[1]
      const den = dx * sz - dz * sx
      if (Math.abs(den) < 1e-9) continue
      const t = ((w.a[0] - ox) * sz - (w.a[1] - oz) * sx) / den
      const u = ((w.a[0] - ox) * dz - (w.a[1] - oz) * dx) / den
      if (t > 0.5 && u >= 0 && u <= 1 && t < best) best = t
    }
    return best < Infinity ? { hit: true, distance: best, entityId: 'wall' } : { hit: false, distance: 0, entityId: '' }
  }
}

/** Drive the stage like the sim does: 60 fps steps, av.ego precomputed from the yaw, av.smap fixed. */
function driver(params: Record<string, unknown> = {}, smapList: P[] = [], _walls: Seg[] = []) {
  const state: any = {}
  const watch: Record<string, unknown> = {}
  const lines: { from: number[]; to: number[]; color: string }[] = []
  let yaw = 0
  let t = 0
  let goal: P | null = null
  const api: any = {
    watch: (label: string, v: unknown) => { watch[label] = v },
    visualizeLine: (from: number[], to: number[], color: string) => { lines.push({ from, to, color }) },
    raycast: () => ({ hit: false, distance: 0, entityId: '' }),
    raycastSpread: () => ({ hit: false, distance: 0, entityId: '' }),
  }
  return {
    state,
    watch,
    lines,
    setRaycast(fn: (origin: number[], fwd: number[], maxDistance?: number) => { hit: boolean; distance: number; entityId: string }) {
      api.raycast = fn
    },
    setSpread(fn: (origin: number[], dir: number[], maxDistance: number, spreadWidth: number, rayCount: number) => { hit: boolean; distance: number }) {
      api.raycastSpread = fn
    },
    setGoal(g: P | null) {
      goal = g
    },
    /** One 60 Hz step: pose (x, z), yaw (rad), av extras. Returns { input, av } after the stage ran. */
    step(x: number, z: number, yawArg?: number, avExtra: Record<string, unknown> = {}, dt = 1 / 60) {
      if (yawArg !== undefined) yaw = yawArg
      t += dt
      const fwd = [Math.cos(yaw), 0, Math.sin(yaw)]
      const avObj: any = {
        ego: { t, dt, pos: [x, 0, z], fwd, speedF: 10, yawRate: 0, kappa: 0 },
        smap: { list: smapList, ver: smapList.length },
        vehicle: { width: 4, length: 8 },
        ...avExtra,
      }
      const input: any = {
        position: [x, 0, z],
        rotation: [0, yaw, 0],
        velocity: [fwd[0] * 10, 0, fwd[2] * 10],
        entityId: 'car1',
        ...(goal ? { target: { pose: { position: [goal[0], 0, goal[1]] } } } : {}),
        ...avExtra,
      }
      input.av = avObj
      const out = transform(input, dt, { ...params }, state, api)
      return { input, out, av: avObj }
    },
  }
}

/** BFS over the graph's edges; true when from reaches to. */
function connected(g: any, from: number, to: number): boolean {
  const adj = new Map<number, number[]>()
  for (const ed of g.edges) {
    if (!adj.has(ed.a)) adj.set(ed.a, [])
    if (!adj.has(ed.b)) adj.set(ed.b, [])
    adj.get(ed.a)!.push(ed.b)
    adj.get(ed.b)!.push(ed.a)
  }
  const seen = new Set<number>([from])
  const queue = [from]
  while (queue.length) {
    const n = queue.shift()!
    if (n === to) return true
    for (const m of adj.get(n) ?? []) if (!seen.has(m)) { seen.add(m); queue.push(m) }
  }
  return false
}

describe('route memory (av-route-memory)', () => {
  it('is bit-identical when off: no state, no blackboard writes', () => {
    const d = driver({ memory: false })
    const { out } = d.step(0, 0, 0)
    d.step(2, 0, 0)
    expect(out).toEqual({})
    expect(d.state.g).toBeUndefined()
    expect(d.watch['av.mem']).toBeUndefined()
  })

  it('builds nodes and edges from a driven pose stream (straight run + turn)', () => {
    const d = driver({ memory: true })
    for (let i = 0; i <= 240; i++) d.step(i * 0.25, 0, 0) // 60 m straight
    const g = d.state.g
    const nodes = g.nodes.filter((n: any) => n)
    // the first 24 m have no anchor node; commits at 24 m and 48 m; simplification keeps straight runs one edge
    expect(nodes.length).toBe(2)
    expect(g.edges.length).toBe(1)
    expect(g.edges[0].len).toBeGreaterThan(20)
    expect(g.edges[0].ev).toBe(0)
    // a 90 deg turn over ~2 m commits a turn node; simplification then dissolves the mid support node (24-48-60 straight)
    for (let i = 0; i <= 24; i++) d.step(60 + i * 0.1, i * 0.1, Math.PI / 2)
    const kinds = d.state.g.nodes.filter((n: any) => n).map((n: any) => n.kind)
    expect(kinds).toContain(1) // turn node
    expect(d.state.g.edges.length).toBe(1) // 24..60 is one straight edge now
  })

  it('a teleport breaks the trail: no edge across the jump (two components)', () => {
    const d = driver({ memory: true })
    for (let i = 0; i <= 240; i++) d.step(-40 + i * 0.25, 0, 0) // drive to (20, 0)
    const firstNode = d.state.node
    d.step(60, 100) // teleport 100+ m away
    for (let i = 0; i <= 240; i++) d.step(60, 100 + i * 0.25, Math.PI / 2) // drive +z
    const g = d.state.g
    const lastNode = d.state.node
    expect(lastNode).toBeGreaterThanOrEqual(0)
    expect(connected(g, firstNode, lastNode)).toBe(false) // no edge was invented across the jump
  })

  it('thin wall: two corridors 6 m apart stay separate (no snap across the wall)', () => {
    // corridor A: z in [-4, 6] (walls z=-4 / z=6), corridor B: z in [8, 16] (walls z=8 / z=16); the car drives A at z=0, B at z=12
    const smap: P[] = [...wall([-40, -4], [40, -4]), ...wall([-40, 6], [40, 6]), ...wall([-40, 8], [40, 8]), ...wall([-40, 16], [40, 16])]
    const d = driver({ memory: true }, smap)
    for (let i = 0; i <= 240; i++) d.step(-40 + i * 0.25, 0, 0) // corridor A
    const firstNode = d.state.node
    d.step(-40, 12) // teleport to corridor B
    for (let i = 0; i <= 240; i++) d.step(-40 + i * 0.25, 12, 0) // drive corridor B
    const g = d.state.g
    const lastNode = d.state.node
    expect(connected(g, firstNode, lastNode)).toBe(false)
    // and no edge's path crosses the wall band z in (6, 8)
    for (const ed of g.edges) {
      for (let i = 1; i < ed.pts.length; i++) {
        const z1 = ed.pts[i - 1][1], z2 = ed.pts[i][1]
        const crosses = (z1 < 7 && z2 > 7) || (z1 > 7 && z2 < 7)
        expect(crosses, JSON.stringify(ed.pts)).toBe(false)
      }
    }
  })

  it('seen opening: the survey confirms a vehicle-wide corridor through a door (seen edge + opening node)', () => {
    // corridor along x (end walls close it), wall at z=6 with a door at x in (-3, 3); the car drives +x from -20,
    // commits a support node before the door, then surveys through the door
    const walls: Seg[] = [
      { a: [-40, -6], b: [40, -6] },           // south wall (closed corridor)
      { a: [-40, 6], b: [-4, 6] }, { a: [4, 6], b: [40, 6] }, // north wall with the door
      { a: [-40, -6], b: [-40, 6] }, { a: [40, -6], b: [40, 6] }, // end walls
    ]
    const smap: P[] = walls.flatMap((w) => wall(w.a, w.b))
    const d = driver({ memory: true, memSurveyEvery: 0.1 }, smap, walls)
    d.setRaycast(rayWalls(walls))
    d.setSpread((origin, dir, maxDistance) => {
      const r = rayWalls(walls)(origin, dir, maxDistance)
      return { hit: r.hit, distance: r.distance }
    })
    // start at -30 so the first support node (-6) exists before the door (|x| < 4); surveys every 1.5 m
    for (let i = 0; i <= 200; i++) d.step(-30 + i * 0.25, 0, 0)
    const g = d.state.g
    // a seen edge whose direction points through the door (|dz| dominant) exists
    const throughDoor = g.edges.filter((ed: any) => {
      const a = g.nodes[ed.a], b = g.nodes[ed.b]
      return ed.ev === 1 && Math.abs(b.z - a.z) > Math.abs(b.x - a.x)
    })
    expect(throughDoor.length).toBeGreaterThanOrEqual(1)
    expect(g.nodes.filter((n: any) => n && n.kind === 3).length).toBeGreaterThanOrEqual(1) // opening nodes
  })

  it('seen corridor through a too-narrow door is not confirmed (side rays blocked)', () => {
    // same geometry, door only 2 m wide (|x| < 1): the vehicle-wide corridor check must reject it
    const walls: Seg[] = [
      { a: [-40, -6], b: [40, -6] },
      { a: [-40, 6], b: [-1, 6] }, { a: [1, 6], b: [40, 6] },
      { a: [-40, -6], b: [-40, 6] }, { a: [40, -6], b: [40, 6] },
    ]
    const smap: P[] = walls.flatMap((w) => wall(w.a, w.b))
    const d = driver({ memory: true, memSurveyEvery: 0.1 }, smap, walls)
    d.setRaycast(rayWalls(walls))
    d.setSpread((origin, dir, maxDistance) => {
      const r = rayWalls(walls)(origin, dir, maxDistance)
      return { hit: r.hit, distance: r.distance }
    })
    for (let i = 0; i <= 200; i++) d.step(-20 + i * 0.25, 0, 0)
    const g = d.state.g
    const throughDoor = g.edges.filter((ed: any) => {
      const a = g.nodes[ed.a], b = g.nodes[ed.b]
      return ed.ev === 1 && Math.abs(b.z - a.z) > Math.abs(b.x - a.x)
    })
    expect(throughDoor).toEqual([])
  })

  it('draws the area memory cells read from av.map (free / driven / occupied colours)', () => {
    const d = driver({ memory: true })
    const avMap = {
      cellState: (x: number) => x >= 0 && x < 4 ? x + 1 : 0,
      visitCells: (cursor: number, visit: (x: number, z: number, state: number) => boolean) => {
        for (let i = cursor; i < 4; i++) {
          if (visit(i * 0.5 + 0.25, 0.25, i + 1)) return i + 1
        }
        return cursor
      },
      cells: 256, free: 1, driven: 1, occ: 2,
    }
    d.step(1, 1, 0, { map: avMap })
    const colours = new Set(d.lines.map((l) => l.color))
    expect(colours.has('#2e7d32')).toBe(true) // free
    expect(colours.has('#00e676')).toBe(true) // driven
    expect(colours.has('#ff1744')).toBe(true) // static blocker
    expect(colours.has('#ff9100')).toBe(true) // dynamic blocker
    // the watch row reports the grid counts
    expect(d.watch['av.mem'] as string).toMatch(/map256c 2f 2o/)
  })

  it('diagnostics: the watch row reports nodes, edges and KiB', () => {
    const d = driver({ memory: true })
    for (let i = 0; i <= 240; i++) d.step(i * 0.25, 0, 0)
    expect(d.watch['av.mem'] as string).toMatch(/n\d+ e\d+ \d+kb/)
  })
})
