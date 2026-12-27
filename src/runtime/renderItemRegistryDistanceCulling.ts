import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { DistanceCullingSettings, ResolvedDistanceCullingSettings } from '@/types/world'
import { DEFAULT_HYSTERESIS_FRACTION, DEFAULT_MIN_SCREEN_PIXELS } from '@/types/world'
import {
  minPixelsForLegacyRatio,
  screenSpaceShouldCull,
  type CullingCamera,
  type CullingPoint,
  type ScreenSpaceCullingInput,
} from '@/utils/screenSpaceCulling'
import type { RenderItem } from './renderItem'
import type { RenderStats } from './renderStats'
import type { InstanceBatchManager } from './instanceBatches'

/** Previous frame's `sleepCulled` flag (registry-owned; mutated by these passes). */
export type DistanceCullingSleepToggleState = {
  lastSleepCulled: boolean | undefined
}

/**
 * Per-frame view shared by every camera descriptor of one frame.
 *
 * The pass needs the CSS viewport height twice: as the guard for "cannot measure pixels this frame"
 * (a zero-height canvas must not hide anything) and to convert a legacy `minSizeDistanceRatio` to
 * pixels, which needs the main camera's vertical FOV as well.
 */
export interface CullingViewContext {
  /** Canvas height in **CSS** pixels (`domElement.clientHeight`), never the drawing buffer. */
  viewportHeightPx: number
  /** Vertical field of view of the main camera in radians (`degToRad(camera.fov)`). */
  fovRadians: number
}

/**
 * Reference view for the view-less call shape ({@link applyDistanceCullingPass} without camera
 * descriptors): 1080 CSS pixels tall at 55 deg vertical FOV, the view the pixel rule is tuned
 * against and the one `agent-context/perf-render-baseline.md` reports at.
 *
 * Production callers always pass real camera descriptors; this exists so the benchmark harness and
 * `SimulationFramePort` adapters (which only know a camera position) still exercise the real rule
 * instead of silently falling back to the old ratio.
 */
export const LEGACY_CALL_VIEWPORT_HEIGHT_PX = 1080

/** Vertical FOV in radians of {@link LEGACY_CALL_VIEWPORT_HEIGHT_PX}'s reference view (55 deg). */
export const LEGACY_CALL_VERTICAL_FOV_RAD = (55 * Math.PI) / 180

/** Mutable copy of a camera descriptor, so one instance can be re-filled every frame. */
type MutableCullingCamera = { -readonly [K in keyof CullingCamera]: CullingCamera[K] }

/** Reused argument object for the pure predicate (one per module, no per-item allocation). */
const _cullingInput: ScreenSpaceCullingInput = {
  centreX: 0,
  centreY: 0,
  centreZ: 0,
  boundingRadius: 0,
  cameras: [],
  maxDistance: 0,
  minPixels: 0,
  hysteresisFraction: 0,
  currentlyCulled: false,
}

/** Mobile rendering has a shorter range and a larger minimum projected size. */
export const MOBILE_RENDER_MAX_DISTANCE_M = 160
export const MOBILE_RENDER_MIN_SCREEN_PIXELS = 8
const _mobileCullingInput: ScreenSpaceCullingInput = {
  centreX: 0,
  centreY: 0,
  centreZ: 0,
  boundingRadius: 0,
  cameras: [],
  maxDistance: MOBILE_RENDER_MAX_DISTANCE_M,
  minPixels: MOBILE_RENDER_MIN_SCREEN_PIXELS,
  hysteresisFraction: 0.2,
  currentlyCulled: false,
}

const _legacyView: CullingViewContext = {
  viewportHeightPx: LEGACY_CALL_VIEWPORT_HEIGHT_PX,
  fovRadians: LEGACY_CALL_VERTICAL_FOV_RAD,
}

const _legacyCamera: MutableCullingCamera = {
  positionX: 0,
  positionY: 0,
  positionZ: 0,
  fovRadians: LEGACY_CALL_VERTICAL_FOV_RAD,
  viewportHeightPx: LEGACY_CALL_VIEWPORT_HEIGHT_PX,
}

const _legacyCameras: MutableCullingCamera[] = [_legacyCamera]

const _legacySettings: ResolvedDistanceCullingSettings = {
  maxDistance: 0,
  sleepCulled: false,
  minScreenPixels: DEFAULT_MIN_SCREEN_PIXELS,
  legacyMinSizeDistanceRatio: null,
  hysteresisFraction: DEFAULT_HYSTERESIS_FRACTION,
}

/**
 * Absolute pixel threshold for this frame: the resolved pixel value, or the legacy ratio converted
 * with the frame's viewport height + main-camera FOV, or the engine default.
 */
export function resolveMinScreenPixels(
  settings: ResolvedDistanceCullingSettings,
  view: CullingViewContext,
): number {
  if (settings.minScreenPixels !== null) return settings.minScreenPixels
  const ratio = settings.legacyMinSizeDistanceRatio
  if (ratio !== null) {
    return minPixelsForLegacyRatio(ratio, view.viewportHeightPx, view.fovRadians)
  }
  return DEFAULT_MIN_SCREEN_PIXELS
}

/**
 * One frame of culling over `items`: projected-size visibility, optional physics sleep (`sleepCulled`)
 * and script-skip registration, with counters written into `stats`.
 *
 * Call shape with real cameras (the scene frame loop):
 * `(items, cameras, settings, view, physicsWorld, culledSleepingForScripts, sleepToggle, stats?, instanceBatches?)`
 *
 * The deprecated view-less shape `(items, cameraPosition, settings, physicsWorld, set, sleepToggle)`
 * stays supported for the benchmark harness and `SimulationFramePort` adapters, which only have a
 * camera position: it assumes the {@link LEGACY_CALL_VIEWPORT_HEIGHT_PX} reference view and the
 * engine pixel default (it cannot tell an authored ratio from `DEFAULT_DISTANCE_CULLING`, so the
 * ratio conversion lives in `resolveDistanceCullingSettings` instead).
 *
 * **Batched items.** An item drawn by an `InstancedMesh` has no own draw, so its culling result is
 * written as a zero-scale instance row (`setInstanceVisible`) instead of `mesh.visible`. The own mesh
 * stays hidden while batched - writing `mesh.visible` there would record the cull state as the
 * entity's *authored* visibility, and the next promotion would restore a hidden mesh.
 */
export function applyDistanceCullingPass(
  items: Iterable<RenderItem>,
  cameras: readonly CullingCamera[],
  settings: ResolvedDistanceCullingSettings,
  view: CullingViewContext,
  physicsWorld: PhysicsWorld | null,
  culledSleepingForScripts: Set<string>,
  sleepToggle: DistanceCullingSleepToggleState,
  stats?: RenderStats,
  instanceBatches?: InstanceBatchManager | null,
  mobilePerformance?: boolean,
): void
/** @deprecated View-less call shape; pass camera descriptors instead (see above). */
export function applyDistanceCullingPass(
  items: Iterable<RenderItem>,
  cameraPosition: CullingPoint,
  settings: DistanceCullingSettings,
  physicsWorld: PhysicsWorld | null,
  culledSleepingForScripts: Set<string>,
  sleepToggle: DistanceCullingSleepToggleState,
  stats?: RenderStats,
  instanceBatches?: InstanceBatchManager | null,
): void
export function applyDistanceCullingPass(
  items: Iterable<RenderItem>,
  camerasOrPosition: readonly CullingCamera[] | CullingPoint,
  settings: ResolvedDistanceCullingSettings | DistanceCullingSettings,
  viewOrPhysicsWorld: CullingViewContext | PhysicsWorld | null | undefined,
  physicsWorldOrSet: PhysicsWorld | null | Set<string>,
  setOrToggle: Set<string> | DistanceCullingSleepToggleState,
  toggleOrStats?: DistanceCullingSleepToggleState | RenderStats,
  // Positional slot 8 is `stats` for the camera-descriptor shape and `instanceBatches` for the
  // deprecated view-less one (which has one argument fewer before it).
  maybeStats?: RenderStats | InstanceBatchManager | null,
  instanceBatches?: InstanceBatchManager | null,
  mobilePerformance?: boolean,
): void {
  if (isCameraList(camerasOrPosition)) {
    runCullingPass(
      items,
      camerasOrPosition,
      settings as ResolvedDistanceCullingSettings,
      viewOrPhysicsWorld as CullingViewContext,
      physicsWorldOrSet as PhysicsWorld | null,
      setOrToggle as Set<string>,
      toggleOrStats as DistanceCullingSleepToggleState,
      maybeStats as RenderStats | undefined,
      instanceBatches,
      mobilePerformance,
    )
    return
  }

  const legacy = settings as DistanceCullingSettings
  _legacySettings.maxDistance = legacy.maxDistance
  _legacySettings.sleepCulled = legacy.sleepCulled === true
  _legacySettings.minScreenPixels = Number.isFinite(legacy.minScreenPixels)
    ? Math.max(0, legacy.minScreenPixels as number)
    : DEFAULT_MIN_SCREEN_PIXELS
  _legacySettings.legacyMinSizeDistanceRatio = null
  _legacySettings.hysteresisFraction = Number.isFinite(legacy.hysteresisFraction)
    ? Math.min(1, Math.max(0, legacy.hysteresisFraction as number))
    : DEFAULT_HYSTERESIS_FRACTION
  _legacyCamera.positionX = camerasOrPosition.x
  _legacyCamera.positionY = camerasOrPosition.y
  _legacyCamera.positionZ = camerasOrPosition.z

  runCullingPass(
    items,
    _legacyCameras,
    _legacySettings,
    _legacyView,
    viewOrPhysicsWorld as PhysicsWorld | null,
    physicsWorldOrSet as Set<string>,
    setOrToggle as DistanceCullingSleepToggleState,
    toggleOrStats as RenderStats | undefined,
    maybeStats as InstanceBatchManager | null | undefined,
  )
}

/** Narrows the overloaded second argument: descriptor array (new shape) vs single point (legacy). */
function isCameraList(
  value: readonly CullingCamera[] | CullingPoint,
): value is readonly CullingCamera[] {
  return Array.isArray(value)
}

/** Shared implementation; `cameras` is a caller-owned array (never re-allocated here). */
function runCullingPass(
  items: Iterable<RenderItem>,
  cameras: readonly CullingCamera[],
  settings: ResolvedDistanceCullingSettings,
  view: CullingViewContext,
  physicsWorld: PhysicsWorld | null,
  culledSleepingForScripts: Set<string>,
  sleepToggle: DistanceCullingSleepToggleState,
  stats: RenderStats | undefined,
  instanceBatches: InstanceBatchManager | null | undefined,
  mobilePerformance = false,
): void {
  const sleepCulled = settings.sleepCulled === true
  const pw = physicsWorld

  if (sleepToggle.lastSleepCulled === true && !sleepCulled) {
    for (const item of items) {
      if (item.distanceCullingPhysicsFrozen && pw) {
        pw.enableBodyFromCulling(item.entity.id)
      }
      item.distanceCullingPhysicsFrozen = false
      culledSleepingForScripts.delete(item.entity.id)
    }
  }
  sleepToggle.lastSleepCulled = sleepCulled

  // No camera descriptor or no CSS viewport height: nothing can be measured in pixels this frame, so
  // keep every entity visible rather than hiding it against a zero-height canvas.
  const canMeasurePixels = cameras.length > 0 && view.viewportHeightPx > 0
  const input = _cullingInput
  if (canMeasurePixels) {
    input.cameras = cameras
    input.maxDistance = settings.maxDistance
    input.minPixels = resolveMinScreenPixels(settings, view)
    input.hysteresisFraction = settings.hysteresisFraction
    _mobileCullingInput.cameras = cameras
  }

  for (const item of items) {
    let shouldCull = false
    if (canMeasurePixels) {
      const m = item.mesh.position
      input.centreX = m.x
      input.centreY = m.y
      input.centreZ = m.z
      // Radius is the half-diagonal of the world AABB; `worldSize / 2` is the fallback for items
      // created without `refreshCullingWorldSize` (e.g. benchmark fixtures).
      input.boundingRadius = item.cullingRadius > 0 ? item.cullingRadius : item.worldSize * 0.5
      // `distanceCulled` is the hysteresis state: the predicate widens/narrows the threshold for it.
      input.currentlyCulled = item.distanceCulled
      shouldCull = screenSpaceShouldCull(input)
    }

    const wantScriptSleep = shouldCull && sleepCulled
    const shouldFreezeBody = wantScriptSleep && item.hasPhysicsBody()

    if (shouldFreezeBody) {
      if (pw && !item.distanceCullingPhysicsFrozen) {
        pw.disableBodyForCulling(item.entity.id)
        item.distanceCullingPhysicsFrozen = true
      }
    } else {
      if (item.distanceCullingPhysicsFrozen && pw) {
        pw.enableBodyFromCulling(item.entity.id)
      }
      item.distanceCullingPhysicsFrozen = false
    }

    if (wantScriptSleep) {
      culledSleepingForScripts.add(item.entity.id)
    } else {
      culledSleepingForScripts.delete(item.entity.id)
    }

    let mobileCull = false
    if (mobilePerformance && canMeasurePixels && !shouldCull) {
      _mobileCullingInput.centreX = input.centreX
      _mobileCullingInput.centreY = input.centreY
      _mobileCullingInput.centreZ = input.centreZ
      _mobileCullingInput.boundingRadius = input.boundingRadius
      _mobileCullingInput.currentlyCulled = item.mobileRenderCulled
      mobileCull = screenSpaceShouldCull(_mobileCullingInput)
    }

    const wasHidden = item.renderCulled
    item.distanceCulled = shouldCull
    item.mobileRenderCulled = mobileCull
    const isHidden = item.renderCulled
    if (isHidden !== wasHidden) {
      const batch = item.instanceBatch
      if (batch && instanceBatches) {
        // Batched: hide the *instance* (a zero-scale row keeps the slot, the pose and the pick map
        // intact) and leave the own mesh hidden - the batch manager owns that flag until promotion.
        instanceBatches.setInstanceVisible(batch, item.entity.id, !isHidden)
      } else {
        item.mesh.visible = !isHidden && item.entity.visible !== false
      }
    }

    if (stats) {
      stats.totalEntities++
      if (item.renderCulled) {
        stats.culledDistance++
      } else {
        stats.visibleEntities++
        // Authored-hidden entities submit nothing, so they cast no shadow either.
        if (item.mesh.castShadow && item.entity.visible !== false) stats.shadowCasters++
      }
    }
  }
}

/** Restore visibility and physics; call when culling is disabled. */
export function clearDistanceCullingPass(
  items: Iterable<RenderItem>,
  physicsWorld: PhysicsWorld | null,
  culledSleepingForScripts: Set<string>,
  sleepToggle: DistanceCullingSleepToggleState,
  instanceBatches?: InstanceBatchManager | null,
): void {
  const pw = physicsWorld
  for (const item of items) {
    if (item.distanceCullingPhysicsFrozen && pw) {
      pw.enableBodyFromCulling(item.entity.id)
    }
    item.distanceCullingPhysicsFrozen = false
    if (item.renderCulled) {
      item.distanceCulled = false
      item.mobileRenderCulled = false
      const batch = item.instanceBatch
      if (batch && instanceBatches) instanceBatches.setInstanceVisible(batch, item.entity.id, true)
      else item.mesh.visible = item.entity.visible !== false
    }
  }
  culledSleepingForScripts.clear()
  sleepToggle.lastSleepCulled = undefined
}
