import { describe, it, expect } from 'vitest'
import { createSpatialIndex, type SpatialIndex } from './spatialIndex'

/** Deterministic PRNG so failures are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Item {
  id: number
  x: number
  z: number
  r: number
}

/** First `count` ids of a query result, sorted (set comparison). */
function idsOf(out: Int32Array | number[], count: number): number[] {
  const ids: number[] = []
  for (let i = 0; i < count; i++) ids.push(out[i])
  ids.sort((a, b) => a - b)
  return ids
}

function bruteSphere(items: readonly Item[], x: number, z: number, radius: number): number[] {
  const hits: number[] = []
  for (const item of items) {
    const dx = item.x - x
    const dz = item.z - z
    const reach = radius + item.r
    if (dx * dx + dz * dz <= reach * reach) hits.push(item.id)
  }
  hits.sort((a, b) => a - b)
  return hits
}

function bruteAabb(
  items: readonly Item[],
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
): number[] {
  const hits: number[] = []
  for (const item of items) {
    const nx = item.x < minX ? minX : item.x > maxX ? maxX : item.x
    const nz = item.z < minZ ? minZ : item.z > maxZ ? maxZ : item.z
    const dx = item.x - nx
    const dz = item.z - nz
    if (dx * dx + dz * dz <= item.r * item.r) hits.push(item.id)
  }
  hits.sort((a, b) => a - b)
  return hits
}

function fillIndex(index: SpatialIndex, items: readonly Item[]): number[] {
  const handles: number[] = []
  for (const item of items) handles.push(index.insert(item.id, item.x, item.z, item.r))
  return handles
}

describe('spatialIndex: correctness against brute force', () => {
  const WORLD = 1200
  const COUNT = 5000
  const QUERIES = 200
  const CELL = 32

  const random = mulberry32(0x5eed)
  const items: Item[] = []
  for (let i = 0; i < COUNT; i++) {
    items.push({
      id: i,
      x: (random() - 0.5) * WORLD,
      z: (random() - 0.5) * WORLD,
      r: random() * 6,
    })
  }
  const index = createSpatialIndex({ cellSize: CELL, initialCapacity: COUNT })
  fillIndex(index, items)
  const out = new Int32Array(COUNT)

  it('returns the exact id set of a brute-force linear filter for 200 sphere queries', () => {
    for (let q = 0; q < QUERIES; q++) {
      const qx = (random() - 0.5) * WORLD * 1.2
      const qz = (random() - 0.5) * WORLD * 1.2
      const qr = random() * 300
      const count = index.querySphere(qx, qz, qr, out)
      expect(idsOf(out, count)).toEqual(bruteSphere(items, qx, qz, qr))
    }
  })

  it('returns the exact id set for rectangle queries', () => {
    for (let q = 0; q < 50; q++) {
      const ax = (random() - 0.5) * WORLD * 1.2
      const az = (random() - 0.5) * WORLD * 1.2
      const bx = ax + (random() - 0.5) * 400
      const bz = az + (random() - 0.5) * 400
      const minX = Math.min(ax, bx)
      const maxX = Math.max(ax, bx)
      const minZ = Math.min(az, bz)
      const maxZ = Math.max(az, bz)
      const count = index.queryAabb(minX, minZ, maxX, maxZ, out)
      expect(idsOf(out, count)).toEqual(bruteAabb(items, minX, minZ, maxX, maxZ))
    }
  })

  it('visits every item overlapping a grid cell exactly once', () => {
    for (const [cellX, cellZ] of [
      [3, -2],
      [-9, 7],
      [0, 0],
    ]) {
      const loX = cellX * CELL
      const loZ = cellZ * CELL
      const expected = bruteAabb(items, loX, loZ, loX + CELL, loZ + CELL)
      const seen: number[] = []
      const visited = index.forEachCell(cellX, cellZ, (id) => seen.push(id))
      seen.sort((a, b) => a - b)
      expect(seen).toEqual(expected)
      expect(visited).toBe(expected.length)
    }
  })

  it('answers world-sized queries through the node walk instead of cell loops', () => {
    // More cells than nodes: the query must iterate the index, not the queried area.
    expect(index.queryAabb(-1e6, -1e6, 1e6, 1e6, out)).toBe(COUNT)
    expect(index.querySphere(0, 0, 1e6, out)).toBe(COUNT)
    expect(index.stats().truncatedQueries).toBe(0)
  })

  it('reports diagnostics that agree with the filled index', () => {
    const stats = index.stats()
    expect(stats.items).toBe(COUNT)
    expect(stats.cells).toBeGreaterThan(0)
    expect(stats.rootCells).toBeGreaterThan(0)
    expect(stats.occupiedCells).toBeLessThanOrEqual(stats.cells)
    expect(stats.maxCellOccupancy).toBeGreaterThan(0)
    expect(stats.maxCellOccupancy).toBeLessThanOrEqual(64)
    expect(stats.oversizedItems).toBe(0)
  })
})

describe('spatialIndex: incremental updates', () => {
  const CELL = 32

  it('finds an item in the query that covers its new cell and not in the old one', () => {
    const index = createSpatialIndex({ cellSize: CELL })
    const handle = index.insert(7, 10, 10, 1)
    const out = new Int32Array(8)

    expect(idsOf(out, index.querySphere(10, 10, 2, out))).toEqual([7])

    expect(index.update(handle, 900, 900, 1)).toBe(true)
    expect(index.querySphere(10, 10, 2, out)).toBe(0)
    expect(idsOf(out, index.querySphere(900, 900, 2, out))).toEqual([7])
    expect(index.stats().rebuckets).toBe(1)
  })

  it('keeps a same-cell move in place without duplicating the item', () => {
    const index = createSpatialIndex({ cellSize: CELL })
    const handle = index.insert(3, 20, 20, 2)
    const out = new Int32Array(8)

    for (let step = 0; step < 100; step++) {
      expect(index.update(handle, 20 + step * 0.05, 20, 2)).toBe(true)
    }
    // 5 m of walking stays inside the 32 m cell.
    const stats = index.stats()
    expect(stats.skippedUpdates).toBe(100)
    expect(stats.rebuckets).toBe(0)
    expect(index.querySphere(20, 20, 8, out)).toBe(1)
    expect(stats.items).toBe(1)
  })

  it('re-buckets across cell boundaries with no duplicates and exact results', () => {
    const index = createSpatialIndex({ cellSize: CELL })
    const handle = index.insert(11, 0, 0, 1)
    const out = new Int32Array(8)

    for (let x = 0; x <= 300; x += 7) {
      expect(index.update(handle, x, x * 0.5, 1)).toBe(true)
      const count = index.querySphere(x, x * 0.5, 2, out)
      expect(count).toBe(1)
      expect(out[0]).toBe(11)
    }
    expect(index.stats().rebuckets).toBeGreaterThan(5)
  })

  it('tracks a radius change that widens the footprint into more cells', () => {
    const index = createSpatialIndex({ cellSize: CELL, initialCapacity: 8 })
    // (16, 16) sits in the middle of cell (0, 0), so a 1 m footprint occupies that cell only.
    const handle = index.insert(4, 16, 16, 1)
    const out = new Int32Array(8)
    expect(index.stats().rootCells).toBe(1)

    expect(index.update(handle, 16, 16, 20)).toBe(true)
    // A 20 m footprint now reaches into the neighbouring cells, and a query 16 m away sees
    // the item through the widened footprint (a 1 m item at the same centre would not).
    expect(idsOf(out, index.querySphere(0, 16, 1, out))).toEqual([4])
    expect(index.stats().rebuckets).toBe(1)
  })

  it('removes the item from every query and invalidates its handle', () => {
    const index = createSpatialIndex({ cellSize: CELL })
    const handle = index.insert(5, 100, 100, 3)
    const out = new Int32Array(8)

    expect(index.querySphere(100, 100, 4, out)).toBe(1)
    expect(index.remove(handle)).toBe(true)
    expect(index.querySphere(100, 100, 4, out)).toBe(0)
    expect(index.stats().items).toBe(0)
    expect(index.remove(handle)).toBe(false)
    expect(index.update(handle, 100, 100, 3)).toBe(false)
  })

  it('treats a duplicate id as an upsert: one item, same handle, counted', () => {
    const index = createSpatialIndex({ cellSize: CELL })
    const first = index.insert(9, 10, 10, 1)
    const second = index.insert(9, 200, 200, 1)
    const out = new Int32Array(8)

    expect(second).toBe(first)
    expect(index.stats().items).toBe(1)
    expect(index.stats().duplicateInserts).toBe(1)
    expect(index.querySphere(10, 10, 2, out)).toBe(0)
    expect(idsOf(out, index.querySphere(200, 200, 2, out))).toEqual([9])
  })

  it('rejects non-finite poses and out-of-range ids instead of corrupting the index', () => {
    const index = createSpatialIndex({ cellSize: CELL })
    expect(index.insert(1, Number.NaN, 0, 1)).toBe(-1)
    expect(index.insert(-1, 0, 0, 1)).toBe(-1)
    expect(index.insert(1.5, 0, 0, 1)).toBe(-1)
    const handle = index.insert(2, 0, 0, 1)
    expect(index.update(handle, Number.POSITIVE_INFINITY, 0, 1)).toBe(false)
    expect(index.stats().items).toBe(1)
  })

  it('keeps items queryable after resize(cellSize) rebuilds the grid, with stable handles', () => {
    const index = createSpatialIndex({ cellSize: CELL })
    const items: Item[] = []
    const random = mulberry32(99)
    for (let i = 0; i < 500; i++) {
      items.push({ id: i, x: (random() - 0.5) * 600, z: (random() - 0.5) * 600, r: random() * 4 })
    }
    const handles = fillIndex(index, items)

    index.resize(8)
    expect(index.cellSize).toBe(8)
    const out = new Int32Array(500)
    for (let q = 0; q < 20; q++) {
      const qx = (random() - 0.5) * 600
      const qz = (random() - 0.5) * 600
      const qr = random() * 120
      const count = index.querySphere(qx, qz, qr, out)
      expect(idsOf(out, count)).toEqual(bruteSphere(items, qx, qz, qr))
    }

    // Handles survive the rebuild: update still works through the original handle.
    expect(index.update(handles[0], 0, 0, 4)).toBe(true)
    expect(index.stats().items).toBe(500)
  })

  it('clear() drops everything and keeps the structure reusable', () => {
    const index = createSpatialIndex({ cellSize: CELL })
    fillIndex(index, [
      { id: 1, x: 0, z: 0, r: 1 },
      { id: 2, x: 500, z: 500, r: 1 },
    ])
    const growths = index.stats().capacityGrowths
    index.clear()
    expect(index.stats().items).toBe(0)
    expect(index.stats().cells).toBe(0)

    index.insert(1, 0, 0, 1)
    expect(index.querySphere(0, 0, 1, new Int32Array(4))).toBe(1)
    expect(index.stats().capacityGrowths).toBe(growths)
  })
})

describe('spatialIndex: update edge cases found by fuzzing', () => {
  it('re-buckets a move that crosses a subdivision boundary inside the same grid cell', () => {
    // Two items in one 32 m cell force it to subdivide into 16 m sub-cells.
    const index = createSpatialIndex({ cellSize: 32, maxCellOccupancy: 1, maxDepth: 1 })
    const handle = index.insert(1, 4, 4, 1)
    index.insert(2, 6, 6, 1)
    expect(index.stats().refinedCells).toBeGreaterThan(0)

    // Growing item 1 to a 20 m footprint keeps it inside grid cell (0, 0) but straddles the
    // sub-cell lines, so it has to move back up to the cell bucket.
    expect(index.update(handle, 14, 14, 10)).toBe(true)
    expect(index.stats().rebuckets).toBe(1)

    const out = new Int32Array(8)
    // The query sits in the neighbouring sub-cell: a stale sub-cell bucket would miss it.
    expect(idsOf(out, index.querySphere(20, 20, 1, out))).toContain(1)
  })

  it('re-buckets after resize() when the item then moves across a grid boundary', () => {
    const index = createSpatialIndex({ cellSize: 32 })
    const handle = index.insert(1, 100, 100, 2)
    const out = new Int32Array(8)

    index.resize(64)
    expect(index.cellSize).toBe(64)
    expect(idsOf(out, index.querySphere(100, 100, 1, out))).toEqual([1])

    expect(index.update(handle, 300, 300, 2)).toBe(true)
    expect(index.stats().rebuckets).toBe(1)
    expect(index.querySphere(100, 100, 1, out)).toBe(0)
    expect(idsOf(out, index.querySphere(300, 300, 1, out))).toEqual([1])
  })

  it('stays exact under a randomized insert/update/remove/resize stream', () => {
    const configs = [
      { cellSize: 32, maxCellOccupancy: 8, maxDepth: 2, maxCellsPerItem: 64 },
      { cellSize: 12, maxCellOccupancy: 2, maxDepth: 3, maxCellsPerItem: 40 },
    ]
    const out = new Int32Array(2048)

    for (const [configIndex, config] of configs.entries()) {
      const random = mulberry32(1000 + configIndex)
      const index = createSpatialIndex({ ...config, initialCapacity: 4 })
      const model = new Map<number, Item>()
      const handles = new Map<number, number>()
      let nextId = 1

      for (let step = 0; step < 600; step++) {
        const roll = random()
        if (roll < 0.45 || model.size === 0) {
          const id = nextId++
          const x = (random() - 0.5) * 400
          const z = (random() - 0.5) * 400
          const r = random() < 0.08 ? random() * 60 : random() * 4
          handles.set(id, index.insert(id, x, z, r))
          model.set(id, { id, x, z, r })
        } else if (roll < 0.8) {
          const ids = [...model.keys()]
          const id = ids[Math.floor(random() * ids.length)]
          const current = model.get(id)!
          const jump = random() < 0.2
          const next: Item = {
            id,
            x: jump ? (random() - 0.5) * 400 : current.x + (random() - 0.5) * 3,
            z: jump ? (random() - 0.5) * 400 : current.z + (random() - 0.5) * 3,
            r: random() < 0.12 ? random() * 15 : current.r,
          }
          expect(index.update(handles.get(id)!, next.x, next.z, next.r)).toBe(true)
          model.set(id, next)
        } else if (roll < 0.9) {
          const ids = [...model.keys()]
          const id = ids[Math.floor(random() * ids.length)]
          expect(index.remove(handles.get(id)!)).toBe(true)
          model.delete(id)
          handles.delete(id)
        } else if (roll < 0.95) {
          index.resize([8, 16, 32][Math.floor(random() * 3)])
        }

        expect(index.stats().items).toBe(model.size)
        if (step % 20 !== 0) continue
        const items = [...model.values()]
        const qx = (random() - 0.5) * 450
        const qz = (random() - 0.5) * 450
        const qr = random() * 50
        expect(idsOf(out, index.querySphere(qx, qz, qr, out))).toEqual(bruteSphere(items, qx, qz, qr))
      }
    }
  })
})

describe('spatialIndex: allocation behaviour', () => {
  it('serves 10 000 queries into one buffer without growing anything', () => {
    const COUNT = 2000
    const random = mulberry32(1234)
    const items: Item[] = []
    for (let i = 0; i < COUNT; i++) {
      items.push({ id: i, x: random() * 800, z: random() * 800, r: random() * 3 })
    }
    const index = createSpatialIndex({ cellSize: 32, initialCapacity: COUNT })
    fillIndex(index, items)

    const out = new Int32Array(COUNT)
    const outIdentity = out

    // Warm-up: early queries may still grow reused scratch, later ones must not.
    for (let q = 0; q < 200; q++) index.querySphere(random() * 800, random() * 800, 60, out)
    const warmGrowths = index.stats().capacityGrowths
    const warmTruncations = index.stats().truncatedQueries
    const warmHits = index.querySphere(400, 400, 100, out)

    for (let q = 0; q < 10_000; q++) {
      index.querySphere(random() * 800, random() * 800, 100, out)
    }

    const after = index.stats()
    expect(after.capacityGrowths).toBe(warmGrowths)
    expect(after.truncatedQueries).toBe(warmTruncations)
    expect(out).toBe(outIdentity)
    expect(out.length).toBe(COUNT)
    // The same query still answers identically after 10 000 more.
    expect(index.querySphere(400, 400, 100, out)).toBe(warmHits)
  })

  it('counts truncation instead of overflowing the caller buffer', () => {
    const index = createSpatialIndex({ cellSize: 32 })
    for (let i = 0; i < 50; i++) index.insert(i, 10, 10, 1)
    const small = new Int32Array(4)
    expect(index.querySphere(10, 10, 5, small)).toBe(4)
    expect(index.stats().truncatedQueries).toBe(1)
  })
})

describe('spatialIndex: dense-cell overflow', () => {
  const CELL = 32

  it('subdivides one cell holding 2000 items instead of degrading to a linear scan', () => {
    const COUNT = 2000
    const random = mulberry32(2024)

    const items: Item[] = []
    for (let i = 0; i < COUNT; i++) {
      // All inside the single grid cell [0, CELL) x [0, CELL): the "every building on one
      // plot" case. Kept off the cell edges so nothing straddles into a neighbour.
      items.push({ id: i, x: 1 + random() * (CELL - 2), z: 1 + random() * (CELL - 2), r: 0.25 })
    }

    const index = createSpatialIndex({ cellSize: CELL, initialCapacity: COUNT })
    fillIndex(index, items)

    const stats = index.stats()
    // Documented strategy: occupancy-triggered subdivision keeps each node's own bucket at
    // or below maxCellOccupancy (default 64) while the depth budget lasts.
    expect(stats.rootCells).toBe(1)
    expect(stats.refinedCells).toBeGreaterThan(0)
    expect(stats.maxLevel).toBeGreaterThan(0)
    expect(stats.maxCellOccupancy).toBeLessThanOrEqual(64)
    expect(stats.oversizedItems).toBe(0)

    // Exactness survives the subdivision, for a small query inside the cell and for the
    // whole cell.
    const out = new Int32Array(COUNT)
    for (let q = 0; q < 40; q++) {
      const qx = random() * CELL
      const qz = random() * CELL
      const qr = 1 + random() * 4
      const count = index.querySphere(qx, qz, qr, out)
      expect(idsOf(out, count)).toEqual(bruteSphere(items, qx, qz, qr))
      // The point of subdividing: a 1-5 m query must not return the whole cluster.
      expect(count).toBeLessThan(COUNT / 4)
    }
    expect(index.querySphere(CELL / 2, CELL / 2, CELL, out)).toBe(COUNT)

    // Region traversal through the subdivided cell reports every item once.
    const seen = new Set<number>()
    expect(index.forEachCell(0, 0, (id) => seen.add(id))).toBe(COUNT)
    expect(seen.size).toBe(COUNT)
  })

  it('collapses back to one bucket when a dense cell empties out', () => {
    const index = createSpatialIndex({ cellSize: CELL })
    const handles: number[] = []
    for (let i = 0; i < 400; i++) {
      handles.push(index.insert(i, 1 + (i % 20), 1 + Math.floor(i / 20), 0.2))
    }
    expect(index.stats().refinedCells).toBeGreaterThan(0)

    for (const handle of handles) index.remove(handle)
    const empty = index.stats()
    expect(empty.items).toBe(0)
    expect(empty.merges).toBeGreaterThan(0)
    expect(empty.cells).toBe(1)
    expect(empty.maxLevel).toBe(0)
  })

  it('keeps oversized footprints on a bounded list and still answers exactly', () => {
    const index = createSpatialIndex({ cellSize: CELL, maxCellsPerItem: 64 })
    const groundPlane = index.insert(1, 0, 0, 400) // 800 m wide: far more than 64 cells
    index.insert(2, 300, 300, 1)
    expect(index.stats().oversizedItems).toBe(1)

    const out = new Int32Array(8)
    expect(idsOf(out, index.querySphere(280, 280, 2, out))).toEqual([1])
    expect(idsOf(out, index.querySphere(300, 300, 2, out))).toEqual([2])
    // Radius queries, rectangle queries and cell walks all include the oversized item.
    expect(idsOf(out, index.queryAabb(-10, -10, 10, 10, out))).toEqual([1])
    let sawPlane = false
    index.forEachCell(0, 0, (id) => {
      if (id === 1) sawPlane = true
    })
    expect(sawPlane).toBe(true)

    expect(index.remove(groundPlane)).toBe(true)
    expect(index.stats().oversizedItems).toBe(0)
    expect(index.querySphere(280, 280, 2, out)).toBe(0)
  })
})

describe('spatialIndex: scaling measurement', () => {
  /** One timed block: nanoseconds per call of `run`. */
  function blockNs(run: () => number, iterations: number): number {
    const start = performance.now()
    let sink = 0
    for (let i = 0; i < iterations; i++) sink += run()
    const elapsedNs = (performance.now() - start) * 1e6
    if (sink < 0) throw new Error('unreachable sink guard')
    return elapsedNs / iterations
  }

  function median(samples: number[]): number {
    const sorted = [...samples].sort((a, b) => a - b)
    return sorted[sorted.length >> 1]
  }

  /**
   * Registry-shaped render item: the objects the per-frame cull loop actually walks
   * (`mesh.position`, `worldSize`, the culled/visible pair). Flat typed arrays are not
   * representative - the real loop reads through objects and keeps the script-sleep set.
   */
  class CullItem {
    distanceCulled = false
    readonly mesh: { position: { x: number; y: number; z: number }; visible: boolean }
    constructor(
      readonly id: number,
      x: number,
      y: number,
      z: number,
      readonly worldSize: number,
    ) {
      this.mesh = { position: { x, y, z }, visible: true }
    }
  }

  it('query + candidate predicate is >= 5x faster than scanning all 10 000 items', () => {
    const COUNT = 10_000
    const WORLD = 1200
    const MIN_RATIO = 0.02
    const random = mulberry32(4242)

    const items: CullItem[] = []
    const xs = new Float64Array(COUNT)
    const zs = new Float64Array(COUNT)
    const rs = new Float64Array(COUNT)
    for (let i = 0; i < COUNT; i++) {
      const x = random() * WORLD
      const z = random() * WORLD
      const r = 1 + random() * 2
      xs[i] = x
      zs[i] = z
      rs[i] = r
      // worldSize stays far below the cull radius, so "visible" cannot depend on the
      // `worldSize > distance` exemption and both paths must agree exactly.
      items.push(new CullItem(i, x, r, z, r * 2))
    }

    const index = createSpatialIndex({ cellSize: 32, initialCapacity: COUNT })
    for (let i = 0; i < COUNT; i++) index.insert(i, xs[i], zs[i], rs[i])

    const out = new Int32Array(COUNT)
    const camX = WORLD * 0.5
    const camY = 0
    const camZ = WORLD * 0.5
    // Area fraction the asserted query covers: 5% of the world, inside the 10% budget.
    const areaFraction = 0.05
    const radius = Math.sqrt((areaFraction * WORLD * WORLD) / Math.PI)
    const frozen = new Set<number>()

    /** One item of `applyDistanceCullingPass`, minus the registry-owned side channels. */
    const evaluate = (item: CullItem): boolean => {
      const p = item.mesh.position
      const dx = p.x - camX
      const dy = p.y - camY
      const dz = p.z - camZ
      const distSq = dx * dx + dy * dy + dz * dz
      const maxDistanceSq = radius * radius
      const ratioSq = MIN_RATIO * MIN_RATIO
      const sizeSq = item.worldSize * item.worldSize
      const shouldCull =
        (distSq > maxDistanceSq && !(sizeSq > distSq)) || (distSq > 0 && sizeSq < ratioSq * distSq)
      // The current pass touches the script-sleep set for every item, every frame.
      if (shouldCull) frozen.add(item.id)
      else frozen.delete(item.id)
      if (shouldCull !== item.distanceCulled) {
        item.distanceCulled = shouldCull
        item.mesh.visible = !shouldCull
      }
      return !shouldCull
    }

    const fullScan = (): number => {
      let visible = 0
      for (let i = 0; i < items.length; i++) if (evaluate(items[i])) visible++
      return visible
    }
    const queryPass = (): number => {
      const count = index.querySphere(camX, camZ, radius, out)
      let visible = 0
      for (let i = 0; i < count; i++) if (evaluate(items[out[i]])) visible++
      return visible
    }
    const rawQuery = (): number => index.querySphere(camX, camZ, radius, out)

    // Warm both paths and prove they answer identically before timing anything.
    let sink = 0
    for (let i = 0; i < 200; i++) {
      sink += fullScan()
      sink += queryPass()
      sink += rawQuery()
    }
    const scanVisible = fullScan()
    const queryVisible = queryPass()
    expect(queryVisible).toBe(scanVisible)
    expect(scanVisible).toBeGreaterThan(0)
    expect(sink).toBeGreaterThan(0)

    const candidates = rawQuery()

    // Information only: the same index over a query that covers 10% of the world.
    const wideRadius = Math.sqrt((0.1 * WORLD * WORLD) / Math.PI)
    const wideQuery = (): number => index.querySphere(camX, camZ, wideRadius, out)

    // Flat typed-array loop over the same world (no objects, no bookkeeping): the worst case
    // for the index, reported for context, not asserted.
    const flatScan = (): number => {
      let hits = 0
      for (let i = 0; i < COUNT; i++) {
        const dx = xs[i] - camX
        const dz = zs[i] - camZ
        const reach = radius + rs[i]
        if (dx * dx + dz * dz <= reach * reach) hits++
      }
      return hits
    }
    for (let i = 0; i < 100; i++) {
      flatScan()
      wideQuery()
    }

    // Interleaved rounds: every path is measured under the same conditions in each round, so
    // a slow phase (GC, thermal) shifts all of them and the ratio stays comparable.
    const scanSamples: number[] = []
    const querySamples: number[] = []
    const rawSamples: number[] = []
    const flatSamples: number[] = []
    const wideSamples: number[] = []
    for (let round = 0; round < 9; round++) {
      // Alternate the order so neither path is always the one that runs cold.
      const queryFirst = (round & 1) === 1
      const first = queryFirst ? blockNs(queryPass, 200) : blockNs(fullScan, 20)
      const second = queryFirst ? blockNs(fullScan, 20) : blockNs(queryPass, 200)
      const queryNsRound = queryFirst ? first : second
      const scanNsRound = queryFirst ? second : first
      querySamples.push(queryNsRound)
      scanSamples.push(scanNsRound)
      rawSamples.push(blockNs(rawQuery, 200))
      flatSamples.push(blockNs(flatScan, 20))
      wideSamples.push(blockNs(wideQuery, 200))
    }
    const scanNs = median(scanSamples)
    const queryNs = median(querySamples)
    const rawNs = median(rawSamples)
    const flatScanNs = median(flatSamples)
    const wideNs = median(wideSamples)

    // Ratio of best blocks: timer noise is one-sided (it can only add time), so the fastest
    // block of each path is the most stable estimator on a busy machine.
    const speedup = Math.min(...scanSamples) / Math.min(...querySamples)
    console.log(
      [
        'spatialIndex scaling: 10 000 items over 1200 m, cellSize 32, query at world centre',
        `  query radius ${radius.toFixed(1)} m = ${(areaFraction * 100).toFixed(0)}% of world area, ` +
          `${candidates} candidates`,
        `  full scan        : ${(scanNs / 1000).toFixed(2)} us  ${(scanNs / COUNT).toFixed(2)} ns/item`,
        `  query + predicate: ${(queryNs / 1000).toFixed(2)} us  ${(queryNs / COUNT).toFixed(3)} ns/world item`,
        `    querySphere    : ${(rawNs / 1000).toFixed(2)} us  (${(rawNs / COUNT).toFixed(3)} ns/world item)`,
        `  speedup          : ${speedup.toFixed(2)}x (best of ${scanSamples.length} interleaved ` +
          `blocks; ratio of medians ${(scanNs / queryNs).toFixed(2)}x)`,
        `  reference: 10% world area -> ${(wideNs / 1000).toFixed(2)} us for querySphere alone; ` +
          `a flat typed-array scan of the same world costs ${(flatScanNs / COUNT).toFixed(2)} ns/item (worst case ` +
          `for the index: it is ~${(scanNs / flatScanNs).toFixed(1)}x cheaper per item than the real pass)`,
      ].join('\n'),
    )

    // Loose bounds only: wall clock is not a correctness gate.
    expect(candidates).toBeGreaterThan(0)
    expect(candidates).toBeLessThan(COUNT * 0.2)
    expect(speedup).toBeGreaterThanOrEqual(5)
  })
})
