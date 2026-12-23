/**
 * Last animation frame breakdown when `recordFrameTiming` is enabled.
 * Used by the optional Builder frame stats overlay (see `performance-work.md`).
 */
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
  /** Game HUD drive state (speed / wheel) when HUD is shown */
  hudMs: number
  /** Shadow focus sync + `WebGLRenderer.render` */
  renderMs: number
  /** From `WebGLRenderer.info.render` after the last `render()` (draw calls). */
  renderCalls: number
  /** From `WebGLRenderer.info.render` after the last `render()` (triangle count). */
  renderTriangles: number
  /** From `WebGLRenderer.info.memory.geometries` — unique geometry count for instancing analysis. */
  geometries: number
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
    hudMs: 0,
    renderMs: 0,
    renderCalls: 0,
    renderTriangles: 0,
    geometries: 0,
  }
}

/** Accumulate a substep's timings while retaining the latest rendered GPU counts. */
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
  total.hudMs += step.hudMs
  total.renderMs += step.renderMs
  if (rendered) {
    total.renderCalls = step.renderCalls
    total.renderTriangles = step.renderTriangles
    total.geometries = step.geometries
  }
}
