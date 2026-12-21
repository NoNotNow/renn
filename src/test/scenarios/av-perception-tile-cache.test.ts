import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const source = fs.readFileSync(path.resolve(__dirname, '../../../public/global/transformers/av-stack/av-perception.js'), 'utf8')
type Grid = {
  tiles: Map<string, { a: Uint8Array; t: number }>
  n: number[]
  ver: number
}
const { occStore, occTileAt, occSetAt, occRead, occEvict, OCC_FREE, OCC_OCC, OCC_DYN } = new Function(
  `${source}; return { occStore, occTileAt, occSetAt, occRead, occEvict, OCC_FREE, OCC_OCC, OCC_DYN }`,
)() as {
  occStore: (state: object, cell: number, tile: number) => Grid
  occTileAt: (g: Grid, x: number, z: number, create: boolean, now: number, ttl: number) => unknown
  occSetAt: (g: Grid, x: number, z: number, v: number, now: number, ttl: number, create: boolean) => number
  occRead: (g: Grid, x: number, z: number) => number
  occEvict: (g: Grid, x: number, z: number, max: number) => void
  OCC_FREE: number
  OCC_OCC: number
  OCC_DYN: number
}

describe('perception occupancy tile decay cache', () => {
  it('reuses tile lookups for nearby cells and drops evicted tiles', () => {
    const g = occStore({}, 1, 4)
    occSetAt(g, -1, -1, OCC_OCC, 10, 2, true)
    const get = g.tiles.get.bind(g.tiles)
    let lookups = 0
    g.tiles.get = (key) => { lookups++; return get(key) }
    expect(occRead(g, -1, -1)).toBe(OCC_OCC)
    expect(occRead(g, -2, -2)).toBe(0)
    expect(lookups).toBe(0)
    expect(occRead(g, 0, 0)).toBe(0)
    expect(lookups).toBe(1)
    occSetAt(g, 0, 0, OCC_FREE, 10, 2, true)
    expect(occRead(g, 0, 0)).toBe(OCC_FREE)
    occEvict(g, 100, 100, 0)
    expect(occRead(g, 0, 0)).toBe(0)
    occSetAt(g, 0, 0, OCC_OCC, 11, 2, true)
    expect(occRead(g, 0, 0)).toBe(OCC_OCC)
  })

  it('scans a stale tile once for a given timestamp and TTL', () => {
    const g = occStore({}, 1, 4)
    occSetAt(g, 0, 0, OCC_DYN, 10, 2, true)
    occSetAt(g, 1, 0, OCC_OCC, 10, 2, true)
    const tile = g.tiles.get('0,0')!
    let reads = 0
    tile.a = new Proxy(tile.a, {
      get(target, prop) {
        if (typeof prop === 'string' && /^\d+$/.test(prop)) reads++
        return Reflect.get(target, prop, target)
      },
    })
    occTileAt(g, 0, 0, false, 12, 2)
    expect(reads).toBe(0) // strictly greater than TTL
    const version = g.ver
    occTileAt(g, 0, 0, false, 13, 2)
    expect(reads).toBe(16)
    expect(g.ver).toBe(version + 1)
    expect(occRead(g, 0, 0)).toBe(OCC_FREE)
    expect(occRead(g, 1, 0)).toBe(OCC_OCC)
    reads = 0
    occTileAt(g, 0, 0, false, 14, 2)
    expect(reads).toBe(0)
    occTileAt(g, 0, 0, false, 14, 1)
    expect(reads).toBe(16) // changed TTL is a different cache key
    expect(g.n[OCC_DYN]).toBe(0)
  })

  it('expires new dynamic writes and preserves counters after stale scans', () => {
    const g = occStore({}, 1, 4)
    occSetAt(g, 0, 0, OCC_DYN, 10, 2, true)
    occTileAt(g, 0, 0, false, 13, 2)
    occSetAt(g, 1, 0, OCC_DYN, 13, 2, true)
    occTileAt(g, 0, 0, false, 15, 2)
    expect(occRead(g, 1, 0)).toBe(OCC_DYN)
    occTileAt(g, 0, 0, false, 16, 2)
    expect(occRead(g, 1, 0)).toBe(OCC_FREE)
    expect(g.n[OCC_DYN]).toBe(0)
    expect(g.n[OCC_FREE]).toBe(2)
    expect(g.n.reduce((a, b) => a + b, 0)).toBe(16)
  })

  it('does not reuse a cache across eviction and recreation', () => {
    const g = occStore({}, 1, 4)
    occSetAt(g, 0, 0, OCC_DYN, 10, 2, true)
    occTileAt(g, 0, 0, false, 13, 2)
    occEvict(g, 100, 100, 0)
    occSetAt(g, 0, 0, OCC_DYN, 10, 2, true)
    occTileAt(g, 0, 0, false, 13, 2)
    expect(occRead(g, 0, 0)).toBe(OCC_FREE)
    expect(g.n[OCC_DYN]).toBe(0)
  })
})
