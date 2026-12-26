/**
 * Pure LOD band selection: projected pixels in, level out.
 *
 * No THREE import, no allocation in the hot path. Every function takes flat
 * numbers (or a caller-owned input object reused per item) and returns a
 * number/boolean. This module decides *which* level an item should use; it
 * never builds geometry - see `src/loader/lodGeometryCache.ts` for the meshes
 * and `src/utils/meshSimplifier.ts` for the simplifier itself.
 *
 * Levels are pixel-based, not distance-based
 * -----------------------------------------
 * The caller feeds the projected pixel height of the item's bounding sphere
 * (`projectedPixelsForWorldSize` / `maxProjectedPixelsAcrossCameras` in
 * `src/utils/screenSpaceCulling.ts`), so a level always describes how much of
 * the screen the item covers rather than how many metres away it is.
 *
 * That is what makes the same bands valid at 720p and 4K: an item covering a
 * fifth of the viewport is `Near` on both, and the per-level swap happens at
 * the same *apparent* size. The world distance of a swap still moves with the
 * viewport, because `projectedPixelsForWorldSize` scales with
 * `viewportHeightPx`: on a 4K viewport the same item projects twice the pixels
 * at the same distance, so it earns its detailed mesh further away. That is
 * the intended behaviour - a 4K screen resolves detail out to twice the
 * distance - and it is exactly what a distance-based table gets wrong, handing
 * a 4K display the same coarse mesh for an item that now covers twice as many
 * pixels.
 *
 * Selection is per camera
 * -----------------------
 * A level is chosen for the camera that shows the item *nearest*, not for the
 * main camera. An object behind the player is still fully visible in the
 * rear-view mirror, and because projected pixels shrink monotonically with
 * distance, the nearest showing camera is also the one with the largest
 * projected size. Feed `maxProjectedPixelsAcrossCameras(...)` over the cameras
 * that actually render the item (main, rear-view, shadow) and the two
 * guarantees fall out together: detail follows the closest view, and one
 * camera that shows the item keeps it from being culled.
 *
 * That is also why there is no hidden state here. `currentLevel` is passed in
 * and returned; a caller that owns one level per render item owns all of the
 * state, and two cameras (or two frames) can never see each other's choice.
 *
 * Transitions are sticky
 * ----------------------
 * `lodBandsWithHysteresis` widens the band an item already satisfies and
 * narrows the one it does not, by `hysteresisFraction` of the band value. The
 * guarantee is the one `screenSpaceCulling.test.ts` proves for culling: an item
 * jittering around a band boundary keeps its level (one transition at most
 * when the jitter is wider than the band), while the same jitter without
 * hysteresis flips on most frames.
 */

/**
 * LOD levels, ordered from most to least detail.
 *
 * `Culled` is the last level because a sub-pixel item is the natural
 * continuation of the ladder rather than a separate concept. Callers that also
 * run `screenSpaceShouldCull` should cull first; both use the same 2 px floor,
 * so the two modules never disagree about "too small to draw".
 */
export const LodLevel = {
  Near: 0,
  Medium: 1,
  Far: 2,
  Impostor: 3,
  Culled: 4,
} as const

/** Union of the level ids: `0 | 1 | 2 | 3 | 4`. */
export type LodLevel = (typeof LodLevel)[keyof typeof LodLevel]

/** Number of levels, for fixed-size per-item arrays. */
export const LOD_LEVEL_COUNT = 5

/**
 * Lower pixel bound of each level, finest first; `LOD_BAND_PIXELS[level]` is
 * the smallest projected size that still earns that level. `Culled` has no
 * floor (it is everything below the last entry).
 *
 * Why these numbers, at a 1080 px viewport height:
 *
 * - `200 px` (~19% of the viewport height): silhouette *and* mid-scale shading
 *   read at this size; a 50% triangle cut is visible in the shading of a
 *   rounded or faceted surface, so nothing coarser may be shown while an item
 *   is this large.
 * - `60 px` (~5.6%): the silhouette still reads, but interior detail is a few
 *   pixels wide. 50% is free here, 80% starts to bite - so this is where the
 *   full mesh stops being worth its triangles.
 * - `18 px` (~1.7%): a 20% mesh and the full mesh land within roughly a pixel
 *   of each other over most of the shape, so the 20% mesh is free.
 * - `2 px`: the culling floor (`minPixels` 2 in `screenSpaceCulling`). The
 *   impostor band therefore spans everything that is still drawable: there is
 *   no size at which an item is neither impostor nor culled.
 *
 * Retune only with a measurement and a comment here explaining it. The
 * ordering (strictly decreasing) and `LOD_IMPOSTOR_MIN_PIXELS` matching the
 * culling floor are load-bearing; the absolute values are a look/performance
 * trade-off.
 */
export const LOD_NEAR_MIN_PIXELS = 200
export const LOD_MEDIUM_MIN_PIXELS = 60
export const LOD_FAR_MIN_PIXELS = 18
export const LOD_IMPOSTOR_MIN_PIXELS = 2

/** Per-level lower pixel bounds; index is a `LodLevel` id `0..3`. */
export const LOD_BAND_PIXELS: readonly number[] = [
  LOD_NEAR_MIN_PIXELS,
  LOD_MEDIUM_MIN_PIXELS,
  LOD_FAR_MIN_PIXELS,
  LOD_IMPOSTOR_MIN_PIXELS,
]

/**
 * Triangle fraction (of the source geometry) each level keeps.
 *
 * `1` is the untouched source geometry. `0.5` and `0.2` are the reductions the
 * bands above justify. `Impostor` and `Culled` are `0`: no simplified mesh is
 * built for them, the caller substitutes a billboard/mask or skips the draw.
 * Passing those fractions to the geometry cache is a no-op (it returns null),
 * which is deliberate - a 5% mesh of a 12-triangle fence is not worth the
 * upload.
 */
export const LOD_TARGET_REDUCTION_NEAR = 1
export const LOD_TARGET_REDUCTION_MEDIUM = 0.5
export const LOD_TARGET_REDUCTION_FAR = 0.2

/** Hysteresis fractions outside `[0, 0.9]` are clamped; see {@link lodBandsWithHysteresis}. */
const HYSTERESIS_MAX = 0.9

/**
 * Flat argument object for {@link selectLodLevel}; allocate once per render
 * item and overwrite the fields each frame. Nothing here is retained.
 */
export interface LodSelectionInput {
  /** Projected bounding-sphere height in pixels, from the nearest showing camera. */
  projectedPixels: number
  /**
   * Transition slack as a fraction of the band value (`0.15` = 15%). `0`
   * reproduces plain banding and will flicker at a boundary.
   */
  hysteresisFraction: number
  /** Level this item used last frame; keep it in the render item, not in this module. */
  currentLevel: LodLevel
}

/** Fraction of a band an item must cross before changing level. Clamped to `[0, 0.9]`. */
function clampHysteresisFraction(hysteresisFraction: number): number {
  if (!(hysteresisFraction > 0)) return 0
  return hysteresisFraction > HYSTERESIS_MAX ? HYSTERESIS_MAX : hysteresisFraction
}

/** Unknown or non-integer levels are treated as `Culled` so they can only improve. */
function sanitiseLevel(level: number): LodLevel {
  if (!Number.isInteger(level) || level < 0 || level >= LOD_LEVEL_COUNT) return LodLevel.Culled
  return level as LodLevel
}

/**
 * Lowest projected size still in `level`, i.e. the floor of the band that
 * level owns. `Culled` has no floor and reads `0`, which makes every band look
 * "finer" than the current level - the conservative direction: a culled item
 * may come back as soon as it clears a band with hysteresis slack.
 */
function lodBandFloorPixels(level: LodLevel): number {
  const floor = LOD_BAND_PIXELS[level]
  return floor !== undefined && floor > 0 ? floor : 0
}

/**
 * Effective boundary in pixels for a band, given where the item currently is.
 *
 * A band is a lower bound: an item at or above it earns that level or better.
 * To *move down* a level the size must fall below the band by `fraction`, and
 * to *move up* it must exceed the band by `fraction`:
 *
 * - item currently at or above this band (`lodBandFloorPixels(currentLevel) >=
 *   bandPixels`) - it is leaving the finer side, so the boundary is pulled in
 *   to `band * (1 - fraction)`;
 * - item currently below this band - it is climbing from the coarser side, so
 *   the boundary is pushed out to `band * (1 + fraction)`.
 *
 * Both adjustments are relative to the band, so the guarantee is symmetric and
 * the same in relative screen size at every band. `fraction` is clamped to
 * `[0, 0.9]`; a non-positive or NaN `bandPixels` reads `0` (never clears).
 *
 * The caller pattern is `if (projectedPixels >= threshold) useLevel(band)`.
 */
export function lodBandsWithHysteresis(
  bandPixels: number,
  currentLevel: LodLevel,
  hysteresisFraction: number,
): number {
  const band = bandPixels > 0 ? bandPixels : 0
  const fraction = clampHysteresisFraction(hysteresisFraction)
  const atOrAboveBand = lodBandFloorPixels(currentLevel) >= band
  return atOrAboveBand ? band * (1 - fraction) : band * (1 + fraction)
}

/**
 * Which level should this item use this frame?
 *
 * Walks the bands finest first and returns the first one the item clears, using
 * each band's hysteretic boundary (see {@link lodBandsWithHysteresis}), so the
 * result is sticky with respect to `currentLevel`:
 *
 * - a `Near` item stays `Near` until it drops below `Near * (1 - fraction)`;
 * - an item already demoted to `Medium` only returns to `Near` above
 *   `Near * (1 + fraction)`;
 * - a large change in size still moves several levels at once (a teleport or a
 *   cut should not take three frames to settle).
 *
 * No allocation, no state, no camera work: the caller resolves
 * `projectedPixels` for the nearest camera that shows the item. Non-finite or
 * negative sizes read as `Culled`, and an invalid `currentLevel` is treated as
 * `Culled` so a corrupt value can never pin an item at full detail.
 */
export function selectLodLevel(input: LodSelectionInput): LodLevel {
  const pixels = input.projectedPixels
  const fraction = clampHysteresisFraction(input.hysteresisFraction)
  const currentLevel = sanitiseLevel(input.currentLevel)

  for (let level = 0; level < LOD_BAND_PIXELS.length; level++) {
    const band = LOD_BAND_PIXELS[level]!
    if (pixels >= lodBandsWithHysteresis(band, currentLevel, fraction)) {
      return level as LodLevel
    }
  }
  return LodLevel.Culled
}

/** Triangle fraction a level keeps; see {@link LOD_TARGET_REDUCTION_MEDIUM}. */
export function lodTargetReduction(level: LodLevel): number {
  switch (level) {
    case LodLevel.Near:
      return LOD_TARGET_REDUCTION_NEAR
    case LodLevel.Medium:
      return LOD_TARGET_REDUCTION_MEDIUM
    case LodLevel.Far:
      return LOD_TARGET_REDUCTION_FAR
    default:
      // Impostor and Culled build no simplified mesh: the caller substitutes an
      // impostor or skips the draw entirely.
      return 0
  }
}

/**
 * Should this level be drawn as an impostor (billboard/mask) instead of a mesh?
 *
 * `silhouetteMatters` is a caller-supplied per-entity hint, not something this
 * module can infer from pixels: thin and linear shapes whose silhouette is
 * nearly all of what is on screen - fences, railings, lattice walls, wires,
 * sign posts - lose their identity at impostor size, so they keep the `Far`
 * mesh instead. Setting the hint on those entities costs nothing for the rest
 * of the scene, and such shapes are usually cheap (few triangles), which is why
 * keeping `Far` for them does not defeat the purpose.
 *
 * Only `Impostor` is affected. `Culled` is left alone: an item below the
 * culling floor is not drawable at all, silhouette or not.
 */
export function shouldUseImpostor(level: LodLevel, silhouetteMatters: boolean): boolean {
  return level === LodLevel.Impostor && !silhouetteMatters
}

/** Human-readable level id, for stats overlays and log lines only. */
export function lodLevelName(level: LodLevel): string {
  switch (level) {
    case LodLevel.Near:
      return 'near'
    case LodLevel.Medium:
      return 'medium'
    case LodLevel.Far:
      return 'far'
    case LodLevel.Impostor:
      return 'impostor'
    default:
      return 'culled'
  }
}
