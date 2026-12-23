/* eslint-disable @typescript-eslint/no-explicit-any -- the stage is plain JS evaluated from source */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { applyAvStack } from '@/test/fixtures/avStackWorld'
import { buildSelfDrivingParkourWorld } from '@/test/fixtures/selfDrivingCarWorld'
import { setAgentObservationWatchActive } from '@/runtime/transformerWatchBridge'
import { watchValues } from '@/test/avLab/lab'
import { WorldSimulator } from '@/test/helpers/worldSimulator'
import { readAvStackStageCode } from '@/globalPipeline/avStackStagePaths'
import type { RennWorld } from '@/types/world'

/**
 * Route memory acceptance: a driven labyrinth (two corridors joined by a door) is recalled after a goal switch —
 * the stage supplies the next waypoint along the stored route and never touches the mission target itself.
 * Learning mechanics (nodes, doors, thin walls, caps) live in `av-route-memory.test.ts`.
 *
 * Map: corridor A along x (z in (-6, 6), x in (-60, 40)), corridor B along z (x in (-4, 4), z in (6, 60)),
 * joined by a door at x in (-4, 4) in the wall z = 6.
 */
// the generated stage code (shared grid-search kernel inlined, exactly what the shipped library executes)
const src = readAvStackStageCode('routeMemory')
const percSrc = fs.readFileSync(path.resolve(__dirname, '../../../public/global/transformers/av-stack/av-perception.js'), 'utf8')
/** Perception's grid helpers: build the area memory the stage would see, from the same walls. */
const perc = new Function(
  `${percSrc}; return { occStore, occSetAt, occMarkFree, occMarkDrive, occPublish, OCC_OCC }`,
)() as any
const transform = new Function(`${src}; return transform`)() as (input: any, dt: number, params: any, state: any, api: any) => any

type P = [number, number]
type Seg = { a: P; b: P }

function wall(a: P, b: P): P[] {
  const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1])))
  return Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n] as P)
}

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

const LABYRINTH: Seg[] = [
  { a: [-60, -6], b: [40, -6] }, // corridor A, south side
  { a: [-60, 6], b: [-4, 6] }, // corridor A, north side west of the door
  { a: [4, 6], b: [40, 6] }, // corridor A, north side east of the door
  { a: [-60, -6], b: [-60, 6] }, // corridor A, west end
  { a: [40, -6], b: [40, 6] }, // corridor A, east end
  { a: [-4, 6], b: [-4, 60] }, // corridor B, west side
  { a: [4, 6], b: [4, 60] }, // corridor B, east side
  { a: [-4, 60], b: [4, 60] }, // corridor B, far end
]

/** 60 Hz driver: pose stream in, blackboard out. `params.memory` on = learning. */
function labyrinthDriver(params: Record<string, unknown>) {
  const state: any = {}
  const watch: Record<string, unknown> = {}
  let yaw = 0
  let t = 0
  let goal: P | null = null
  const api: any = {
    watch: (label: string, v: unknown) => { watch[label] = v },
    visualizeLine: () => {},
    raycast: rayWalls(LABYRINTH),
    raycastSpread: (origin: number[], dir: number[], maxD: number) => {
      const r = rayWalls(LABYRINTH)(origin, dir, maxD)
      return { hit: r.hit, distance: r.distance }
    },
  }
  return {
    state,
    watch,
    setGoal(g: P | null) { goal = g },
    step(x: number, z: number, yawArg?: number, avExtra: Record<string, unknown> = {}, dt = 1 / 60) {
      if (yawArg !== undefined) yaw = yawArg
      t += dt
      const fwd = [Math.cos(yaw), 0, Math.sin(yaw)]
      const avObj: any = {
        ego: { t, dt, pos: [x, 0, z], fwd, speedF: 8, yawRate: 0, kappa: 0 },
        smap: { list: LABYRINTH.flatMap((w) => wall(w.a, w.b)), ver: 0 },
        vehicle: { width: 4, length: 8 },
        ...avExtra,
      }
      const input: any = {
        position: [x, 0, z],
        rotation: [0, yaw, 0],
        velocity: [fwd[0] * 8, 0, fwd[2] * 8],
        entityId: 'car1',
        ...(goal ? { target: { pose: { position: [goal[0], 0, goal[1]] } } } : {}),
        av: avObj,
      }
      const out = transform(input, dt, { memory: false, ...params }, state, api)
      return { input, out, av: avObj }
    },
  }
}

/** Drive corridor A west→east, turn north at the door, drive corridor B up: the door becomes a driven edge. */
function learnLabyrinth(d: ReturnType<typeof labyrinthDriver>) {
  for (let i = 0; i <= 160; i++) d.step(-40 + i * 0.25, 0, 0) // A: x -40 -> 0
  for (let i = 0; i <= 140; i++) d.step(0, i * 0.25, Math.PI / 2) // B: z 0 -> 35 through the door
  d.setGoal([0, 30]) // the new mission target, deep in corridor B
  // the car is set back into corridor A at a defined start, within reach of the first learned node (x -16)
  return d.step(-18, 0, 0)
}

describe('route memory acceptance: a goal switch reuses the stored labyrinth', () => {
  it('supplies the next waypoint along the learned route (through the door) and keeps the target untouched', () => {
    const d = labyrinthDriver({ memory: true, memSurveyEvery: 0.1 })
    const r = learnLabyrinth(d)
    expect(r.av.mem.on).toBe(1)
    expect(r.av.mem.nodes).toBeGreaterThanOrEqual(2)
    // the waypoint sits on the known corridor A, ahead of the car and before the door corner
    expect(r.av.carrot).toBeDefined()
    expect(r.av.carrot[1]).toBeCloseTo(0, 0) // on corridor A, at most at the door corner
    expect(r.av.carrot[0]).toBeGreaterThan(-19)
    expect(r.av.carrot[0]).toBeLessThan(6)
    // the waypoint is a graph point, not the mission target
    expect(Math.hypot(r.av.carrot[0], r.av.carrot[1] - 30)).toBeGreaterThan(10)
    // the stored route itself leads through the door into corridor B
    const route = r.av.memRoute as P[]
    expect(route.some((p) => Math.abs(p[0]) < 4 && p[1] > 8)).toBe(true)
    // the waypoint never reports the mission as reached: the stage does not touch the target or the reached flag
    expect(r.input.target.pose.position).toEqual([0, 0, 30])
    expect(r.av.route).toBeUndefined()
  })

  it('off = no waypoint, no graph, nothing on the blackboard (fallback: known corridors only)', () => {
    const d = labyrinthDriver({ memory: false })
    const r = learnLabyrinth(d)
    expect(r.av.carrot).toBeUndefined()
    expect(r.av.mem).toBeUndefined()
    expect(r.av.memRoute).toBeUndefined()
    expect(d.state.g).toBeUndefined()
  })

  it('yields to the route planner when its plan stays on known corridors', () => {
    const d = labyrinthDriver({ memory: true, memSurveyEvery: 0.1 })
    learnLabyrinth(d)
    const plannerCarrot: P = [-8, 0]
    // a plan along corridor A, all of it inside the learned corridors (the planner is not off the map)
    const routePath: P[] = Array.from({ length: 21 }, (_, i) => [-30 + i * 1.5, 0] as P)
    const r = d.step(-18, 0, 0, { carrot: [...plannerCarrot], route: { reached: true }, routePath })
    expect(r.av.carrot).toEqual(plannerCarrot) // unchanged: the memory did not take over
    expect(r.av.mem?.on ?? 0).toBe(0)
  })

  it('stays silent without a learned graph (empty map fallback)', () => {
    const d = labyrinthDriver({ memory: true })
    d.setGoal([0, 30])
    const r = d.step(-18, 0, 0)
    expect(r.av.carrot).toBeUndefined()
    expect(r.av.mem?.on ?? 0).toBe(0)
  })
})

/** Fresh sim per run (defined start), real physics, the fixture stack with the memory switched on. */
async function drive(world: RennWorld, frames: number) {
  setAgentObservationWatchActive(true)
  const sim = await WorldSimulator.create(world, 15)
  try {
    const startPos = sim.getPosition('car')
    for (let frame = 0; frame < frames; frame++) sim.runFrames(1)
    return { startPos, endPos: sim.getPosition('car'), watch: watchValues('car') }
  } finally {
    sim.dispose()
    setAgentObservationWatchActive(false)
  }
}

describe('route memory in the real stack (headless sim)', () => {
  it('learns in place: the watch row reports the graph while the car drives the course', async () => {
    const world = applyAvStack(buildSelfDrivingParkourWorld(), { params: { memory: true } })
    const r = await drive(world, 300)
    const row = r.watch['av.mem']
    expect(typeof row).toBe('string')
    expect(row as string).toMatch(/n\d+ e\d+ \d+kb/)
    // the area memory from av-perception is reported too (cells, free, occupied)
    expect(row as string).toMatch(/map\d+c \d+f \d+o/)
    // the stack still drives with the memory on (defined start -> moved, no NaN)
    expect(Number.isFinite(r.endPos[0]) && Number.isFinite(r.endPos[2])).toBe(true)
    expect(Math.hypot(r.endPos[0] - r.startPos[0], r.endPos[2] - r.startPos[2])).toBeGreaterThan(5)
  }, 120_000)

  it('routes from area evidence alone: no driven lanes, only free / occupied cells', () => {
    // Build the grid the way av-perception does: the hull as driven, rays as free up to the hit, the hit as occupied.
    const g = perc.occStore({}, 0.5, 16)
    const cast = (x: number, z: number) => {
      for (let k = 0; k < 48; k++) {
        const a = (k * Math.PI) / 24
        const d: P = [Math.cos(a), Math.sin(a)]
        const r = rayWalls(LABYRINTH)([x, 0, z], [d[0], 0, d[1]], 60)
        const far = r.hit ? r.distance - 1 : 60
        perc.occMarkFree(g, x, z, x + d[0] * far, z + d[1] * far, 1, 2)
        if (r.hit) perc.occSetAt(g, x + d[0] * r.distance, z + d[1] * r.distance, perc.OCC_OCC, 1, 2, true)
      }
    }
    // drive corridor A and corridor B (learning run, but only the grid is kept — the lane graph stays empty)
    for (let i = 0; i <= 160; i++) cast(-40 + i * 0.25, 0)
    for (let i = 0; i <= 140; i++) cast(0, i * 0.25)
    for (let i = 0; i <= 160; i++) perc.occMarkDrive(g, -40 + i * 0.25, 0, 0, 2.15, 1.15, 1, 2)
    for (let i = 0; i <= 140; i++) perc.occMarkDrive(g, 0, i * 0.25, Math.PI / 2, 2.15, 1.15, 1, 2)
    const map = perc.occPublish(g)
    expect(map.occ).toBeGreaterThan(0)
    expect(map.driven).toBeGreaterThan(0)

    const d = labyrinthDriver({ memory: true, memSurveyEvery: 0.1 })
    d.setGoal([0, 30])
    const r = d.step(-18, 0, 0, { map })
    // the grid router takes over: no graph, no learned node, still a waypoint toward the door
    expect(d.state.g.nodes.length).toBe(0) // nothing was learned on the lane graph
    expect(r.av.mem.on).toBe(1)
    expect(r.av.mem.map).toBeGreaterThan(0)
    expect(r.av.mem.regions).toBeGreaterThan(0)
    expect(r.av.carrot).toBeDefined()
    // still inside corridor A (|z| < 6) and ahead of the car. Unlike the lane router the grid router may use the
    // whole free width, so the waypoint need not sit exactly on the driven centre line.
    expect(Math.abs(r.av.carrot[1])).toBeLessThan(6)
    expect(r.av.carrot[0]).toBeGreaterThan(-19)
    expect(r.av.carrot[0]).toBeLessThan(6)
    // and the stored route leads through the door into corridor B
    const route = r.av.memRoute as P[]
    expect(route.some((q) => Math.abs(q[0]) < 4 && q[1] > 8)).toBe(true)
    // the mission target is untouched
    expect(r.input.target.pose.position).toEqual([0, 0, 30])
  })

  it('without the area memory and without lanes there is nothing to route on (fallback)', () => {
    const d = labyrinthDriver({ memory: true, memGrid: false })
    d.setGoal([0, 30])
    const r = d.step(-18, 0, 0)
    expect(r.av.carrot).toBeUndefined()
    expect(r.av.mem?.on ?? 0).toBe(0)
  })
})
