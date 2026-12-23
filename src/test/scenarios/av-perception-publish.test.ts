/* eslint-disable @typescript-eslint/no-explicit-any -- the stage is plain JS evaluated from source */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * By-reference publish contract of `av-perception.js` for `av.points` / `av.scan` (architecture review candidate 3,
 * slice A): the arrays are reused (a small pool of stable buffers, no per-run reallocation of the ~1000-point
 * costmap) and carry a version counter that bumps on every rewrite. Consumers that cache across ticks detect
 * staleness via `av.pointsVer` / `av.scanVer` (or the non-enumerable `ver` on the published objects) instead of the
 * runtime copying the data every frame.
 *
 * Tick-boundary guarantee (identical to the old fresh-array semantics): the buffer that is currently published is
 * never written mid-run — the producer fills the OTHER side and swaps at the end — so an aborted run leaves the
 * last complete publish intact and a consumer can never observe a partially-written frame.
 */
const src = fs.readFileSync(path.resolve(__dirname, '../../../public/global/transformers/av-stack/av-perception.js'), 'utf8')
const transform = new Function(`${src}; return transform`)() as any

const rayHit = { hit: true, distance: 10, entityId: 'wall1' }
const api = {
  raycast: () => rayHit,
  getEntity: (id: string) => ({ id, shape: { type: 'box' }, bodyType: 'static' }),
  getWorldPosition: () => [1, 0, 1],
  watch: () => {},
  isWatchActive: () => false,
  isLineVisualizationActive: () => false,
  visualizeLine: () => {},
}

const params = {
  rayCount: 8,
  fovDeg: 90,
  sensorRange: 30,
  staticMap: true,
  drivableArea: [-50, 50, -50, 50],
  memoryTtl: 15,
  occGrid: false,
}

function run(state: any, x: number) {
  const input: any = {
    position: [x, 0.5, 0],
    velocity: [0, 0, 0],
    frameIndex: 1,
    av: {
      ego: { t: 1, dt: 0.016, pos: [x, 0.5, 0], fwd: [1, 0, 0], left: [0, 0, -1], up: [0, 1, 0], speed: 5, speedF: 5, accel: 0, yawRate: 0, kappa: 0 },
      vehicle: { length: 4, width: 2, height: 1.5 },
      work: { rays: 0, freeLen: 0, cands: 0, astarExp: 0, fieldCells: 0 },
    },
  }
  transform(input, 0.016, params, state, api)
  return input.av
}

/** Non-enumerable version marker a consumer holding only the published array can read. */
function markerVer(v: any): any {
  return Object.getOwnPropertyDescriptor(v, 'ver')?.value
}

describe('av-perception by-reference publish (av.points / av.scan)', () => {
  /**
   * Runs perception and snapshots the publish at collection time: the live buffer refs advance again two
   * publishes later (the version flags it), so content / marker assertions must use the recorded values.
   */
  function snapshot(av: any) {
    return {
      points: av.points,
      scan: av.scan,
      pointsVer: av.pointsVer as number,
      scanVer: av.scanVer as number,
      pointsMarker: markerVer(av.points),
      scanMarker: markerVer(av.scan),
      length: av.points.length as number,
      content: JSON.stringify(av.points) as string,
    }
  }

  it('publishes av.points and av.scan from a reused buffer pool, not fresh arrays', () => {
    const state = {}
    const avs = Array.from({ length: 6 }, (_, i) => run(state, i * 30))
    const pointRefs = new Set(avs.map((av) => av.points))
    const scanRefs = new Set(avs.map((av) => av.scan))
    expect(pointRefs.size).toBeLessThanOrEqual(2) // double-buffered pool, one object per side
    expect(scanRefs.size).toBeLessThanOrEqual(2)
    for (const av of avs) {
      expect(Array.isArray(av.points)).toBe(true)
      expect(av.points.length).toBeGreaterThan(0)
      expect(av.scan.angles).toBeDefined()
      expect(av.scan.ranges).toBeDefined()
      expect(typeof av.scan.range).toBe('number')
    }
  })

  it('bumps the version counter on every rewrite and keeps it on the published objects', () => {
    const state = {}
    const snaps = Array.from({ length: 4 }, (_, i) => snapshot(run(state, i * 30)))
    expect(snaps.map((s) => s.pointsVer)).toEqual([1, 2, 3, 4]) // strictly bumping per publish
    for (const s of snaps) {
      expect(s.scanVer).toBe(s.pointsVer) // one publish, one version
      expect(s.pointsMarker).toBe(s.pointsVer) // the array carries its own version
      expect(s.scanMarker).toBe(s.scanVer) // so does the scan object
    }
  })

  it('does not mutate previously published data between rewrites (no cross-tick mutation visible)', () => {
    const state = {}
    const av1 = run(state, 0)
    const r1 = av1.points
    const s1 = av1.scan
    const frozenPoints = JSON.stringify(r1)
    const frozenAngles = s1.angles.slice()
    const frozenRanges = s1.ranges.slice()
    run(state, 30) // next publish fills the OTHER side…
    expect(JSON.stringify(r1)).toBe(frozenPoints) // …so the data a consumer saw at tick 1 is untouched
    expect(s1.angles).toEqual(frozenAngles)
    expect(s1.ranges).toEqual(frozenRanges)
    expect(s1.range).toBe(30)
    run(state, 60) // the run after next rewrites this side again — the version flags it
    expect(markerVer(r1)).not.toBe(1)
  })

  it('lets a consumer that cached (reference, version) across ticks detect staleness via the version', () => {
    const state = {}
    const av1 = run(state, 0)
    const cached = { ref: av1.points, ver: av1.pointsVer, data: JSON.stringify(av1.points) }
    const av2 = run(state, 30)
    // The producer rewrote: version and/or reference differ, so the cache is stale and must be re-read.
    expect(av2.pointsVer).not.toBe(cached.ver)
    expect(av2.points === cached.ref || markerVer(av2.points) !== cached.ver).toBe(true)
    expect(JSON.stringify(av2.points)).not.toBe(cached.data)
    // The consumer's own frozen copy of tick-1 data is still exactly what it read at tick 1.
    expect(JSON.parse(cached.data).length).toBeGreaterThan(0)
  })

  it('keeps publishing identical content semantics: fresh runs still see the current window', () => {
    const state = {}
    const s1 = snapshot(run(state, 0))
    const s2 = snapshot(run(state, 30))
    const s3 = snapshot(run(state, 60))
    // The static map grows as the car moves; each publish reflects the current bucket window.
    expect(s2.length).toBeGreaterThan(s1.length)
    expect(s3.length).toBeGreaterThanOrEqual(s1.length)
    // smap stays the shared persistent map with its own version (unchanged contract).
    expect(s2.scan && s3.scan).toBeTruthy()
  })
})
