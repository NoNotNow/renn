/**
 * Last animation frame breakdown when `recordFrameTiming` is enabled.
 * Used by the optional Builder frame stats overlay (see `performance-work.md`).
 *
 * After the render phase the record also carries `renderStats`: the per-frame
 * culling, LOD, instancing and per-pass counters the render path writes into
 * `RenderStats` (see `renderStats.ts`).
 */
import { createRenderStats, type RenderStats } from '@/runtime/renderStats'

export interface SceneFrameTiming {
  /** CPU wall time for the full animation callback, including all simulation steps. */
  frameMs: number
  /** Unscaled time between animation callbacks, or zero for the first callback. */
  rafDeltaMs: number
  /** Number of fixed simulation steps advanced in this animation callback. */
  simulationSteps: number
  /** `RenderItemRegistry.executeTransformers` */
  transformersMs: number
  /** Rapier `step` + `syncFromPhysics` */
  physicsMs: number
  /** `runOnCollision` handlers driven by physics contacts */
  scriptCollisionsMs: number
  /** `ScriptRunner.runOnUpdate` */
  scriptsOnUpdateMs: number
  /** `CameraController.update` and related orbit/free-fly work */
  cameraMs: number
  /** Directional shadow caster selection and synchronization */
  shadowSyncMs: number
  /** Screen-space or distance culling */
  cullingMs: number
  /** Instance batch membership and pose synchronization */
  instanceSyncMs: number
  /** Game HUD drive state (speed / wheel) when HUD is shown */
  hudMs: number
  /** Non-entity effect layer: rocket launches, particles and camera shake */
  effectsMs: number
  /** Shadow focus sync + `renderer.render` (WebGL or WebGPU) */
  renderMs: number
  /** From `rendererDrawCalls()` after the last `render()` (draw calls, per backend). */
  renderCalls: number
  /** From `rendererTriangles()` after the last `render()` (triangle count, per backend). */
  renderTriangles: number
  /** From `rendererGeometryCount()` — unique geometry count for instancing analysis. */
  geometries: number
  /** Render path counters copied from the last rendered step (see `RenderStats`). */
  renderStats: RenderStats
}

export function emptySceneFrameTiming(): SceneFrameTiming {
  return {
    frameMs: 0,
    rafDeltaMs: 0,
    simulationSteps: 0,
    transformersMs: 0,
    physicsMs: 0,
    scriptCollisionsMs: 0,
    scriptsOnUpdateMs: 0,
    cameraMs: 0,
    shadowSyncMs: 0,
    cullingMs: 0,
    instanceSyncMs: 0,
    hudMs: 0,
    effectsMs: 0,
    renderMs: 0,
    renderCalls: 0,
    renderTriangles: 0,
    geometries: 0,
    renderStats: createRenderStats(),
  }
}

/**
 * Copy the last rendered step's counters, leaving the accumulated per-pass ms
 * alone. Missing counters read as zero so a partially filled step cannot leave
 * stale values behind.
 */
function copyRenderCounters(target: RenderStats, source: Partial<RenderStats> | undefined): void {
  target.totalEntities = source?.totalEntities ?? 0
  target.visibleEntities = source?.visibleEntities ?? 0
  target.culledDistance = source?.culledDistance ?? 0
  target.culledFrustum = source?.culledFrustum ?? 0
  target.culledOcclusion = source?.culledOcclusion ?? 0
  target.lodNear = source?.lodNear ?? 0
  target.lodMedium = source?.lodMedium ?? 0
  target.lodFar = source?.lodFar ?? 0
  target.lodImpostor = source?.lodImpostor ?? 0
  target.instancedEntities = source?.instancedEntities ?? 0
  target.instancedBatches = source?.instancedBatches ?? 0
  target.detailMeshes = source?.detailMeshes ?? 0
  target.shadowCasters = source?.shadowCasters ?? 0
  target.drawCalls = source?.drawCalls ?? 0
  target.triangles = source?.triangles ?? 0
  target.shadowDrawCalls = source?.shadowDrawCalls ?? 0
  target.rearViewDrawCalls = source?.rearViewDrawCalls ?? 0
}

/**
 * Accumulate a substep's timings while retaining the latest rendered GPU counts
 * and the last rendered step's `renderStats` counters.
 *
 * Counters snapshot the last rendered step; the per-pass ms fields accumulate
 * so a frame with several rendered steps still reports total pass cost.
 */
export function addSceneFrameTiming(
  total: SceneFrameTiming,
  step: SceneFrameTiming,
  rendered: boolean,
): void {
  total.frameMs += step.frameMs
  total.simulationSteps += step.simulationSteps
  total.transformersMs += step.transformersMs
  total.physicsMs += step.physicsMs
  total.scriptCollisionsMs += step.scriptCollisionsMs
  total.scriptsOnUpdateMs += step.scriptsOnUpdateMs
  total.cameraMs += step.cameraMs
  total.shadowSyncMs += step.shadowSyncMs
  total.cullingMs += step.cullingMs
  total.instanceSyncMs += step.instanceSyncMs
  total.hudMs += step.hudMs
  total.effectsMs += step.effectsMs
  total.renderMs += step.renderMs

  if (!total.renderStats) total.renderStats = createRenderStats()
  const totalStats = total.renderStats
  const stepStats = step.renderStats

  totalStats.mainRenderMs += stepStats?.mainRenderMs ?? 0
  totalStats.shadowRenderMs += stepStats?.shadowRenderMs ?? 0
  totalStats.rearViewRenderMs += stepStats?.rearViewRenderMs ?? 0

  if (rendered) {
    total.renderCalls = step.renderCalls
    total.renderTriangles = step.renderTriangles
    total.geometries = step.geometries
    copyRenderCounters(totalStats, stepStats)
  }
}
