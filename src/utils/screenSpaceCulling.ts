/**
 * Pure screen-space culling maths: pixels, not size/distance ratios.
 *
 * No THREE import, no allocation in the hot path. Every function takes flat
 * numbers (or a caller-owned object) and returns a number/boolean; the only
 * object writes go into caller-supplied sinks.
 *
 * Sizes are bounding-sphere diameters and distances are measured to the sphere
 * surface, so an object whose centre is behind the camera but whose body covers
 * it still reads as large. Cameras are supplied by the caller: pass only the
 * ones that actually render the item (main, rear-view, shadow). Culling uses
 * the largest appearance across those cameras, so one camera showing the item
 * keeps it.
 */

const EPSILON = 1e-6
const FOV_MIN_RAD = 1e-6
const FOV_MAX_RAD = Math.PI - 1e-6
const TAN_HALF_FOV_MIN = Math.tan(FOV_MIN_RAD * 0.5)
const TAN_HALF_FOV_MAX = Math.tan(FOV_MAX_RAD * 0.5)

/** Structural 3-vector; `THREE.Vector3` satisfies it. */
export interface CullingPoint {
  readonly x: number
  readonly y: number
  readonly z: number
}

/** One camera that renders the item, flattened so no vector lookups are needed. */
export interface CullingCamera {
  readonly positionX: number
  readonly positionY: number
  readonly positionZ: number
  readonly fovRadians: number
  readonly viewportHeightPx: number
  /** Optional surface-distance limit for cameras with a shorter draw range. */
  readonly maxDistance?: number
}

/** Caller-owned scalar sink for callers that want the result without a return value. */
export interface ScalarSink {
  value: number
}

/** Flat argument object for {@link screenSpaceShouldCull}; allocate once, reuse per item. */
export interface ScreenSpaceCullingInput {
  centreX: number
  centreY: number
  centreZ: number
  boundingRadius: number
  cameras: readonly CullingCamera[]
  maxDistance: number
  minPixels: number
  hysteresisFraction: number
  currentlyCulled: boolean
}

/** Clamped `tan(fov/2)`; degenerate or NaN fov narrows towards visible, never towards culling. */
function tanHalfFovClamped(fovRadians: number): number {
  if (!(fovRadians >= FOV_MIN_RAD)) return TAN_HALF_FOV_MIN
  if (fovRadians >= FOV_MAX_RAD) return TAN_HALF_FOV_MAX
  return Math.tan(fovRadians * 0.5)
}

/**
 * Screen height in pixels that `worldSize` covers at `distance`:
 * `worldSize * (viewportHeightPx / 2) / (max(distance, EPSILON) * tan(fov / 2))`.
 *
 * Non-positive size or viewport yields 0 (nothing drawn); NaN yields 0. Never
 * returns NaN or Infinity.
 */
export function projectedPixelsForWorldSize(
  worldSize: number,
  distance: number,
  viewportHeightPx: number,
  fovRadians: number,
): number {
  if (!(worldSize > 0) || !(viewportHeightPx > 0)) return 0
  const d = distance > EPSILON ? distance : EPSILON
  return (worldSize * (viewportHeightPx * 0.5)) / (d * tanHalfFovClamped(fovRadians))
}

/**
 * Distance from a camera to the bounding-sphere surface, clamped at 0.
 *
 * A camera inside the sphere reads 0, so huge or camera-engulfing objects are
 * never culled by size. NaN inputs read 0.
 */
export function surfaceDistanceFromCamera(
  centre: CullingPoint,
  cameraPosition: CullingPoint,
  boundingRadius: number,
): number {
  const dx = centre.x - cameraPosition.x
  const dy = centre.y - cameraPosition.y
  const dz = centre.z - cameraPosition.z
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
  const radius = boundingRadius > 0 ? boundingRadius : 0
  const surface = distance - radius
  return surface > 0 ? surface : 0
}

/**
 * Extreme projected pixel size of the bounding sphere over every supplied
 * camera. `wantMax = false` gives the smallest appearance (something is on
 * screen, but tiny), `wantMax = true` the largest.
 *
 * No cameras yields 0; the cull predicate handles that case explicitly.
 */
function projectedPixelsExtreme(
  centreX: number,
  centreY: number,
  centreZ: number,
  boundingRadius: number,
  cameras: readonly CullingCamera[],
  wantMax: boolean,
): number {
  const radius = boundingRadius > 0 ? boundingRadius : 0
  const diameter = radius + radius
  if (cameras.length === 0) return 0

  let extreme = wantMax ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY
  for (let i = 0; i < cameras.length; i++) {
    const cam = cameras[i]
    const dx = centreX - cam.positionX
    const dy = centreY - cam.positionY
    const dz = centreZ - cam.positionZ
    const surface = Math.sqrt(dx * dx + dy * dy + dz * dz) - radius
    if (cam.maxDistance !== undefined && surface > cam.maxDistance) {
      if (!wantMax) extreme = 0
      continue
    }
    const px = projectedPixelsForWorldSize(
      diameter,
      surface > 0 ? surface : 0,
      cam.viewportHeightPx,
      cam.fovRadians,
    )
    if (wantMax ? px > extreme : px < extreme) extreme = px
  }
  return Number.isFinite(extreme) ? extreme : 0
}

/** Smallest projected pixel size over every supplied camera (0 when there are none). */
export function minProjectedPixelsAcrossCameras(
  centreX: number,
  centreY: number,
  centreZ: number,
  boundingRadius: number,
  cameras: readonly CullingCamera[],
  out?: ScalarSink,
): number {
  const px = projectedPixelsExtreme(centreX, centreY, centreZ, boundingRadius, cameras, false)
  if (out) out.value = px
  return px
}

/**
 * Largest projected pixel size over every supplied camera (0 when there are
 * none). This is the metric culling needs: an item may only be culled when it
 * is below the pixel threshold on *every* camera, i.e. when even its best
 * appearance is sub-threshold.
 */
export function maxProjectedPixelsAcrossCameras(
  centreX: number,
  centreY: number,
  centreZ: number,
  boundingRadius: number,
  cameras: readonly CullingCamera[],
  out?: ScalarSink,
): number {
  const px = projectedPixelsExtreme(centreX, centreY, centreZ, boundingRadius, cameras, true)
  if (out) out.value = px
  return px
}

/**
 * Should this item be culled this frame?
 *
 * 1. Hard cap: cull when the nearest bounding-sphere surface is beyond
 *    `maxDistance`, exempt when the sphere engulfs any active camera.
 * 2. Size: otherwise cull only when every active camera projects the sphere
 *    below the pixel threshold, so one camera showing it keeps it.
 * 3. Hysteresis: the threshold is widened for items already culled and
 *    narrowed for items already visible, so the flag does not chatter at the
 *    boundary. No state lives here; the caller passes `currentlyCulled`.
 *
 * `minPixels <= 0` disables the size rule. No cameras means keep (an item that
 * no camera renders must not be mutated away). Cameras with a non-positive
 * viewport project 0 px, which culls; callers should not cull against a
 * zero-height canvas.
 */
export function screenSpaceShouldCull(input: ScreenSpaceCullingInput): boolean {
  const cameras = input.cameras
  const count = cameras.length
  if (count === 0) return false

  const radius = input.boundingRadius > 0 ? input.boundingRadius : 0
  const maxDistance = input.maxDistance

  let minSurface = Number.POSITIVE_INFINITY
  let maxPx = Number.NEGATIVE_INFINITY
  let surroundsCamera = false

  for (let i = 0; i < count; i++) {
    const cam = cameras[i]
    const dx = input.centreX - cam.positionX
    const dy = input.centreY - cam.positionY
    const dz = input.centreZ - cam.positionZ
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (radius > distance) surroundsCamera = true

    let surface = distance - radius
    if (!(surface > 0)) surface = 0
    if (cameras[i].maxDistance !== undefined && surface > cameras[i].maxDistance!) continue
    if (surface < minSurface) minSurface = surface

    const px = projectedPixelsForWorldSize(radius + radius, surface, cam.viewportHeightPx, cam.fovRadians)
    if (px > maxPx) maxPx = px
  }

  if (!surroundsCamera && minSurface > maxDistance) return true

  if (!(input.minPixels > 0)) return false

  const hysteresis = input.hysteresisFraction > 0 ? input.hysteresisFraction : 0
  const threshold = input.currentlyCulled
    ? input.minPixels * (1 + hysteresis)
    : input.minPixels * (1 - hysteresis)

  return maxPx < threshold
}

/**
 * Pixel threshold equivalent to the legacy `minSizeDistanceRatio` boundary, so
 * worlds authored against the ratio keep their look:
 *
 * `minSizeDistanceRatio * (viewportHeightPx / 2) / tan(fov / 2)`
 *
 * The legacy rule is `worldSize / distance < ratio`; substituting
 * `distance = distanceToSurface` is the only behavioural change.
 */
export function minPixelsForLegacyRatio(
  minSizeDistanceRatio: number,
  viewportHeightPx: number,
  fovRadians: number,
): number {
  if (!(minSizeDistanceRatio > 0) || !(viewportHeightPx > 0)) return 0
  return (minSizeDistanceRatio * (viewportHeightPx * 0.5)) / tanHalfFovClamped(fovRadians)
}
