/**
 * Per-frame rendering counters written by the render path (culling, LOD,
 * instancing, passes) and read by the dev frame stats overlay.
 *
 * Mutated in place every frame: create once with `createRenderStats`, zero it
 * with `resetRenderStats`, then let each phase overwrite its own fields.
 * Deliberately dependency-free so the render item registry and the scene frame
 * loop can both import it without a cycle.
 */
export interface RenderStats {
  /** Registry sync: entities considered for drawing this frame. */
  totalEntities: number
  /** Registry sync: entities that survived culling and were submitted. */
  visibleEntities: number
  /** Distance culling: entities dropped beyond the cull distance. */
  culledDistance: number
  /**
   * Frustum culling: entities dropped outside the camera frustum.
   *
   * Stays 0: Three.js frustum-culls every mesh at draw time (`Object3D.frustumCulled`), so the render
   * path does not duplicate that test and cannot count it per entity.
   */
  culledFrustum: number
  /** Occlusion culling: entities dropped behind an occluder query. */
  culledOcclusion: number
  /** LOD selection: entities drawn at the near (full detail) level. */
  lodNear: number
  /** LOD selection: entities drawn at the medium level. */
  lodMedium: number
  /** LOD selection: entities drawn at the far level. */
  lodFar: number
  /** LOD selection: entities drawn as impostors (billboard / cheapest level). */
  lodImpostor: number
  /**
   * Instancing: visible instances actually drawn through an `InstancedMesh` this frame (batch slots
   * that are live *and* not zero-scaled by distance culling).
   */
  instancedEntities: number
  /** Instancing: batches with at least one live slot (one `InstancedMesh` per geometry + material). */
  instancedBatches: number
  /**
   * Batching: visible entities still drawn as their own mesh, outside any batch - unique props,
   * selected/target entities, model + trimesh hierarchies and anything culling kept out of a batch.
   *
   * `instancedBatches` is the draw-call count these two split: `instancedEntities + detailMeshes`
   * entities become `instancedBatches + detailMeshes` draws.
   */
  detailMeshes: number
  /** Shadow pass: visible entities whose mesh casts a shadow (counted by the culling pass). */
  shadowCasters: number
  /**
   * Main pass: draw calls between the reset before the main `render()` and the read right after it
   * (the renderer runs with `info.autoReset = false`). Read through `rendererDrawCalls()`, which
   * maps this to `info.render.calls` on WebGL and to the per-frame `info.render.drawCalls` on WebGPU.
   */
  drawCalls: number
  /** Main pass: triangles, read through `rendererTriangles()` on either backend. */
  triangles: number
  /**
   * Shadow pass: draw calls for the shadow map render.
   *
   * Stays 0: Three.js renders the shadow map inside `renderer.render()`, so its draw calls cannot be
   * split out; they are part of `mainRenderMs` / `drawCalls`.
   */
  shadowDrawCalls: number
  /** Rear-view pass: draw calls for the rear-view mirror render. */
  rearViewDrawCalls: number
  /** Main pass: wall-clock ms around the main `render()`. */
  mainRenderMs: number
  /**
   * Shadow pass: wall-clock ms around the shadow map render.
   *
   * Stays 0 for the reason above (shadow map included in `mainRenderMs`).
   */
  shadowRenderMs: number
  /** Rear-view pass: wall-clock ms around the rear-view render. */
  rearViewRenderMs: number
}

export function createRenderStats(): RenderStats {
  return {
    totalEntities: 0,
    visibleEntities: 0,
    culledDistance: 0,
    culledFrustum: 0,
    culledOcclusion: 0,
    lodNear: 0,
    lodMedium: 0,
    lodFar: 0,
    lodImpostor: 0,
    instancedEntities: 0,
    instancedBatches: 0,
    detailMeshes: 0,
    shadowCasters: 0,
    drawCalls: 0,
    triangles: 0,
    shadowDrawCalls: 0,
    rearViewDrawCalls: 0,
    mainRenderMs: 0,
    shadowRenderMs: 0,
    rearViewRenderMs: 0,
  }
}

/** Zero every counter in place so the render path reuses one bundle. */
export function resetRenderStats(stats: RenderStats): void {
  stats.totalEntities = 0
  stats.visibleEntities = 0
  stats.culledDistance = 0
  stats.culledFrustum = 0
  stats.culledOcclusion = 0
  stats.lodNear = 0
  stats.lodMedium = 0
  stats.lodFar = 0
  stats.lodImpostor = 0
  stats.instancedEntities = 0
  stats.instancedBatches = 0
  stats.detailMeshes = 0
  stats.shadowCasters = 0
  stats.drawCalls = 0
  stats.triangles = 0
  stats.shadowDrawCalls = 0
  stats.rearViewDrawCalls = 0
  stats.mainRenderMs = 0
  stats.shadowRenderMs = 0
  stats.rearViewRenderMs = 0
}
