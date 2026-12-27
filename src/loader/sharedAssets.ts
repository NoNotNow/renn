import * as THREE from 'three'
import type { MaterialRef, Shape, TrimeshSimplificationConfig } from '@/types/world'
import { PLANE_GEOMETRY_MAX_EDGE, PLANE_GEOMETRY_SEGMENTS } from './planeGeometryConstants'

/**
 * Ref-counted sharing layer for loader-created geometry and materials.
 *
 * Today `createPrimitive.ts` builds one `BufferGeometry` and one `MeshStandardMaterial` (plus a
 * cloned texture) per entity, so a forest of identical trees costs one GPU upload per tree. This
 * module keeps one instance per *stable key* and hands it to every holder:
 *
 * - `acquireGeometry` / `acquireMaterial` — first call for a key builds, later calls just bump a
 *   refcount and return the same object.
 * - `releaseGeometry` / `releaseMaterial` — drop one reference; the object is disposed only when the
 *   last reference goes away.
 * - `ensureUniqueMaterial` — clone-on-write. Every appearance mutation MUST go through it, otherwise
 *   the edit leaks to every other holder of the shared material.
 * - `sharedAssetStats` — counts plus an approximate byte estimate, for the frame-stats overlay and
 *   the render benchmark.
 * - `releaseAll` — teardown for a full scene runtime restart.
 *
 * Keys are derived from data, never from object identity, via `primitiveGeometryKey`,
 * `materialKey` and `modelGeometryKey`. Bump `SHARED_ASSET_KEY_VERSION` whenever a key format
 * changes; nothing else may change a key's string form, because the string *is* the cache identity.
 *
 * Rules for holders:
 * - Never call `dispose()` on a geometry or material obtained from this module.
 * - Release exactly as many times as you acquired, with the key you acquired under (or with the
 *   material itself; `releaseMaterial` falls back to identity so clone-on-write copies can be
 *   released without the caller tracking their synthetic key).
 * - Call `releaseAll()` twice safely — a full reload may run teardown from two paths.
 */

/** Key format version. Any change to a key's shape must bump this. */
export const SHARED_ASSET_KEY_VERSION = 'v1'

/**
 * Constructor arguments the primitive geometry keys mirror. They must stay in sync with
 * `createPrimitive.ts` (`createPrimitiveMesh` and `createShapeGeometry`) — `sharedAssets.test.ts`
 * parses that file and fails if either side drifts.
 */
export const SPHERE_WIDTH_SEGMENTS = 32
export const SPHERE_HEIGHT_SEGMENTS = 32
export const CYLINDER_RADIAL_SEGMENTS = 32
export const CONE_RADIAL_SEGMENTS = 32
export const CAPSULE_CAP_SEGMENTS = 8
export const CAPSULE_RADIAL_SEGMENTS = 16
export const PYRAMID_RADIAL_SEGMENTS = 4
/** Edge of the `BoxGeometry(1, 1, 1)` used by the `default` / trimesh-fallback branches. */
export const FALLBACK_BOX_EDGE = 1
/** Edge of the invisible wrapper box `createPrimitive.ts` puts around a loaded trimesh scene. */
export const TRIMESH_WRAPPER_BOX_EDGE = 0.01

const DEFAULT_MATERIAL_COLOR: readonly [number, number, number] = [0.7, 0.7, 0.7]
const DEFAULT_MATERIAL_ROUGHNESS = 0.5
const DEFAULT_MATERIAL_METALNESS = 0
const DEFAULT_MAP_WRAP: NonNullable<MaterialRef['mapWrapS']> = 'repeat'

// -------------------------------------------------------------------------------------------------
// Key encoding
// -------------------------------------------------------------------------------------------------

/** Locale-independent number text; `-0` collapses onto `0` so equal geometry never forks a key. */
function formatNumber(value: number): string {
  if (Number.isNaN(value)) return 'NaN'
  if (value === Infinity) return 'Infinity'
  if (value === -Infinity) return '-Infinity'
  return Object.is(value, -0) ? '0' : String(value)
}

/**
 * Type-tagged scalar encoding. The tag keeps values that stringify identically apart
 * (`"1"` vs `1`, `undefined` vs `null` vs `"undefined"`), which a naive `join` would merge.
 */
function encodeScalar(value: unknown): string {
  if (value === undefined) return 'u'
  if (value === null) return 'z'
  switch (typeof value) {
    case 'number':
      return `n:${formatNumber(value)}`
    case 'string':
      return `s:${JSON.stringify(value)}`
    case 'boolean':
      return `b:${value ? '1' : '0'}`
    default:
      return `o:${JSON.stringify(value)}`
  }
}

/** Encodes the first `length` entries of a tuple (missing entries become `u`). */
function encodeTuple(values: readonly unknown[] | undefined, length: number): string {
  if (!Array.isArray(values)) return 'u'
  let out = '['
  for (let i = 0; i < length; i++) {
    if (i > 0) out += ','
    out += encodeScalar(values[i])
  }
  return `${out}]`
}

/**
 * Simplification settings flattened in a fixed order with the defaults `meshSimplifier` applies, so
 * `{ enabled: true }` and `{ maxError: 0.01, enabled: true }` key the same geometry.
 *
 * `undefined` (no config at all) stays distinct: `applyTrimeshVisualSimplification` only runs when
 * the config object exists, and `shouldSimplifyGeometry` treats a missing config as "off".
 */
function encodeSimplification(config: TrimeshSimplificationConfig | undefined): string {
  if (!config) return 'u'
  return [
    `enabled=${encodeScalar(config.enabled ?? true)}`,
    `maxTriangles=${encodeScalar(config.maxTriangles)}`,
    `targetReduction=${encodeScalar(config.targetReduction)}`,
    `algorithm=${encodeScalar(config.algorithm ?? 'meshoptimizer')}`,
    `maxError=${encodeScalar(config.maxError ?? 0.01)}`,
  ].join(',')
}

/** Mirrors the capsule length argument in `createPrimitive.ts`. */
function capsuleLength(shape: { radius: number; height: number }): number {
  return Math.max(0, shape.height - 2 * shape.radius)
}

/**
 * Cache key for the primitive geometry of `shape`, built from exactly the constructor arguments
 * `createPrimitive.ts` passes (dimensions *and* segment counts). Entity scale/rotation and
 * `plane.normal` are not part of the key: they live on the mesh, not in the geometry.
 *
 * - `trimesh`: the geometry handed to the entity is the `1x1x1` fallback box (or the `0.01` wrapper
 *   box), so the model id is deliberately absent; loaded meshes are keyed by `modelGeometryKey`.
 *   The simplification config *is* included, because it changes the triangles of the model scene the
 *   fallback accompanies.
 * - unknown types: same `BoxGeometry(1, 1, 1)` the `default` branch builds.
 */
export function primitiveGeometryKey(shape: Shape): string {
  const v = SHARED_ASSET_KEY_VERSION
  switch (shape.type) {
    case 'box':
      return `geo/${v}/box/w=${formatNumber(shape.width)},h=${formatNumber(shape.height)},d=${formatNumber(shape.depth)}`
    case 'sphere':
      return `geo/${v}/sphere/r=${formatNumber(shape.radius)},ws=${SPHERE_WIDTH_SEGMENTS},hs=${SPHERE_HEIGHT_SEGMENTS}`
    case 'cylinder':
      return `geo/${v}/cylinder/r=${formatNumber(shape.radius)},h=${formatNumber(shape.height)},rs=${CYLINDER_RADIAL_SEGMENTS}`
    case 'capsule':
      return `geo/${v}/capsule/r=${formatNumber(shape.radius)},len=${formatNumber(capsuleLength(shape))},cs=${CAPSULE_CAP_SEGMENTS},rs=${CAPSULE_RADIAL_SEGMENTS}`
    case 'cone':
      return `geo/${v}/cone/r=${formatNumber(shape.radius)},h=${formatNumber(shape.height)},rs=${CONE_RADIAL_SEGMENTS}`
    case 'pyramid':
      return `geo/${v}/pyramid/r=${formatNumber(shape.baseSize / Math.SQRT2)},h=${formatNumber(shape.height)},rs=${PYRAMID_RADIAL_SEGMENTS}`
    case 'plane':
      return `geo/${v}/plane/w=${formatNumber(PLANE_GEOMETRY_MAX_EDGE)},h=${formatNumber(PLANE_GEOMETRY_MAX_EDGE)},s=${PLANE_GEOMETRY_SEGMENTS}`
    case 'trimesh':
      return `geo/${v}/trimesh-fallback/edge=${formatNumber(FALLBACK_BOX_EDGE)},simp=${encodeSimplification(shape.simplification)}`
    default:
      return `geo/${v}/box-fallback/edge=${formatNumber(FALLBACK_BOX_EDGE)}`
  }
}

/** Options that change the compiled material rather than its `MaterialRef`. */
export type MaterialKeyOptions = {
  /** Mirrors `materialFromRef`'s `options.forceDoubleSided`: true → DoubleSide, else FrontSide. */
  forceDoubleSided?: boolean
}

/** Mirrors `materialFromRef`: clamp to 0..1, non-finite → 1. */
function effectiveOpacity(raw: number | undefined): number {
  const value = raw ?? 1
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1))
}

/**
 * Cache key for a material built by `materialFromRef`.
 *
 * Covers every field that changes the compiled material or its samplers: colour, roughness,
 * metalness, opacity (and therefore `transparent` / `depthWrite`, which are derived from it), side,
 * map asset id, `mapRepeat`, `mapWrapS`, `mapWrapT`, `mapOffset`, `mapRotation`, plus
 * `forceDoubleSided`.
 *
 * Determinism: the field list is fixed, so object insertion order in `MaterialRef` cannot change the
 * string, and every scalar is type-tagged so `"1"` never collides with `1`. Effective values are
 * keyed, not raw ones — `{ opacity: 2 }` keys like `{ opacity: 1 }` because `materialFromRef` clamps
 * the same way, and `{ roughness: 0.5 }` keys like `{}`.
 *
 * Sampler fields participate even when `map` is absent, so the key stays a pure function of the ref.
 * A ref that keeps `mapRepeat` after its map was cleared simply will not share with a clean ref.
 *
 * `map` identifies the *asset*; whether the resolver serves it as a video texture does not change
 * the compiled material, so it is not part of the key.
 */
export function materialKey(materialRef: MaterialRef | undefined, options?: MaterialKeyOptions): string {
  const color =
    materialRef?.color && Array.isArray(materialRef.color) ? materialRef.color : DEFAULT_MATERIAL_COLOR
  const side = options?.forceDoubleSided === true ? 'double' : 'front'
  const parts = [
    `color=${encodeTuple(color, 3)}`,
    `roughness=${encodeScalar(materialRef?.roughness ?? DEFAULT_MATERIAL_ROUGHNESS)}`,
    `metalness=${encodeScalar(materialRef?.metalness ?? DEFAULT_MATERIAL_METALNESS)}`,
    `opacity=${encodeScalar(effectiveOpacity(materialRef?.opacity))}`,
    `side=${encodeScalar(side)}`,
    `map=${encodeScalar(materialRef?.map)}`,
    `mapRepeat=${encodeTuple(materialRef?.mapRepeat, 2)}`,
    `mapWrapS=${encodeScalar(materialRef?.mapWrapS ?? DEFAULT_MAP_WRAP)}`,
    `mapWrapT=${encodeScalar(materialRef?.mapWrapT ?? DEFAULT_MAP_WRAP)}`,
    `mapOffset=${encodeTuple(materialRef?.mapOffset, 2)}`,
    `mapRotation=${encodeScalar(materialRef?.mapRotation ?? 0)}`,
  ]
  return `mat/${SHARED_ASSET_KEY_VERSION}/${parts.join('/')}`
}

/**
 * Cache key for a geometry derived from an imported model — used for GLTF/trimesh meshes, where the
 * simplification config changes the vertex data and the asset id identifies the source file.
 */
export function modelGeometryKey(
  modelAssetId: string,
  simplificationConfig?: TrimeshSimplificationConfig,
): string {
  return `model/${SHARED_ASSET_KEY_VERSION}/${encodeScalar(modelAssetId)}/simp=${encodeSimplification(simplificationConfig)}`
}

// -------------------------------------------------------------------------------------------------
// Caches
// -------------------------------------------------------------------------------------------------

type GeometryEntry = {
  readonly geometry: THREE.BufferGeometry
  refs: number
}

type MaterialEntry = {
  readonly material: THREE.Material
  refs: number
  readonly onDispose?: (material: THREE.Material) => void
}

const geometries = new Map<string, GeometryEntry>()
const geometryKeys = new Map<THREE.BufferGeometry, string>()
const materials = new Map<string, MaterialEntry>()
const materialKeys = new Map<THREE.Material, string>()
let unsharedMaterialSeq = 0

function requireKey(operation: string, key: string): void {
  // An empty key would silently alias every caller onto one entry, so fail loudly instead.
  if (key.length === 0) {
    throw new Error(`[sharedAssets] ${operation} requires a non-empty cache key`)
  }
}

// -------------------------------------------------------------------------------------------------
// Geometry cache
// -------------------------------------------------------------------------------------------------

/**
 * Returns the shared geometry for `key`, building it with `factory` on the first acquire.
 *
 * Later acquires ignore their `factory` and return the same object, so a factory must describe the
 * key it was registered under. The returned geometry must never be disposed by the holder; use
 * `releaseGeometry`.
 */
export function acquireGeometry(key: string, factory: () => THREE.BufferGeometry): THREE.BufferGeometry {
  requireKey('acquireGeometry', key)
  const existing = geometries.get(key)
  if (existing) {
    existing.refs += 1
    return existing.geometry
  }
  const geometry = factory()
  geometries.set(key, { geometry, refs: 1 })
  geometryKeys.set(geometry, key)
  return geometry
}

/**
 * Drops one reference for `key`. Disposes and forgets the geometry at zero.
 *
 * Returns false — without disposing anything — when the key is unknown or `geometry` is not the
 * cached instance, so a stale or doubled release can never free a geometry another entity still
 * draws with.
 */
export function releaseGeometry(key: string, geometry: THREE.BufferGeometry): boolean {
  const entry = geometries.get(key)
  if (!entry || entry.geometry !== geometry) return false
  entry.refs -= 1
  if (entry.refs > 0) return true
  geometries.delete(key)
  geometryKeys.delete(entry.geometry)
  entry.geometry.dispose()
  return true
}

/** Key a geometry is cached under, or undefined when this module does not own it. */
export function geometryCacheKey(geometry: THREE.BufferGeometry): string | undefined {
  return geometryKeys.get(geometry)
}

/** Live references held for `key`; 0 when the key is not cached. */
export function geometryRefCount(key: string): number {
  return geometries.get(key)?.refs ?? 0
}

/** Distinct geometries currently cached. */
export function sharedGeometryCount(): number {
  return geometries.size
}

/** Disposes every cached geometry and resets the geometry side of the cache. */
export function releaseAllGeometries(): void {
  for (const entry of geometries.values()) {
    entry.geometry.dispose()
  }
  geometries.clear()
  geometryKeys.clear()
}

// -------------------------------------------------------------------------------------------------
// Material cache
// -------------------------------------------------------------------------------------------------

export type AcquireMaterialOptions = {
  /**
   * Called once, immediately after `material.dispose()`, when the last reference is released (or on
   * `releaseAll`). Use it to release anything the factory attached to the material — a texture, a
   * `VideoTexture`'s element — that the cache must not touch itself.
   */
  onDispose?: (material: THREE.Material) => void
}

/**
 * Returns the shared material for `key`, building it with `factory` on the first acquire.
 *
 * Texture ownership: the cache never disposes textures. A factory that calls `texture.clone()` (as
 * `materialFromRef` does) owns that clone, so pass `options.onDispose` to dispose it with the
 * material, or leave texture disposal to the existing resolver / asset pipeline. The cache only owns
 * the material object it created.
 *
 * The returned material is shared: mutating it changes every entity holding the same key. Draw-time
 * appearance edits must go through `ensureUniqueMaterial` first.
 */
export function acquireMaterial<M extends THREE.Material>(
  key: string,
  factory: () => M,
  options?: AcquireMaterialOptions,
): M {
  requireKey('acquireMaterial', key)
  const existing = materials.get(key)
  if (existing) {
    existing.refs += 1
    return existing.material as M
  }
  const material = factory()
  materials.set(key, { material, refs: 1, onDispose: options?.onDispose })
  materialKeys.set(material, key)
  return material
}

/**
 * Drops one reference and disposes the material at zero. Textures are never disposed here — see
 * `AcquireMaterialOptions.onDispose` and the texture-ownership note on `acquireMaterial`.
 *
 * Resolves the entry by `key` first and falls back to identity, so a material returned by
 * `ensureUniqueMaterial` (registered under a synthetic key) can be released with the key the caller
 * acquired under. Returns false when the material is not cached at all (e.g. a loader placeholder),
 * in which case the caller keeps ownership.
 */
export function releaseMaterial(key: string, material: THREE.Material): boolean {
  const byKey = materials.get(key)
  const entry = byKey && byKey.material === material ? byKey : entryForMaterial(material)
  if (!entry) return false
  const entryKey = materialKeys.get(entry.material)
  entry.refs -= 1
  if (entry.refs > 0) return true
  if (entryKey !== undefined) {
    materials.delete(entryKey)
    materialKeys.delete(entry.material)
  }
  entry.material.dispose()
  entry.onDispose?.(entry.material)
  return true
}

function entryForMaterial(material: THREE.Material): MaterialEntry | undefined {
  const key = materialKeys.get(material)
  return key === undefined ? undefined : materials.get(key)
}

/** Key a material is cached under (shared key, or the synthetic key of a clone-on-write copy). */
export function materialCacheKey(material: THREE.Material): string | undefined {
  return materialKeys.get(material)
}

/** Live references held for `key`; 0 when the key is not cached. */
export function materialRefCount(key: string): number {
  return materials.get(key)?.refs ?? 0
}

/** Distinct material entries tracked: factory-built shared materials plus clone-on-write copies. */
export function sharedMaterialCount(): number {
  return materials.size
}

/** Disposes every cached material (and runs their `onDispose` hooks); textures are left alone. */
export function releaseAllMaterials(): void {
  for (const entry of materials.values()) {
    entry.material.dispose()
    entry.onDispose?.(entry.material)
  }
  materials.clear()
  materialKeys.clear()
}

/**
 * Clone-on-write: makes `holder.material` exclusive to `holder` before an appearance edit.
 *
 * **Every mutation path must call this first** — `setMeshColor` / `resetMeshColor` today, plus any
 * future per-entity material edit. While a material is still shared (refcount > 1) this clones it,
 * registers the clone as an unshared entry with one reference, hands one reference back and returns
 * the clone; the previous holder count drops by one so releasing both holders still disposes both
 * objects exactly once. With a single reference it returns the material untouched, so the call is
 * cheap and idempotent.
 *
 * Materials the cache does not own are returned as-is: the caller already owns them.
 *
 * The clone shares the `map` texture reference with the source (that is what `Material.clone()`
 * does). Colour/roughness/opacity edits are safe; editing *sampler* state (`repeat`, `wrapS/T`,
 * `offset`, `rotation`) also requires cloning `map` in the caller's texture pipeline, because the
 * texture object is still shared.
 */
export function ensureUniqueMaterial<M extends THREE.Material>(holder: { material: M }): M {
  const next = materialForWrite(holder.material)
  if (next !== holder.material) holder.material = next
  return next
}

/** Array-slot variant of `ensureUniqueMaterial` for one mesh (caller walks the hierarchy). */
export function ensureUniqueMeshMaterials(holder: {
  material: THREE.Material | THREE.Material[]
}): void {
  const current = holder.material
  if (Array.isArray(current)) {
    holder.material = current.map((material) => materialForWrite(material))
    return
  }
  holder.material = materialForWrite(current)
}

function materialForWrite<M extends THREE.Material>(material: M): M {
  const key = materialKeys.get(material)
  if (key === undefined) return material
  const entry = materials.get(key)
  if (!entry || entry.refs <= 1) return material
  const clone = material.clone()
  entry.refs -= 1
  registerUnsharedMaterial(clone)
  return clone
}

function registerUnsharedMaterial(material: THREE.Material): void {
  unsharedMaterialSeq += 1
  const key = `mat-unique/${SHARED_ASSET_KEY_VERSION}/${unsharedMaterialSeq}`
  materials.set(key, { material, refs: 1 })
  materialKeys.set(material, key)
}

// -------------------------------------------------------------------------------------------------
// Observability and teardown
// -------------------------------------------------------------------------------------------------

export type SharedAssetStats = {
  /** Distinct cached geometries. */
  geometries: number
  /** Distinct material entries (shared materials plus clone-on-write copies). */
  materials: number
  /** Sum of geometry references across all holders. */
  geometryRefs: number
  /** Sum of material references across all holders. */
  materialRefs: number
  /**
   * Approximate GPU bytes held by the cached geometries: attribute `count * itemSize * bytesPerElement`
   * plus the index buffer. Interleaved buffers are counted once, morph targets and per-geometry
   * bookkeeping are ignored, and driver-side padding is not modelled — treat it as a trend, not an exact
   * figure.
   */
  bytesEstimate: number
}

/**
 * Snapshot of the cache for the frame-stats overlay and the render benchmark.
 *
 * Computed on demand (it walks the entries; nothing is allocated per frame unless a diagnostic asks
 * for it). Safe to call at any time, including while entities are being acquired.
 */
export function sharedAssetStats(): SharedAssetStats {
  let geometryRefs = 0
  let bytesEstimate = 0
  for (const entry of geometries.values()) {
    geometryRefs += entry.refs
    bytesEstimate += geometryBytesEstimate(entry.geometry)
  }
  let materialRefs = 0
  for (const entry of materials.values()) {
    materialRefs += entry.refs
  }
  return {
    geometries: geometries.size,
    materials: materials.size,
    geometryRefs,
    materialRefs,
    bytesEstimate,
  }
}

function attributeBytes(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): number {
  const elementBytes = (attribute.array as { BYTES_PER_ELEMENT?: number }).BYTES_PER_ELEMENT ?? 4
  return attribute.count * attribute.itemSize * elementBytes
}

function geometryBytesEstimate(geometry: THREE.BufferGeometry): number {
  let bytes = 0
  let interleavedSeen: Set<THREE.InterleavedBuffer> | null = null
  for (const name in geometry.attributes) {
    const attribute = geometry.attributes[name]
    if (!attribute) continue
    if (attribute instanceof THREE.InterleavedBufferAttribute) {
      interleavedSeen ??= new Set<THREE.InterleavedBuffer>()
      if (interleavedSeen.has(attribute.data)) continue
      interleavedSeen.add(attribute.data)
      bytes += attribute.data.array.byteLength
      continue
    }
    bytes += attributeBytes(attribute)
  }
  if (geometry.index) bytes += attributeBytes(geometry.index)
  return bytes
}

/**
 * Full teardown for a scene runtime restart: disposes every cached geometry and material and resets
 * the counts. Callable twice — a reload may reach teardown from more than one path, and a second
 * call finds nothing to do.
 */
export function releaseAll(): void {
  releaseAllGeometries()
  releaseAllMaterials()
}
