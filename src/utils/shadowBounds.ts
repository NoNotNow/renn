import * as THREE from 'three'
import type { DirectionalLightConfig, Entity, Vec3 } from '@/types/world'
import { getSceneUserData } from '@/types/sceneUserData'

const PLANE_GEOMETRY_SIZE = 100

/** Distance from shadow focus point along `world.directionalLight.direction` — must match `loadWorld`. */
export const DIRECTIONAL_LIGHT_OFFSET_DISTANCE = 50

// -------------------------------------------------------------------------------------------------
// Directional shadow settings
//
// Coverage is viewer-anchored: `shadowDistance` is the world-unit radius around the camera that the
// shadow map covers, independent of how big the world is. Before this model the ortho extent came
// from the largest ground plane (`computeDirectionalShadowCameraExtent`), so a 1000 m plane world
// spent ~2.1 m of shadow map on every texel while a 200 m world spent ~0.2 m — same 1024² map,
// 10x the blur. A fixed radius makes texel density a property of the settings, not of the world.
// -------------------------------------------------------------------------------------------------

/** Default coverage radius around the viewer/player, in world units. */
export const DEFAULT_SHADOW_DISTANCE = 70
/** Lower clamp for `shadowDistance` (anything smaller than a metre is not a coverage setting). */
export const SHADOW_DISTANCE_MIN = 1
/** Upper clamp for `shadowDistance`; beyond this texels get too coarse to be worth covering. */
export const SHADOW_DISTANCE_MAX = 500

/** Default shadow map edge length in texels. */
export const DEFAULT_SHADOW_MAP_SIZE = 1024
/** Smallest accepted shadow map edge. */
export const SHADOW_MAP_SIZE_MIN = 256
/**
 * Largest shadow map edge this module hands out. WebGL2 guarantees at least 2048 for
 * `MAX_TEXTURE_SIZE` and desktop GPUs commonly report 8192–16384, so 4096 is safe on every WebGL2
 * device; three.js additionally clamps to the renderer's real `maxTextureSize` inside
 * `WebGLShadowMap`, so an oversized value degrades instead of failing.
 */
export const SHADOW_MAP_SIZE_MAX = 4096

/**
 * Extra coverage on top of `shadowDistance`, as a fraction. The ortho half-extent is
 * `shadowDistance * (1 + SHADOW_EXTENT_MARGIN_FRACTION)`, so casters just outside the radius still
 * land inside the map and the box is never smaller than the requested radius.
 */
export const SHADOW_EXTENT_MARGIN_FRACTION = 0.1

/**
 * Width of the soft caster band, as a fraction of `shadowDistance`: casters stop casting at
 * `shadowDistance * (1 + band)`. Kept strictly larger than `SHADOW_EXTENT_MARGIN_FRACTION` so the
 * cut-off always happens *outside* the shadow frustum — a caster that stops casting has already
 * stopped contributing to the map, which is what makes the transition pop-free.
 */
export const SHADOW_CASTER_BAND_FRACTION = 0.2
/** Upper clamp for a caller-supplied `bandFraction`. */
export const SHADOW_CASTER_BAND_FRACTION_MAX = 2

/** Depth bias applied to the directional shadow map (unchanged from the pre-viewer-anchored model). */
export const DEFAULT_SHADOW_BIAS = -0.0001
/** `normalBias` per world unit of shadow texel; scaled so bigger texels do not self-shadow. */
export const SHADOW_NORMAL_BIAS_TEXEL_FACTOR = 1
/** Floor/ceiling of the derived `normalBias`. */
export const SHADOW_NORMAL_BIAS_MIN = 0.02
export const SHADOW_NORMAL_BIAS_MAX = 1.5

/** Nearest ortho shadow-camera depth for `shadowDistance`-driven coverage. */
export const SHADOW_CAMERA_NEAR_MIN = 0.1

/** Target texel world size used by {@link recommendedShadowDistance}. */
export const RECOMMENDED_TEXEL_WORLD_SIZE = 0.15

/** Raw (optional) directional shadow settings, i.e. `world.directionalLight`. */
export type DirectionalShadowSettingsInput =
  | Pick<DirectionalLightConfig, 'shadowDistance' | 'shadowMapSize'>
  | null
  | undefined

/** Fully resolved settings used by the loader and the per-frame shadow fit. */
export interface ResolvedDirectionalShadowSettings {
  /** Radius around the camera covered by the shadow map, in world units. */
  shadowDistance: number
  /** Shadow map edge length in texels (power of two). */
  shadowMapSize: number
}

/** Scene `userData` slot written by `loadWorld` for the per-frame fit. */
export const SHADOW_SETTINGS_USERDATA_KEY = 'directionalShadow'

/** Clamp a requested shadow map edge to a power of two inside `[min, max]`. */
export function resolveShadowMapSize(
  raw: number | undefined,
  opts?: { min?: number; max?: number },
): number {
  const lo = Math.min(opts?.min ?? SHADOW_MAP_SIZE_MIN, opts?.max ?? SHADOW_MAP_SIZE_MAX)
  const hi = Math.max(opts?.min ?? SHADOW_MAP_SIZE_MIN, opts?.max ?? SHADOW_MAP_SIZE_MAX)
  if (raw === undefined || !Number.isFinite(raw) || raw <= 0) {
    return Math.min(hi, Math.max(lo, DEFAULT_SHADOW_MAP_SIZE))
  }
  const clamped = Math.min(hi, Math.max(lo, raw))
  // Round to the nearest power of two (1000 -> 1024, 700 -> 512) and clamp once more, because a
  // non-power-of-two request can round outside the accepted range.
  const rounded = 2 ** Math.round(Math.log2(clamped))
  return Math.min(hi, Math.max(lo, rounded))
}

/** Clamp a requested coverage radius into `[SHADOW_DISTANCE_MIN, SHADOW_DISTANCE_MAX]`. */
export function resolveShadowDistance(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw) || raw <= 0) return DEFAULT_SHADOW_DISTANCE
  return Math.min(SHADOW_DISTANCE_MAX, Math.max(SHADOW_DISTANCE_MIN, raw))
}

/** Apply documented defaults and clamps to optional world settings. */
export function resolveDirectionalShadowSettings(
  config?: DirectionalShadowSettingsInput,
): ResolvedDirectionalShadowSettings {
  return {
    shadowDistance: resolveShadowDistance(config?.shadowDistance),
    shadowMapSize: resolveShadowMapSize(config?.shadowMapSize),
  }
}

/** Write the resolved settings where {@link syncDirectionalLightShadowFocusToCamera} reads them. */
export function writeDirectionalShadowSettings(
  scene: THREE.Scene,
  settings: ResolvedDirectionalShadowSettings,
): void {
  // `SceneUserData` (types/sceneUserData.ts) is shared with other subsystems, so this module owns
  // its own namespaced slot instead of widening that interface.
  const slot = scene.userData as unknown as Record<string, unknown>
  slot[SHADOW_SETTINGS_USERDATA_KEY] = {
    shadowDistance: settings.shadowDistance,
    shadowMapSize: settings.shadowMapSize,
  }
}

/**
 * Settings for the per-frame fit, written into `out` so the frame loop stays allocation-free.
 * Precedence:
 * 1. the live world document on the scene (`world.directionalLight`, read back after a reload),
 * 2. the snapshot the loader wrote ({@link SHADOW_SETTINGS_USERDATA_KEY}),
 * 3. documented defaults.
 */
export function readDirectionalShadowSettingsInto(
  scene: THREE.Scene,
  out: ResolvedDirectionalShadowSettings,
): ResolvedDirectionalShadowSettings {
  const stored = (scene.userData as unknown as Record<string, unknown>)[SHADOW_SETTINGS_USERDATA_KEY] as
    | Partial<ResolvedDirectionalShadowSettings>
    | undefined
  const live = getSceneUserData(scene).world?.world.directionalLight
  out.shadowDistance = resolveShadowDistance(live?.shadowDistance ?? stored?.shadowDistance)
  out.shadowMapSize = resolveShadowMapSize(live?.shadowMapSize ?? stored?.shadowMapSize)
  return out
}

/** Allocating variant of {@link readDirectionalShadowSettingsInto}. */
export function readDirectionalShadowSettings(scene: THREE.Scene): ResolvedDirectionalShadowSettings {
  return readDirectionalShadowSettingsInto(scene, {
    shadowDistance: DEFAULT_SHADOW_DISTANCE,
    shadowMapSize: DEFAULT_SHADOW_MAP_SIZE,
  })
}

const _direction: Vec3 = [1, 2, 1]

/**
 * Sun direction used for the shadow fit, written into `out`: the world's
 * `directionalLight.direction`, else the loader's fallback `[1, 2, 1]`. Deliberately not normalised
 * — the offset distance is applied to this vector directly (`loadWorld` places the light at
 * `focus + direction * 50`).
 */
export function readDirectionalLightDirectionInto(scene: THREE.Scene, out: Vec3): Vec3 {
  const dir = getSceneUserData(scene).world?.world.directionalLight?.direction
  out[0] = dir?.[0] ?? 1
  out[1] = dir?.[1] ?? 2
  out[2] = dir?.[2] ?? 1
  return out
}

/** Allocating variant of {@link readDirectionalLightDirectionInto}. */
export function readDirectionalLightDirection(scene: THREE.Scene): Vec3 {
  return readDirectionalLightDirectionInto(scene, [1, 2, 1])
}

/**
 * Ortho half-extent for a viewer-anchored shadow map: `shadowDistance` plus the
 * {@link SHADOW_EXTENT_MARGIN_FRACTION} margin.
 */
export function shadowCameraExtentForDistance(
  shadowDistance: number,
  opts?: { marginFraction?: number },
): number {
  const distance = resolveShadowDistance(shadowDistance)
  const margin = opts?.marginFraction ?? SHADOW_EXTENT_MARGIN_FRACTION
  return distance * (1 + Math.max(0, margin))
}

/** World size of one shadow-map texel (edge length and spacing of the projected grid). */
export function computeShadowTexelWorldSize(extent: number, mapSize: number): number {
  if (!Number.isFinite(extent) || extent <= 0) return 0
  if (!Number.isFinite(mapSize) || mapSize <= 0) return 0
  return (2 * extent) / Math.floor(mapSize)
}

/**
 * Static analysis for docs/diagnostics: the largest `shadowDistance` that keeps texels at or below
 * `targetTexelWorldSize` on a `mapSize`-square map.
 *
 * `worldHalfExtent` (e.g. the half-extent of the largest ground plane) only *caps* the result — a
 * small world does not need to cover 70 m of empty space. The coverage radius never grows with world
 * size, which is the whole point of the viewer-anchored model.
 *
 * With the defaults (1024², 0.15 m texels) this returns ~69.8, i.e. {@link DEFAULT_SHADOW_DISTANCE}.
 */
export function recommendedShadowDistance(
  worldHalfExtent?: number | null,
  opts?: { mapSize?: number; targetTexelWorldSize?: number; marginFraction?: number },
): number {
  const mapSize = resolveShadowMapSize(opts?.mapSize)
  const target = opts?.targetTexelWorldSize ?? RECOMMENDED_TEXEL_WORLD_SIZE
  const margin = 1 + Math.max(0, opts?.marginFraction ?? SHADOW_EXTENT_MARGIN_FRACTION)
  const budget = (Math.max(target, 1e-6) * mapSize) / (2 * margin)
  const capped =
    worldHalfExtent != null && Number.isFinite(worldHalfExtent) && worldHalfExtent > 0
      ? Math.min(budget, worldHalfExtent)
      : budget
  return resolveShadowDistance(capped)
}

// -------------------------------------------------------------------------------------------------
// Light-space snapping
// -------------------------------------------------------------------------------------------------

const _axesMatrix = new THREE.Matrix4()
const _axesEye = new THREE.Vector3()
const _axesOrigin = new THREE.Vector3()
const _axesUp = new THREE.Vector3(0, 1, 0)

/**
 * Light-space basis (`right` = shadow-map X, `up` = shadow-map Y) that three.js builds for the
 * directional shadow camera. Derived with `Matrix4.lookAt` from the direction alone, which mirrors
 * `Object3D.lookAt` (including the degenerate near-vertical sun case), so the snap below lines up
 * with the matrix `DirectionalLightShadow.updateMatrices` produces at render time.
 */
export function shadowLightSpaceAxes(
  direction: Vec3,
  outRight: THREE.Vector3,
  outUp: THREE.Vector3,
): void {
  _axesEye.set(direction[0], direction[1], direction[2])
  if (_axesEye.lengthSq() === 0) _axesEye.set(1, 2, 1)
  _axesEye.multiplyScalar(DIRECTIONAL_LIGHT_OFFSET_DISTANCE)
  _axesOrigin.set(0, 0, 0)
  _axesMatrix.lookAt(_axesEye, _axesOrigin, _axesUp)
  outRight.setFromMatrixColumn(_axesMatrix, 0)
  outUp.setFromMatrixColumn(_axesMatrix, 1)
}

/** Translation of the shadow box in light space, clamped to `± half a texel`. */
export interface ShadowTexelSnapOffset {
  /** Light-space X offset in world units, in `[-texel/2, texel/2]`. */
  x: number
  /** Light-space Y offset in world units, in `[-texel/2, texel/2]`. */
  y: number
}

const _snapRight = new THREE.Vector3()
const _snapUp = new THREE.Vector3()

/**
 * Quantises the focus point to the shadow-map texel grid and returns the light-space offset that
 * has to be applied to the ortho window to keep texels aligned with the world.
 *
 * The grid is anchored at world origin in light space (`dot(focus, right)` multiples of one texel),
 * so a fixed world point keeps the same texel index while the camera drifts by less than a texel —
 * this is what stops shadow edges from shimmering as the viewer moves.
 */
export function computeShadowTexelSnapOffsetInto(
  out: ShadowTexelSnapOffset,
  focus: { x: number; y: number; z: number },
  direction: Vec3,
  extent: number,
  mapSize: number,
): void {
  const texel = computeShadowTexelWorldSize(extent, mapSize)
  if (!(texel > 0) || !Number.isFinite(texel)) {
    out.x = 0
    out.y = 0
    return
  }
  shadowLightSpaceAxes(direction, _snapRight, _snapUp)
  const u = focus.x * _snapRight.x + focus.y * _snapRight.y + focus.z * _snapRight.z
  const v = focus.x * _snapUp.x + focus.y * _snapUp.y + focus.z * _snapUp.z
  out.x = Math.round(u / texel) * texel - u
  out.y = Math.round(v / texel) * texel - v
}

/** Allocating variant of {@link computeShadowTexelSnapOffsetInto} (tests, diagnostics). */
export function computeShadowTexelSnapOffset(
  focus: { x: number; y: number; z: number },
  direction: Vec3,
  extent: number,
  mapSize: number,
): ShadowTexelSnapOffset {
  const out: ShadowTexelSnapOffset = { x: 0, y: 0 }
  computeShadowTexelSnapOffsetInto(out, focus, direction, extent, mapSize)
  return out
}

// -------------------------------------------------------------------------------------------------
// Load-time / per-frame application
// -------------------------------------------------------------------------------------------------

/** Ortho near/far of the directional shadow camera. */
export interface ShadowCameraDepthRange {
  near: number
  far: number
}

const _depthRange: ShadowCameraDepthRange = { near: SHADOW_CAMERA_NEAR_MIN, far: 1 }

/**
 * Ortho near/far for a light placed `DIRECTIONAL_LIGHT_OFFSET_DISTANCE` along `direction`, written
 * into `out`: the light sits `|direction| * 50` away from the focus along its own view axis, so the
 * depth range has to reach `2 x extent` on either side of that distance to keep every caster inside
 * the box (and the box is `extent` in every lateral direction).
 */
export function shadowCameraDepthRangeInto(
  out: ShadowCameraDepthRange,
  direction: Vec3,
  extent: number,
  opts?: { offsetDistance?: number },
): ShadowCameraDepthRange {
  const offsetDistance = opts?.offsetDistance ?? DIRECTIONAL_LIGHT_OFFSET_DISTANCE
  const length = Math.hypot(direction[0], direction[1], direction[2]) || 1
  const lightDistance = length * offsetDistance
  const reach = Math.max(0, extent) * 2
  out.near = Math.max(SHADOW_CAMERA_NEAR_MIN, lightDistance - reach)
  out.far = lightDistance + reach
  return out
}

/** Allocating variant of {@link shadowCameraDepthRangeInto}. */
export function shadowCameraDepthRange(
  direction: Vec3,
  extent: number,
  opts?: { offsetDistance?: number },
): ShadowCameraDepthRange {
  return shadowCameraDepthRangeInto({ near: SHADOW_CAMERA_NEAR_MIN, far: 1 }, direction, extent, opts)
}

/**
 * Last map size this module *asked* the light for. Compared instead of `shadow.mapSize`, because
 * three.js clamps `shadow.mapSize` down to the GPU's `maxTextureSize` inside `WebGLShadowMap`; reading
 * the clamped value back would look like a change on every frame and thrash the render target.
 */
const _appliedMapSizes = new WeakMap<THREE.LightShadow, number>()

/**
 * Applies map size, bias/normalBias and the ortho depth range for `settings`; returns the ortho
 * half-extent that {@link syncDirectionalLightShadowFocusToCamera} then positions and snaps.
 *
 * Idempotent and allocation-free: the loader calls it once at load, the per-frame fit calls it again
 * so a reload and a resize can never disagree. `light.position` / `light.target` are left alone.
 */
export function applyDirectionalShadowCameraSettings(
  light: THREE.DirectionalLight,
  direction: Vec3,
  settings: ResolvedDirectionalShadowSettings,
): number {
  const extent = shadowCameraExtentForDistance(settings.shadowDistance)
  const mapSize = resolveShadowMapSize(settings.shadowMapSize)
  const shadow = light.shadow

  if (_appliedMapSizes.get(shadow) !== mapSize) {
    _appliedMapSizes.set(shadow, mapSize)
    shadow.mapSize.set(mapSize, mapSize)
    // three.js only allocates the render target when `shadow.map === null`; drop it so a changed
    // map size takes effect on the next shadow pass instead of keeping the old (leaked) target.
    if (shadow.map) {
      shadow.map.dispose()
      shadow.map = null
    }
  }

  const texelWorldSize = computeShadowTexelWorldSize(extent, mapSize)
  shadow.bias = DEFAULT_SHADOW_BIAS
  shadow.normalBias = Math.min(
    SHADOW_NORMAL_BIAS_MAX,
    Math.max(SHADOW_NORMAL_BIAS_MIN, texelWorldSize * SHADOW_NORMAL_BIAS_TEXEL_FACTOR),
  )

  shadowCameraDepthRangeInto(_depthRange, direction, extent)
  shadow.camera.near = _depthRange.near
  shadow.camera.far = _depthRange.far
  return extent
}

// -------------------------------------------------------------------------------------------------
// Distance-based caster exclusion
// -------------------------------------------------------------------------------------------------

/**
 * Band fraction used by the caster cut-off. Never below {@link SHADOW_EXTENT_MARGIN_FRACTION}: the
 * cut-off must sit outside the shadow frustum, otherwise a caster that is still visible in the map
 * would stop casting and its shadow would pop.
 */
export function clampShadowCasterBandFraction(raw?: number): number {
  if (raw === undefined || !Number.isFinite(raw)) return SHADOW_CASTER_BAND_FRACTION
  return Math.min(SHADOW_CASTER_BAND_FRACTION_MAX, Math.max(SHADOW_EXTENT_MARGIN_FRACTION, raw))
}

/**
 * Distance from the shadow focus at which casters stop casting:
 * `shadowDistance * (1 + bandFraction)`, i.e. 1.2 x `shadowDistance` by default.
 */
export function shadowCasterExclusionDistance(shadowDistance: number, bandFraction?: number): number {
  return resolveShadowDistance(shadowDistance) * (1 + clampShadowCasterBandFraction(bandFraction))
}

/**
 * Soft falloff across the caster band: `1` up to `shadowDistance`, linear to `0` at
 * {@link shadowCasterExclusionDistance}. A renderer path that can fade a caster (material or custom
 * depth pass) can multiply by this instead of using the boolean cut-off.
 */
export function shadowCasterFadeAtDistance(
  distanceFromFocus: number,
  shadowDistance: number,
  opts?: { bandFraction?: number },
): number {
  if (!Number.isFinite(distanceFromFocus)) return 0
  const distance = resolveShadowDistance(shadowDistance)
  const exclusion = shadowCasterExclusionDistance(distance, opts?.bandFraction)
  if (distanceFromFocus <= distance) return 1
  if (distanceFromFocus >= exclusion) return 0
  return (exclusion - distanceFromFocus) / (exclusion - distance)
}

/**
 * Whether an entity should still cast into the directional shadow map, given the distance between
 * its world position and the shadow focus (the camera).
 *
 * Semantics: cast inside `shadowDistance`, keep casting through the soft band up to
 * `shadowDistance * (1 + 0.2)`, stop beyond. The band lives entirely outside the shadow frustum
 * (frustum half-extent is `1.1 x shadowDistance`, cut-off is `1.2 x`), so the flip only ever happens
 * for casters whose shadow was already clipped by the map — distant objects stop paying for the
 * shadow pass without anything visibly disappearing. Use {@link shadowCasterFadeAtDistance} when a
 * sub-shadow-distance fade is available.
 *
 * Intended call site (registry, not edited here): `src/runtime/renderItemRegistryMeshSync.ts`, right
 * next to the existing `updateMeshCastShadowFromWorldAabb(...)` call —
 *
 *     const settings = readDirectionalShadowSettings(scene) // read once per pass, not per item
 *     const castsNearby = shouldCastShadowAtDistance(
 *       distanceFromFocus,
 *       settings.shadowDistance,
 *     )
 *     child.castShadow = castsNearby && worldExtentCastsShadow // size threshold stays in updateMeshCastShadowFromWorldAabb
 *
 * where `distanceFromFocus` is `camera.position.distanceTo(meshWorldPosition)`. The
 * `MIN_WORLD_EXTENT_FOR_SHADOW_CAST` size threshold is untouched and still applies first.
 */
export function shouldCastShadowAtDistance(
  distanceFromFocus: number,
  shadowDistance: number,
  opts?: { bandFraction?: number },
): boolean {
  if (!Number.isFinite(distanceFromFocus)) return false
  return distanceFromFocus <= shadowCasterExclusionDistance(shadowDistance, opts?.bandFraction)
}

// -------------------------------------------------------------------------------------------------
// Legacy plane-based extent (kept for callers that still ask for it)
// -------------------------------------------------------------------------------------------------

/**
 * @deprecated Coverage is viewer-anchored now: use
 * {@link shadowCameraExtentForDistance} with `world.directionalLight.shadowDistance`. This
 * plane-based approximation still answers "how big was the old fixed box", which is only useful for
 * comparisons and diagnostics; nothing in the loader or frame loop bases coverage on it any more.
 *
 * Directional light shadows use an orthographic camera with `left/right/top/bottom`
 * defining the 2D extent in light-space. This approximation used the visual plane geometry's X/Z span.
 *
 * PlaneGeometry in `createPrimitive` is `PlaneGeometry(size * 2, size * 2)` where
 * `size = 100`, then the mesh is rotated to lie flat on the XZ (ground) plane. So:
 * - half-width along world X ~= 100 * abs(scale.x)
 * - half-width along world Z ~= 100 * abs(scale.y)  (because local Y maps to world Z)
 */
export function computeDirectionalShadowCameraExtent(
  entities: Entity[],
  opts?: {
    paddingMultiplier?: number
    minExtent?: number
  },
): number {
  const paddingMultiplier = opts?.paddingMultiplier ?? 1.1
  const minExtent = opts?.minExtent ?? 40

  let maxBound = 0

  for (const entity of entities) {
    if (entity.shape?.type !== 'plane') continue

    const [px, _py, pz] = entity.position ?? [0, 0, 0]
    const [sx, sy] = entity.scale ?? [1, 1, 1]

    const halfX = PLANE_GEOMETRY_SIZE * Math.abs(sx)
    const halfZ = PLANE_GEOMETRY_SIZE * Math.abs(sy)

    const boundX = Math.abs(px) + halfX
    const boundZ = Math.abs(pz) + halfZ
    const bound = Math.max(boundX, boundZ)

    if (bound > maxBound) maxBound = bound
  }

  const padded = maxBound * paddingMultiplier
  return Math.max(padded || 0, minExtent)
}

// -------------------------------------------------------------------------------------------------
// Per-frame fit
// -------------------------------------------------------------------------------------------------

const _snapOffset: ShadowTexelSnapOffset = { x: 0, y: 0 }
const _resolvedSettings: ResolvedDirectionalShadowSettings = {
  shadowDistance: DEFAULT_SHADOW_DISTANCE,
  shadowMapSize: DEFAULT_SHADOW_MAP_SIZE,
}

/**
 * Keeps the directional shadow ortho frustum centred on the viewer. The light rays stay parallel in
 * world space (same offset vector as at origin — `light.position - light.target` never changes);
 * only the shadow map coverage moves, and it moves in whole-texel steps so edges do not shimmer.
 *
 * Reads its settings from scene userData (written by `loadWorld`): `shadowDistance` drives the ortho
 * half-extent, `shadowMapSize` the texel grid. Both default to the documented values when the scene
 * predates them, so the existing call site needs no change.
 */
export function syncDirectionalLightShadowFocusToCamera(
  scene: THREE.Scene,
  camera: THREE.Camera,
): void {
  const userData = getSceneUserData(scene)
  const dirLight = userData.directionalLight
  if (!dirLight) return

  const dir = readDirectionalLightDirectionInto(scene, _direction)
  const settings = readDirectionalShadowSettingsInto(scene, _resolvedSettings)
  const extent = applyDirectionalShadowCameraSettings(dirLight, dir, settings)

  const [dx, dy, dz] = dir
  const dist = DIRECTIONAL_LIGHT_OFFSET_DISTANCE
  const p = camera.position

  dirLight.target.position.set(p.x, p.y, p.z)
  dirLight.position.set(p.x + dx * dist, p.y + dy * dist, p.z + dz * dist)
  dirLight.target.updateMatrixWorld()

  // The focus sits on the shadow camera's own view axis, so its light-space coordinate is 0 on both
  // axes; shifting the ortho window by the texel-snapped remainder keeps the map grid world-aligned.
  computeShadowTexelSnapOffsetInto(_snapOffset, p, dir, extent, settings.shadowMapSize)
  const shadowCam = dirLight.shadow.camera
  shadowCam.left = -extent + _snapOffset.x
  shadowCam.right = extent + _snapOffset.x
  shadowCam.bottom = -extent + _snapOffset.y
  shadowCam.top = extent + _snapOffset.y
  shadowCam.updateProjectionMatrix()
}

/**
 * World-space half-extent threshold: meshes smaller than this skip `castShadow` to cut shadow-pass
 * cost (small props are rarely visible in the directional map). See `agent-context/performance-work.md` §11.
 */
export const MIN_WORLD_EXTENT_FOR_SHADOW_CAST = 0.3

/**
 * Sets `castShadow` from the mesh world AABB (max edge × 0.5). Planar entity shapes never cast.
 * Pass reusable `box` / `size` to avoid per-call allocation.
 *
 * Covers the *size* half of the caster decision only. The distance half lives in
 * {@link shouldCastShadowAtDistance} — combine both where the mesh pose is known each frame.
 */
export function updateMeshCastShadowFromWorldAabb(
  mesh: THREE.Mesh,
  isPlaneEntityShape: boolean,
  box: THREE.Box3,
  size: THREE.Vector3,
): void {
  if (isPlaneEntityShape) {
    mesh.castShadow = false
    return
  }
  box.setFromObject(mesh)
  box.getSize(size)
  const halfMax = 0.5 * Math.max(size.x, size.y, size.z)
  mesh.castShadow = Number.isFinite(halfMax) && halfMax >= MIN_WORLD_EXTENT_FOR_SHADOW_CAST
}
