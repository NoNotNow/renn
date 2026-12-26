import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import * as THREE from 'three'
import {
  DEFAULT_LOD_GEOMETRY_CACHE_MAX_ENTRIES,
  configureLodGeometryCache,
  disposeLodGeometryCache,
  getCachedLodGeometrySync,
  getLodGeometryCacheStats,
  getSimplifiedGeometry,
  quantiseLodTargetFraction,
  requestLodGeometry,
  type LodGeometryBuilder,
} from './lodGeometryCache'
import { ensureMeshoptSimplifierReady } from '@/utils/meshSimplifier'

/** A sphere with real topology: 960 triangles, indexed, with `uv`. */
function sparseSphere(): THREE.BufferGeometry {
  return new THREE.SphereGeometry(1, 32, 16)
}

function triangleCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.getIndex()
  if (index) return index.count / 3
  return geometry.getAttribute('position').count / 3
}

function stats() {
  return getLodGeometryCacheStats()
}

/** Lets queued builds and cache writes settle without a fake timer. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** Synthesises a simplified-geometry stand-in for builder-injection tests. */
function fakeTriangle(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3))
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array([0, 1, 2]), 1))
  return geometry
}

describe('lodGeometryCache', () => {
  beforeAll(async () => {
    await ensureMeshoptSimplifierReady()
  })

  beforeEach(() => {
    configureLodGeometryCache({ maxEntries: 8 })
  })

  afterEach(() => {
    disposeLodGeometryCache()
    vi.restoreAllMocks()
  })

  describe('with the real simplifier', () => {
    it('simplifies a sphere and drops its triangles', async () => {
      const source = sparseSphere()
      const sourceTriangles = triangleCount(source)
      expect(sourceTriangles).toBeGreaterThan(500)

      const medium = await getSimplifiedGeometry(source, 0.5)
      expect(medium).not.toBeNull()
      expect(medium).not.toBe(source)
      expect(medium!.uuid).not.toBe(source.uuid)
      expect(triangleCount(medium!)).toBeLessThan(sourceTriangles)
      // The 50% level must actually land near 50%, not "a bit smaller".
      expect(triangleCount(medium!)).toBeLessThanOrEqual(sourceTriangles * 0.55)
      expect(triangleCount(medium!)).toBeGreaterThanOrEqual(4)

      const far = await getSimplifiedGeometry(source, 0.2)
      expect(far).not.toBeNull()
      expect(triangleCount(far!)).toBeLessThan(triangleCount(medium!))
      expect(triangleCount(far!)).toBeLessThanOrEqual(sourceTriangles * 0.35)
    })

    it('preserves position, uv, colour-less index and recomputed normals', async () => {
      const source = sparseSphere()
      const simplified = await getSimplifiedGeometry(source, 0.5)
      expect(simplified).not.toBeNull()

      const position = simplified!.getAttribute('position')
      const uv = simplified!.getAttribute('uv')
      expect(simplified!.getIndex()).not.toBeNull()
      expect(position.count).toBeGreaterThan(0)
      expect(uv).toBeDefined()
      expect(uv.count).toBe(position.count)
      expect(simplified!.getAttribute('normal')).toBeDefined()
      // No attribute of the source is shared with the result.
      expect(simplified!.getIndex()!.array).not.toBe(source.getIndex()!.array)
      expect(position.array).not.toBe(source.getAttribute('position').array)
    })

    it('leaves the input geometry untouched', async () => {
      const source = sparseSphere()
      const positionAttribute = source.getAttribute('position')
      const uvAttribute = source.getAttribute('uv')
      const indexAttribute = source.getIndex()!
      const positionBefore = Array.from(positionAttribute.array as Float32Array)
      const uvBefore = Array.from(uvAttribute.array as Float32Array)
      const indexBefore = Array.from(indexAttribute.array as ArrayLike<number>)
      const trianglesBefore = triangleCount(source)

      await getSimplifiedGeometry(source, 0.5)
      await getSimplifiedGeometry(source, 0.2)

      expect(source.getAttribute('position')).toBe(positionAttribute)
      expect(source.getAttribute('uv')).toBe(uvAttribute)
      expect(source.getIndex()).toBe(indexAttribute)
      expect(Array.from(positionAttribute.array as Float32Array)).toEqual(positionBefore)
      expect(Array.from(uvAttribute.array as Float32Array)).toEqual(uvBefore)
      expect(Array.from(indexAttribute.array as ArrayLike<number>)).toEqual(indexBefore)
      expect(triangleCount(source)).toBe(trianglesBefore)
    })

    it('preserves a per-vertex colour attribute when the source has one', async () => {
      const source = sparseSphere()
      const position = source.getAttribute('position')
      const colors = new Float32Array(position.count * 3)
      for (let i = 0; i < position.count; i++) {
        colors[i * 3] = 0.25
        colors[i * 3 + 1] = 0.5
        colors[i * 3 + 2] = 0.75
      }
      source.setAttribute('color', new THREE.BufferAttribute(colors, 3))

      const simplified = await getSimplifiedGeometry(source, 0.5)
      expect(simplified).not.toBeNull()
      const color = simplified!.getAttribute('color')
      expect(color).toBeDefined()
      expect(color.count).toBe(simplified!.getAttribute('position').count)
    })

    it('simplifies or rejects non-indexed geometry, but never returns the input', async () => {
      const source = sparseSphere().toNonIndexed()
      const sourceTriangles = triangleCount(source)
      expect(source.getIndex()).toBeNull()

      const simplified = await getSimplifiedGeometry(source, 0.2)
      if (simplified !== null) {
        expect(simplified).not.toBe(source)
        expect(triangleCount(simplified)).toBeLessThan(sourceTriangles)
        expect(simplified.getIndex()).not.toBeNull()
      }
      // Whatever happened, the source is untouched and still non-indexed.
      expect(source.getIndex()).toBeNull()
      expect(triangleCount(source)).toBe(sourceTriangles)
    })

    it('returns null rather than the input when there is nothing worth simplifying', async () => {      const source = sparseSphere()
      const nearFull = await getSimplifiedGeometry(source, 0.99)
      expect(nearFull).toBeNull()

      // A cheap primitive has no triangles to spare: no level, no cache entry.
      const box = new THREE.BoxGeometry(1, 1, 1)
      expect(await getSimplifiedGeometry(box, 0.2)).toBeNull()
      expect(triangleCount(box)).toBe(12)
    })

    it('rejects target fractions outside (0, 1) without touching the cache', async () => {
      const source = sparseSphere()
      for (const fraction of [0, -0.5, 1, 2, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(await getSimplifiedGeometry(source, fraction), `fraction ${fraction}`).toBeNull()
      }
      expect(stats().builds).toBe(0)
      expect(stats().entries).toBe(0)
    })

    it('is deterministic across geometries with identical data', async () => {
      const a = sparseSphere()
      const b = sparseSphere()
      expect(a.uuid).not.toBe(b.uuid)

      const simplifiedA = await getSimplifiedGeometry(a, 0.2)
      const simplifiedB = await getSimplifiedGeometry(b, 0.2)
      expect(simplifiedA).not.toBeNull()
      expect(simplifiedB).not.toBeNull()
      expect(triangleCount(simplifiedA!)).toBe(triangleCount(simplifiedB!))
      expect(Array.from(simplifiedA!.getAttribute('position').array as Float32Array)).toEqual(
        Array.from(simplifiedB!.getAttribute('position').array as Float32Array),
      )
      expect(Array.from(simplifiedA!.getIndex()!.array as ArrayLike<number>)).toEqual(
        Array.from(simplifiedB!.getIndex()!.array as ArrayLike<number>),
      )
    })
  })

  describe('sharing', () => {
    it('gives every caller of one geometry the same instance', async () => {
      const source = sparseSphere()
      const first = await getSimplifiedGeometry(source, 0.5)
      const second = await getSimplifiedGeometry(source, 0.5)

      expect(first).not.toBeNull()
      expect(second).toBe(first)
      expect(stats().builds).toBe(1)
      expect(stats().ready).toBe(1)
      expect(stats().cacheHits).toBe(1)
    })

    it('quantises the target fraction so near-identical requests share one build', async () => {
      const source = sparseSphere()
      const base = await getSimplifiedGeometry(source, 0.5)
      const quantised = await getSimplifiedGeometry(source, 0.5004)
      expect(quantised).toBe(base)
      expect(getCachedLodGeometrySync(source, 0.5001)).toBe(base)
      expect(stats().builds).toBe(1)

      expect(quantiseLodTargetFraction(0.5)).toBe(0.5)
      expect(quantiseLodTargetFraction(0.5001)).toBe(0.5)
      expect(quantiseLodTargetFraction(0.2004)).toBe(0.2)
      expect(quantiseLodTargetFraction(0)).toBe(0)
      expect(quantiseLodTargetFraction(1)).toBe(0)
      expect(quantiseLodTargetFraction(Number.NaN)).toBe(0)
    })

    it('keeps distinct fractions and options in distinct entries', async () => {
      const source = sparseSphere()
      const medium = await getSimplifiedGeometry(source, 0.5)
      const far = await getSimplifiedGeometry(source, 0.2)
      const generous = await getSimplifiedGeometry(source, 0.5, { maxError: 0.05 })

      expect(medium).not.toBe(far)
      expect(generous).not.toBe(medium)
      expect(stats().builds).toBe(3)
      expect(stats().ready).toBe(3)
    })
  })

  describe('in-flight dedupe', () => {
    it('shares one in-flight build between concurrent callers', async () => {
      let calls = 0
      const build: LodGeometryBuilder = async (_geometry, fraction) => {
        calls++
        await flush()
        const geometry = fakeTriangle()
        geometry.userData.builtForFraction = fraction
        return geometry
      }
      configureLodGeometryCache({ maxEntries: 8, build })
      const source = sparseSphere()

      const [a, b, c] = await Promise.all([
        getSimplifiedGeometry(source, 0.5),
        getSimplifiedGeometry(source, 0.5),
        getSimplifiedGeometry(source, 0.5),
      ])

      expect(calls).toBe(1)
      expect(stats().builds).toBe(1)
      expect(a).not.toBeNull()
      expect(b).toBe(a)
      expect(c).toBe(a)
      expect(a!.userData.builtForFraction).toBe(0.5)
    })

    it('schedules a requested build once, and the sync path picks it up afterwards', async () => {
      const source = sparseSphere()
      expect(getCachedLodGeometrySync(source, 0.5)).toBeNull()

      // Fire and forget: no geometry is available synchronously, ever.
      requestLodGeometry(source, 0.5)
      requestLodGeometry(source, 0.5)
      expect(getCachedLodGeometrySync(source, 0.5)).toBeNull()

      await flush()
      const ready = getCachedLodGeometrySync(source, 0.5)
      expect(ready).not.toBeNull()
      expect(stats().builds).toBe(1)

      // Requesting again is cheap: the entry already exists.
      requestLodGeometry(source, 0.5)
      await flush()
      expect(getCachedLodGeometrySync(source, 0.5)).toBe(ready)
      expect(stats().builds).toBe(1)
    })
  })

  describe('bounded memory', () => {
    it('defaults to a bounded entry count', () => {
      expect(DEFAULT_LOD_GEOMETRY_CACHE_MAX_ENTRIES).toBeGreaterThanOrEqual(16)
      expect(DEFAULT_LOD_GEOMETRY_CACHE_MAX_ENTRIES).toBeLessThanOrEqual(1024)
    })

    it('evicts the least recently used entry and disposes it', async () => {
      configureLodGeometryCache({ maxEntries: 2 })
      const first = sparseSphere()
      const second = sparseSphere()
      const third = sparseSphere()

      const firstResult = await getSimplifiedGeometry(first, 0.5)
      await getSimplifiedGeometry(second, 0.5)
      expect(stats().entries).toBe(2)

      const disposeSpy = vi.spyOn(firstResult!, 'dispose')
      await getSimplifiedGeometry(third, 0.5)

      expect(disposeSpy).toHaveBeenCalledTimes(1)
      expect(stats().evictions).toBe(1)
      expect(stats().disposals).toBe(1)
      expect(stats().entries).toBe(2)
      expect(getCachedLodGeometrySync(first, 0.5)).toBeNull()
      expect(getCachedLodGeometrySync(second, 0.5)).not.toBeNull()
      expect(getCachedLodGeometrySync(third, 0.5)).not.toBeNull()
    })

    it('counts a sync hit as recent use, so a reused level survives eviction', async () => {
      configureLodGeometryCache({ maxEntries: 2 })
      const reused = sparseSphere()
      const dropped = sparseSphere()
      const fresh = sparseSphere()

      const reusedResult = await getSimplifiedGeometry(reused, 0.5)
      const droppedResult = await getSimplifiedGeometry(dropped, 0.5)
      // Touch the older entry through the renderer path.
      expect(getCachedLodGeometrySync(reused, 0.5)).toBe(reusedResult)

      const droppedDispose = vi.spyOn(droppedResult!, 'dispose')
      const reusedDispose = vi.spyOn(reusedResult!, 'dispose')
      await getSimplifiedGeometry(fresh, 0.5)

      expect(droppedDispose).toHaveBeenCalledTimes(1)
      expect(reusedDispose).not.toHaveBeenCalled()
      expect(getCachedLodGeometrySync(reused, 0.5)).toBe(reusedResult)
      expect(getCachedLodGeometrySync(dropped, 0.5)).toBeNull()
    })

    it('disposes everything on teardown', async () => {
      const first = sparseSphere()
      const second = sparseSphere()
      const firstResult = await getSimplifiedGeometry(first, 0.5)
      const secondResult = await getSimplifiedGeometry(second, 0.2)
      const disposals = [vi.spyOn(firstResult!, 'dispose'), vi.spyOn(secondResult!, 'dispose')]

      disposeLodGeometryCache()

      expect(disposals[0]).toHaveBeenCalledTimes(1)
      expect(disposals[1]).toHaveBeenCalledTimes(1)
      expect(stats().entries).toBe(0)
      expect(stats().inFlight).toBe(0)
      expect(stats().disposals).toBe(2)
      expect(getCachedLodGeometrySync(first, 0.5)).toBeNull()
    })

    it('discards a build that was in flight when the world was torn down', async () => {
      let resolveBuild: (geometry: THREE.BufferGeometry | null) => void = () => {}
      const deferred = new Promise<THREE.BufferGeometry | null>((resolve) => {
        resolveBuild = resolve
      })
      configureLodGeometryCache({ maxEntries: 8, build: () => deferred })

      const source = sparseSphere()
      const pending = getSimplifiedGeometry(source, 0.5)
      disposeLodGeometryCache()

      const produced = fakeTriangle()
      const disposeSpy = vi.spyOn(produced, 'dispose')
      resolveBuild(produced)

      await expect(pending).resolves.toBeNull()
      expect(disposeSpy).toHaveBeenCalledTimes(1)
      expect(stats().entries).toBe(0)
    })
  })

  describe('failure caching', () => {
    it('retries a thrown failure a bounded number of times, then remembers it', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      let calls = 0
      configureLodGeometryCache({
        maxEntries: 8,
        maxRetries: 2,
        build: async () => {
          calls++
          throw new Error('simplifier unavailable')
        },
      })
      const source = sparseSphere()

      expect(await getSimplifiedGeometry(source, 0.5)).toBeNull()
      expect(calls).toBe(1)
      expect(await getSimplifiedGeometry(source, 0.5)).toBeNull()
      expect(calls).toBe(2)

      // Retries exhausted: no further work, no per-frame retry storm.
      for (let attempt = 0; attempt < 5; attempt++) {
        expect(await getSimplifiedGeometry(source, 0.5)).toBeNull()
        requestLodGeometry(source, 0.5)
      }
      expect(calls).toBe(2)
      expect(stats().errors).toBe(2)
      expect(stats().failed).toBe(1)
      expect(stats().ready).toBe(0)
      // One diagnostic, at the point the key became permanently failed.
      expect(warn).toHaveBeenCalledTimes(1)
    })

    it('forgets failures on teardown so a new world gets a fresh attempt', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      let calls = 0
      configureLodGeometryCache({
        maxEntries: 8,
        maxRetries: 1,
        build: async () => {
          calls++
          throw new Error('simplifier unavailable')
        },
      })
      const source = sparseSphere()
      expect(await getSimplifiedGeometry(source, 0.5)).toBeNull()
      expect(calls).toBe(1)

      disposeLodGeometryCache()
      expect(await getSimplifiedGeometry(source, 0.5)).toBeNull()
      expect(calls).toBe(2)
      expect(warn).toHaveBeenCalledTimes(2)
    })

    it('caches a deterministic non-reduction once, not as a retryable error', async () => {
      let calls = 0
      configureLodGeometryCache({
        maxEntries: 8,
        build: async () => {
          calls++
          return null
        },
      })
      const source = sparseSphere()

      for (let attempt = 0; attempt < 3; attempt++) {
        expect(await getSimplifiedGeometry(source, 0.5)).toBeNull()
      }
      expect(calls).toBe(1)
      expect(stats().rejected).toBe(1)
      expect(stats().errors).toBe(0)
      expect(stats().failed).toBe(1)
    })
  })
})
