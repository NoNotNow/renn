/* eslint-disable @typescript-eslint/no-explicit-any -- the stage is plain JS evaluated from source */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Occupancy grid helpers of `av-perception.js` (tri-state area memory): free evidence from rays, driven evidence from
 * the hull, static/dynamic occupied cells with precedence and decay, distance eviction under the cell budget.
 * Driven end-to-end behaviour is covered by the maze/evasion/fleet suites and the route-memory acceptance tests.
 */
const src = fs.readFileSync(path.resolve(__dirname, '../../../public/global/transformers/av-stack/av-perception.js'), 'utf8')
const api = new Function(
  `${src}; return { occStore, occSetAt, occRead, occMarkFree, occMarkDrive, occEvict, occPublish, OCC_FREE, OCC_DRIVEN, OCC_OCC, OCC_DYN }`,
)() as {
  occStore: (state: any, cell: number, tile: number) => any
  occSetAt: (g: any, x: number, z: number, v: number, now: number, ttl: number, create: boolean) => number
  occRead: (g: any, x: number, z: number) => number
  occMarkFree: (g: any, x0: number, z0: number, x1: number, z1: number, now: number, ttl: number) => void
  occMarkDrive: (g: any, px: number, pz: number, yaw: number, hl: number, hw: number, now: number, ttl: number) => void
  occEvict: (g: any, px: number, pz: number, maxCells: number) => void
  occPublish: (g: any) => Record<string, unknown>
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
    expect(pub.tile).toBe(16)
    expect(pub.ver).toBe(g.ver)
    expect(pub.cells).toBe(g.cells)
    expect(typeof pub.bytes).toBe('number')
    expect(pub.tiles instanceof Map).toBe(true)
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
