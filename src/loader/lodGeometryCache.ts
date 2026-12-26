import * as THREE from 'three'
import type { ExtractedGeometry } from '@/utils/geometryExtractor'
import { ensureMeshoptSimplifierReady, simplifyGeometry } from '@/utils/meshSimplifier'

/**
 * Shared cache of simplified **render** geometries for LOD.
 *
 * Collision geometry is never produced here. The cache only yields render
 * geometry; every collider still comes from the load-time path in
 * `src/loader/createPrimitive.ts` / `src/physics` and is unaffected by LOD.
 * Nothing in this module touches physics, scene graphs, materials, or the
 * frame loop - it maps (geometry, target fraction, simplifier options) to a
 * triangle-reduced `THREE.BufferGeometry`.
 *
 * Three access paths, one cache:
 *
 * - {@link getSimplifiedGeometry} - await this from load / idle work. It builds
 *   on a miss, and every concurrent caller for the same key shares one
 *   in-flight promise, so a load burst never simplifies the same geometry
 *   twice.
 * - {@link requestLodGeometry} - fire-and-forget warm-up. Call it when an item
 *   enters a new level or, better, for all levels during load; it schedules the
 *   async build once and returns immediately.
 * - {@link getCachedLodGeometrySync} - the per-frame renderer path. It never
 *   awaits: it returns an already-built geometry or `null`, and the caller
 *   draws the level it has (or the source mesh) until the build lands. That is
 *   the intended flow - build during load / idle, never block a frame.
 *
 * Determinism and side effects
 * ----------------------------
 * The same input geometry and fraction always produce the same output arrays.
 * The input geometry is only read: its attributes are copied into the
 * simplifier, and the result is a new geometry with new attribute buffers. When
 * simplification is impossible (no position data, fewer than two triangles),
 * fails, or would not reduce the triangle count meaningfully, the result is
 * `null` - never the input geometry, because a caller that receives its own
 * geometry back cannot tell "no reduction available" from "cache hit" and would
 * waste a level swap on it.
 *
 * Attributes
 * ----------
 * Position, the index, `uv` and `color` are preserved (the set
 * `simplifyGeometry` preserves); normals are dropped by simplification and
 * recomputed with `computeVertexNormals()`. Nothing else is carried over, so
 * tangents/lightmap UVs on the source geometry do not appear on the simplified
 * mesh.
 *
 * Bounds
 * ------
 * `maxEntries` bounds the cache with LRU eviction; evicted geometries are
 * disposed. The bound is in entries, not bytes: each entry is a simplified
 * geometry that is by construction a fraction of its source. World teardown
 * calls {@link disposeLodGeometryCache}.
 *
 * A geometry handed out by this module stays owned by the cache and may be
 * disposed when it is evicted. The renderer path therefore re-requests it
 * synchronously every frame (`getCachedLodGeometrySync`) instead of holding a
 * reference across frames, so an eviction can never race a draw.
 */

/** Default entry bound: enough for the variant count of a large world, small enough to stay flat. */
export const DEFAULT_LOD_GEOMETRY_CACHE_MAX_ENTRIES = 128

/** Default attempts per key before a thrown simplification is remembered as permanent. */
export const DEFAULT_LOD_GEOMETRY_CACHE_MAX_RETRIES = 3

/** Target fractions are snapped to this step, so 0.5 and 0.5001 share one entry. */
export const DEFAULT_LOD_TARGET_FRACTION_QUANTUM = 0.01

/** A result that removes less than this fraction of the triangles is treated as "no reduction". */
export const DEFAULT_LOD_MIN_REDUCTION_FRACTION = 0.1

/**
 * Default meshoptimizer error budget relative to the mesh extent.
 *
 * The load-time collider path uses `0.01`, which is right for collision but too
 * tight for LOD: the budget, not the triangle target, becomes the binding
 * constraint on low-poly meshes and the levels never reach their fractions. On
 * `SphereGeometry(1, 32, 16)` (960 triangles) 0.01 stops at 662 triangles
 * whatever fraction is asked for, while 0.02 reaches 480 for the 50% level and
 * 258 for the 20% level. 0.02 of the extent is also invisible at the sizes that
 * use these levels: about 1 px of deviation on an item 60 px tall.
 *
 * Callers can raise it per request (`LodGeometryOptions.maxError`); the value is
 * part of the cache key, so mixing budgets does not collide.
 */
export const DEFAULT_LOD_MAX_ERROR = 0.02

/** Simplifier settings; part of every cache key. */
export interface LodGeometryOptions {
  /** meshoptimizer error budget relative to mesh extent. Default {@link DEFAULT_LOD_MAX_ERROR}. */
  maxError?: number
  /** Backend; `'meshoptimizer'` (default, flag/error tuned) or the count-driven, UV-weighted `'simplifyModifier'` variant. */
  algorithm?: 'meshoptimizer' | 'simplifyModifier'
  /**
   * Reject results that remove fewer triangles than this fraction (`0..1`).
   * Default {@link DEFAULT_LOD_MIN_REDUCTION_FRACTION}: a level swap must buy
   * something, otherwise the swap costs a draw-call change for nothing.
   */
  minReductionFraction?: number
  /** Extra hard cap on the produced triangle count, on top of the fraction. `0` = no cap. */
  maxTriangles?: number
}

/** {@link LodGeometryOptions} with every field resolved; what the builder receives. */
export interface ResolvedLodGeometryOptions {
  readonly maxError: number
  readonly algorithm: 'meshoptimizer' | 'simplifyModifier'
  readonly minReductionFraction: number
  readonly maxTriangles: number
}

/**
 * Produces a simplified render geometry, or `null` when the input cannot be
 * simplified usefully. Must not mutate `geometry` and must not reuse its
 * attribute buffers.
 */
export type LodGeometryBuilder = (
  geometry: THREE.BufferGeometry,
  targetFraction: number,
  options: ResolvedLodGeometryOptions,
) => Promise<THREE.BufferGeometry | null>

/** Tuning and the (optional) builder seam. */
export interface LodGeometryCacheConfig {
  /** LRU bound in entries; evicted geometries are disposed. Minimum 1. */
  maxEntries?: number
  /** Attempts per key after a thrown failure before the negative result is permanent. */
  maxRetries?: number
  /** Target-fraction quantisation step. */
  fractionQuantum?: number
  /** Defaults merged under every per-call {@link LodGeometryOptions}. */
  options?: LodGeometryOptions
  /**
   * Replacement simplifier. Lets a test count builds and simulate failures;
   * production leaves it unset so the real meshoptimizer path runs.
   */
  build?: LodGeometryBuilder
}

/** Counters for the frame-stats overlay and for tests. */
export interface LodGeometryCacheStats {
  /** Entries in the LRU (ready + remembered negatives/errors). */
  readonly entries: number
  /** Builds currently in flight. */
  readonly inFlight: number
  readonly ready: number
  readonly failed: number
  /** Times the builder was invoked. */
  readonly builds: number
  readonly cacheHits: number
  readonly cacheMisses: number
  readonly evictions: number
  readonly disposals: number
  /** Builder throws. */
  readonly errors: number
  /** Deterministic "not simplifiable / not worth it" results. */
  readonly rejected: number
}

interface ResolvedConfig {
  maxEntries: number
  maxRetries: number
  fractionQuantum: number
  options: ResolvedLodGeometryOptions
  build: LodGeometryBuilder
}

type CacheEntry =
  | { kind: 'ready'; geometry: THREE.BufferGeometry }
  | { kind: 'negative' }
  | { kind: 'error'; attempts: number }

/**
 * Copies an attribute into a fresh `Float32Array` (`itemSize` floats per
 * vertex). Interleaved, normalised and non-float attributes go through the
 * per-element getters; the common case copies the backing buffer, which is what
 * keeps the input untouched.
 */
function readAttributeFloats(
  attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined,
  itemSize: number,
): Float32Array | null {
  if (!attribute) return null
  const count = attribute.count
  if (!(count > 0)) return null
  const out = new Float32Array(count * itemSize)
  if (
    attribute instanceof THREE.BufferAttribute &&
    attribute.itemSize === itemSize &&
    !attribute.normalized &&
    attribute.array instanceof Float32Array &&
    attribute.array.length === out.length
  ) {
    out.set(attribute.array)
    return out
  }
  for (let i = 0; i < count; i++) {
    out[i * itemSize] = attribute.getX(i)
    if (itemSize > 1) out[i * itemSize + 1] = attribute.getY(i)
    if (itemSize > 2) out[i * itemSize + 2] = attribute.getZ(i)
  }
  return out
}

/**
 * Builds the simplifier's flat input from a `BufferGeometry` without touching
 * the geometry. Non-indexed inputs get a synthesised index; a geometry whose
 * index is not a whole number of triangles, or which has no position data, is
 * not simplifiable.
 */
function extractForSimplification(geometry: THREE.BufferGeometry): ExtractedGeometry | null {
  const positions = readAttributeFloats(geometry.getAttribute('position'), 3)
  if (!positions) return null
  const vertexCount = positions.length / 3
  if (vertexCount < 3) return null

  const indexAttribute = geometry.getIndex()
  let indices: Uint32Array
  if (indexAttribute) {
    const indexCount = indexAttribute.count
    if (indexCount < 3 || indexCount % 3 !== 0) return null
    indices = new Uint32Array(indexCount)
    for (let i = 0; i < indexCount; i++) indices[i] = indexAttribute.getX(i)
  } else {
    const triangleCount = Math.floor(vertexCount / 3)
    if (triangleCount < 1) return null
    indices = new Uint32Array(triangleCount * 3)
    for (let i = 0; i < indices.length; i++) indices[i] = i
  }

  const uvAttribute = geometry.getAttribute('uv')
  const rawUvs = readAttributeFloats(uvAttribute, 2)
  const uvs = rawUvs && rawUvs.length === vertexCount * 2 ? rawUvs : undefined
  const colorAttribute = geometry.getAttribute('color')
  const rawColors = readAttributeFloats(colorAttribute, 3)
  const colors = rawColors && rawColors.length === vertexCount * 3 ? rawColors : undefined

  return { vertices: positions, indices, uvs, colors }
}

/** The real build: meshoptimizer via `simplifyGeometry`, then a fresh geometry. */
async function buildSimplifiedGeometry(
  geometry: THREE.BufferGeometry,
  targetFraction: number,
  options: ResolvedLodGeometryOptions,
): Promise<THREE.BufferGeometry | null> {
  // May be async (WASM fetch) and may reject; both surface as a thrown error to
  // the caller so the failure is cached and retried a bounded number of times.
  await ensureMeshoptSimplifierReady()

  const extracted = extractForSimplification(geometry)
  if (!extracted) return null

  const sourceTriangleCount = extracted.indices.length / 3
  if (sourceTriangleCount < 2) return null

  let targetTriangleCount = Math.floor(sourceTriangleCount * targetFraction)
  if (options.maxTriangles > 0) targetTriangleCount = Math.min(targetTriangleCount, options.maxTriangles)
  targetTriangleCount = Math.max(1, targetTriangleCount)
  if (targetTriangleCount >= sourceTriangleCount) return null

  const result = simplifyGeometry(extracted, {
    enabled: true,
    maxTriangles: targetTriangleCount,
    maxError: options.maxError,
    algorithm: options.algorithm,
  })

  const simplifiedTriangleCount = result.simplifiedTriangleCount
  if (!(simplifiedTriangleCount > 0) || simplifiedTriangleCount >= sourceTriangleCount) return null
  const reduction = (sourceTriangleCount - simplifiedTriangleCount) / sourceTriangleCount
  if (reduction < options.minReductionFraction) return null

  const simplified = new THREE.BufferGeometry()
  simplified.name = `${geometry.name || 'geometry'}#lod${Math.round(targetFraction * 100)}`
  simplified.setAttribute('position', new THREE.BufferAttribute(result.vertices, 3))
  simplified.setIndex(new THREE.BufferAttribute(result.indices, 1))
  const vertexCount = result.vertices.length / 3
  if (result.uvs && result.uvs.length === vertexCount * 2) {
    simplified.setAttribute('uv', new THREE.BufferAttribute(result.uvs, 2))
  }
  if (result.colors && result.colors.length === vertexCount * 3) {
    simplified.setAttribute('color', new THREE.BufferAttribute(result.colors, 3))
  }
  // Simplification drops the normal attribute; recompute so lighting matches.
  simplified.computeVertexNormals()
  simplified.userData.lod = {
    sourceUuid: geometry.uuid,
    targetFraction,
    sourceTriangleCount,
    simplifiedTriangleCount,
  }
  return simplified
}

function clampPositiveInteger(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  const rounded = Math.floor(value)
  return rounded >= 1 ? rounded : 1
}

function resolveOptions(options: LodGeometryOptions | undefined, defaults: ResolvedLodGeometryOptions): ResolvedLodGeometryOptions {
  const maxError = options?.maxError
  const minReductionFraction = options?.minReductionFraction
  const maxTriangles = options?.maxTriangles
  return {
    maxError: maxError !== undefined && Number.isFinite(maxError) && maxError > 0 ? maxError : defaults.maxError,
    algorithm: options?.algorithm ?? defaults.algorithm,
    minReductionFraction:
      minReductionFraction !== undefined && Number.isFinite(minReductionFraction) && minReductionFraction >= 0
        ? Math.min(1, minReductionFraction)
        : defaults.minReductionFraction,
    maxTriangles:
      maxTriangles !== undefined && Number.isFinite(maxTriangles) && maxTriangles > 0 ? Math.floor(maxTriangles) : defaults.maxTriangles,
  }
}

const DEFAULT_RESOLVED_OPTIONS: ResolvedLodGeometryOptions = {
  maxError: DEFAULT_LOD_MAX_ERROR,
  algorithm: 'meshoptimizer',
  minReductionFraction: DEFAULT_LOD_MIN_REDUCTION_FRACTION,
  maxTriangles: 0,
}

let resolvedConfig: ResolvedConfig = {
  maxEntries: DEFAULT_LOD_GEOMETRY_CACHE_MAX_ENTRIES,
  maxRetries: DEFAULT_LOD_GEOMETRY_CACHE_MAX_RETRIES,
  fractionQuantum: DEFAULT_LOD_TARGET_FRACTION_QUANTUM,
  options: DEFAULT_RESOLVED_OPTIONS,
  build: buildSimplifiedGeometry,
}

const entries = new Map<string, CacheEntry>()
const inFlight = new Map<string, Promise<THREE.BufferGeometry | null>>()

/**
 * Incremented on every teardown. A build that started before a teardown
 * resolves `null` and disposes its result instead of repopulating a fresh cache
 * with geometry from a dead world.
 */
let generation = 0

const counters = {
  builds: 0,
  hits: 0,
  misses: 0,
  evictions: 0,
  disposals: 0,
  errors: 0,
  rejected: 0,
}

function resetCounters(): void {
  counters.builds = 0
  counters.hits = 0
  counters.misses = 0
  counters.evictions = 0
  counters.disposals = 0
  counters.errors = 0
  counters.rejected = 0
}

/** Integer step of the quantised target fraction, or `0` when the fraction is unusable. */
function fractionStep(targetFraction: number): number {
  if (!(targetFraction > 0)) return 0
  const clamped = targetFraction > 1 ? 1 : targetFraction
  return Math.round(clamped / resolvedConfig.fractionQuantum)
}

/**
 * Quantised target fraction that {@link getSimplifiedGeometry} actually builds
 * for a request, or `0` when the request cannot produce a simplified mesh
 * (non-positive, not finite, or `>= 1`). Two callers asking for 0.5 and 0.5001
 * get the same quantised value and therefore the same cache entry.
 */
export function quantiseLodTargetFraction(targetFraction: number): number {
  const step = fractionStep(targetFraction)
  const fraction = step * resolvedConfig.fractionQuantum
  return fraction > 0 && fraction < 1 ? fraction : 0
}

function cacheKey(uuid: string, step: number, options: ResolvedLodGeometryOptions): string {
  return `${uuid}#${step}#${options.maxError}#${options.algorithm}#${options.minReductionFraction}#${options.maxTriangles}`
}

/** Moves an entry to the most-recently-used end of the LRU order. */
function touchEntry(key: string, entry: CacheEntry): void {
  entries.delete(key)
  entries.set(key, entry)
}

/** Inserts as most recent, then evicts (and disposes) until the bound holds. */
function storeEntry(key: string, entry: CacheEntry): void {
  entries.delete(key)
  entries.set(key, entry)
  while (entries.size > resolvedConfig.maxEntries) {
    const oldestKey = entries.keys().next().value as string | undefined
    if (oldestKey === undefined || oldestKey === key) break
    const oldest = entries.get(oldestKey)
    entries.delete(oldestKey)
    counters.evictions++
    if (oldest?.kind === 'ready') {
      oldest.geometry.dispose()
      counters.disposals++
    }
  }
}

function releaseInFlight(key: string, promise: Promise<THREE.BufferGeometry | null>): void {
  if (inFlight.get(key) === promise) inFlight.delete(key)
}

async function runBuild(
  key: string,
  geometry: THREE.BufferGeometry,
  fraction: number,
  options: ResolvedLodGeometryOptions,
  previousAttempts: number,
): Promise<THREE.BufferGeometry | null> {
  const buildGeneration = generation
  counters.builds++

  let built: THREE.BufferGeometry | null
  try {
    built = await resolvedConfig.build(geometry, fraction, options)
  } catch (error) {
    counters.errors++
    if (buildGeneration === generation) {
      const attempts = previousAttempts + 1
      storeEntry(key, { kind: 'error', attempts })
      if (attempts >= resolvedConfig.maxRetries) {
        console.warn(
          `[lodGeometryCache] simplification failed ${attempts}x, giving up on this key until teardown`,
          error,
        )
      }
    }
    return null
  }

  if (buildGeneration !== generation) {
    // Teardown happened while this build ran: keep the fresh cache clean.
    if (built) {
      built.dispose()
      counters.disposals++
    }
    return null
  }

  if (!built) {
    counters.rejected++
    storeEntry(key, { kind: 'negative' })
    return null
  }

  storeEntry(key, { kind: 'ready', geometry: built })
  return built
}

/**
 * Simplified render geometry for `geometry` at `targetFraction` of its source
 * triangle count, or `null` when no useful simplification exists.
 *
 * Call from load or idle work. Concurrent calls for the same key share one
 * in-flight build, so a load burst cannot simplify the same geometry twice.
 * Results are cached by `geometry.uuid`, the quantised fraction and the
 * simplifier options, so every entity that shares a geometry also shares one
 * simplified result.
 *
 * `null` covers four cases the caller must treat identically (draw the level it
 * already has): the fraction is outside `(0, 1)`, the geometry has no
 * simplifiable position data, the simplifier threw (cached and retried up to
 * `maxRetries`), or the reduction was deterministic but not worth it (cached,
 * never retried).
 */
export async function getSimplifiedGeometry(
  geometry: THREE.BufferGeometry,
  targetFraction: number,
  options?: LodGeometryOptions,
): Promise<THREE.BufferGeometry | null> {
  if (!geometry) return null
  const step = fractionStep(targetFraction)
  const fraction = step * resolvedConfig.fractionQuantum
  if (!(fraction > 0) || fraction >= 1) return null

  const resolved = resolveOptions(options, resolvedConfig.options)
  const key = cacheKey(geometry.uuid, step, resolved)

  const existing = entries.get(key)
  if (existing) {
    if (existing.kind === 'ready') {
      touchEntry(key, existing)
      counters.hits++
      return existing.geometry
    }
    if (existing.kind === 'negative') {
      counters.hits++
      return null
    }
    if (existing.attempts >= resolvedConfig.maxRetries) {
      counters.hits++
      return null
    }
    // Remembered failure with retries left: build again below.
  }

  const pending = inFlight.get(key)
  if (pending) {
    counters.hits++
    return pending
  }

  counters.misses++
  const previousAttempts = existing?.kind === 'error' ? existing.attempts : 0
  const promise = runBuild(key, geometry, fraction, resolved, previousAttempts)
  inFlight.set(key, promise)
  promise.then(
    () => releaseInFlight(key, promise),
    () => releaseInFlight(key, promise),
  )
  return promise
}

/**
 * Already-built simplified geometry, or `null`. Never awaits - this is the
 * per-frame renderer path, which must not block on a build. A `null` means "draw
 * what you have": the caller keeps the level it is currently showing (or the
 * source mesh) and relies on {@link requestLodGeometry} to have warmed the next
 * level during load or idle time.
 *
 * Pass the same options the warmer used; the renderer path uses the defaults.
 */
export function getCachedLodGeometrySync(
  geometry: THREE.BufferGeometry,
  targetFraction: number,
  options?: LodGeometryOptions,
): THREE.BufferGeometry | null {
  if (!geometry) return null
  const step = fractionStep(targetFraction)
  const fraction = step * resolvedConfig.fractionQuantum
  if (!(fraction > 0) || fraction >= 1) return null

  const resolved = resolveOptions(options, resolvedConfig.options)
  const key = cacheKey(geometry.uuid, step, resolved)
  const entry = entries.get(key)
  if (!entry || entry.kind !== 'ready') return null
  touchEntry(key, entry)
  counters.hits++
  return entry.geometry
}

/**
 * Schedules the async build for this key, once, and returns immediately.
 *
 * This is the warm-up path: call it during load for every level an entity can
 * reach, or when an item enters a level that is not built yet. The build lands
 * in the cache; {@link getCachedLodGeometrySync} picks it up on a later frame,
 * so no frame ever waits for a simplification. Failures are swallowed here -
 * they are cached and bounded by `maxRetries`, and the caller simply keeps the
 * level it has.
 */
export function requestLodGeometry(
  geometry: THREE.BufferGeometry,
  targetFraction: number,
  options?: LodGeometryOptions,
): void {
  // Never rejects: `getSimplifiedGeometry` turns every failure into `null`.
  void getSimplifiedGeometry(geometry, targetFraction, options).catch(() => null)
}

/**
 * Applies cache tuning (and resets the cache, disposing everything in it).
 *
 * Each call is a full reset to the defaults plus the given overrides - the
 * builder seam does not leak from one configuration to the next. Exists so the
 * integration stage can size the cache per world and so tests can inject a
 * counting/failing builder. Calling it disposes cached geometries, so only call
 * it outside a live frame.
 */
export function configureLodGeometryCache(config: LodGeometryCacheConfig): void {
  resolvedConfig = {
    maxEntries: clampPositiveInteger(config.maxEntries, DEFAULT_LOD_GEOMETRY_CACHE_MAX_ENTRIES),
    maxRetries: clampPositiveInteger(config.maxRetries, DEFAULT_LOD_GEOMETRY_CACHE_MAX_RETRIES),
    fractionQuantum:
      config.fractionQuantum !== undefined && Number.isFinite(config.fractionQuantum) && config.fractionQuantum > 0
        ? config.fractionQuantum
        : DEFAULT_LOD_TARGET_FRACTION_QUANTUM,
    options: resolveOptions(config.options, DEFAULT_RESOLVED_OPTIONS),
    build: config.build ?? buildSimplifiedGeometry,
  }
  disposeLodGeometryCache()
  resetCounters()
}

/**
 * World-teardown hook: disposes every cached simplified geometry and forgets
 * all entries and in-flight builds.
 *
 * Call it from the same place that disposes the scene's geometries. Builds that
 * were in flight resolve `null` and dispose whatever they produced, so nothing
 * outlives the world.
 */
export function disposeLodGeometryCache(): void {
  generation++
  for (const entry of entries.values()) {
    if (entry.kind === 'ready') {
      entry.geometry.dispose()
      counters.disposals++
    }
  }
  entries.clear()
  inFlight.clear()
}

/** Snapshot of the cache counters; cheap, for the frame-stats overlay and tests. */
export function getLodGeometryCacheStats(): LodGeometryCacheStats {
  let ready = 0
  let failed = 0
  for (const entry of entries.values()) {
    if (entry.kind === 'ready') ready++
    else failed++
  }
  return {
    entries: entries.size,
    inFlight: inFlight.size,
    ready,
    failed,
    builds: counters.builds,
    cacheHits: counters.hits,
    cacheMisses: counters.misses,
    evictions: counters.evictions,
    disposals: counters.disposals,
    errors: counters.errors,
    rejected: counters.rejected,
  }
}
