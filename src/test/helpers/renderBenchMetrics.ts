/**
 * Render-path benchmark metrics (CPU side only, no WebGL, no GPU timings).
 *
 * Everything here is either an exact count or a measurement of the current
 * render-preparation work:
 * - scene inventory: nodes, meshes, unique geometries/materials, triangles;
 * - draw calls: naive per-mesh count vs the floor a batching/instancing pass can
 *   reach (visible meshes grouped by geometry uuid + material uuid);
 * - cost of the existing distance-culling pass (`applyDistanceCullingPass`),
 *   driven over `RenderItem`s exactly as `RenderItemRegistry` drives it;
 * - projected pixel size of a world-size sphere, used to spot entities the
 *   current culling hides while they still cover a meaningful number of pixels.
 */

import * as THREE from 'three'
import type { DistanceCullingSettings } from '@/types/world'
import type { RenderItem } from '@/runtime/renderItem'
import {
  applyDistanceCullingPass,
  type DistanceCullingSleepToggleState,
} from '@/runtime/renderItemRegistryDistanceCulling'
import { computeStats } from '@/test/helpers/benchmarkUtils'

// ---------------------------------------------------------------------------
// Reference view
// ---------------------------------------------------------------------------

export type RenderBenchView = {
  /** Viewport height in device pixels. */
  viewportHeightPx: number
  /** Vertical field of view in degrees (the pixel formula below is vertical). */
  fovDegrees: number
}

/** 1080p, 55 deg vertical FOV: the reference view for every reported pixel figure. */
export const DEFAULT_RENDER_BENCH_VIEW: RenderBenchView = {
  viewportHeightPx: 1080,
  fovDegrees: 55,
}

/** Pixel thresholds for the "culled but still large" defect metric. */
export const CULL_DEFECT_PIXEL_THRESHOLDS = [4, 2] as const

/** Distance floor for the pixel formula, so a sphere at the camera does not divide by zero. */
export const MIN_PROJECTED_DISTANCE_M = 0.1

// ---------------------------------------------------------------------------
// Scene inventory and draw calls
// ---------------------------------------------------------------------------

export type SceneObjectStats = {
  /** All Object3D nodes under the roots (visible or not). */
  nodeCount: number
  /** All Mesh nodes under the roots (visible or not). */
  meshCount: number
  /** Meshes that a renderer would submit this frame (self and all ancestors visible). */
  visibleMeshCount: number
  uniqueGeometryCount: number
  uniqueMaterialCount: number
  /** Triangles of visible meshes: index count, or position count for non-indexed geometry. */
  triangleCount: number
  /** One draw call per visible mesh (per material slot). The current path's count. */
  naiveDrawCalls: number
  /** One draw call per (geometry uuid, material uuid) group of visible meshes. */
  batchedDrawCalls: number
}

function meshMaterialKey(mesh: THREE.Mesh): string {
  const m = mesh.material
  if (Array.isArray(m)) return m.map((x) => x.uuid).join(',')
  return m.uuid
}

function geometryTriangleCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.getIndex()
  if (index) return Math.floor(index.count / 3)
  const position = geometry.getAttribute('position')
  return position ? Math.floor(position.count / 3) : 0
}

/**
 * Walks `roots` (and descendants) counting nodes, meshes, unique geometry/material
 * instances, visible triangles and draw calls. Visibility follows Three.js semantics:
 * an invisible ancestor hides the whole subtree.
 */
export function collectSceneObjectStats(
  roots: readonly THREE.Object3D[],
): SceneObjectStats {
  const geometries = new Set<string>()
  const materials = new Set<string>()
  const drawGroups = new Set<string>()
  let nodeCount = 0
  let meshCount = 0
  let visibleMeshCount = 0
  let triangleCount = 0
  let naiveDrawCalls = 0

  const visit = (object: THREE.Object3D, parentVisible: boolean): void => {
    nodeCount++
    const visible = parentVisible && object.visible
    if ((object as THREE.Mesh).isMesh) {
      const mesh = object as THREE.Mesh
      meshCount++
      if (visible) {
        visibleMeshCount++
        geometries.add(mesh.geometry.uuid)
        const mat = mesh.material
        const slots: THREE.Material[] = Array.isArray(mat) ? mat : [mat]
        for (const slot of slots) materials.add(slot.uuid)
        triangleCount += geometryTriangleCount(mesh.geometry)
        naiveDrawCalls += slots.length
        drawGroups.add(`${mesh.geometry.uuid}|${meshMaterialKey(mesh)}`)
      }
    }
    for (const child of object.children) visit(child, visible)
  }

  for (const root of roots) visit(root, true)

  return {
    nodeCount,
    meshCount,
    visibleMeshCount,
    uniqueGeometryCount: geometries.size,
    uniqueMaterialCount: materials.size,
    triangleCount,
    naiveDrawCalls,
    batchedDrawCalls: drawGroups.size,
  }
}

// ---------------------------------------------------------------------------
// Projected pixel size
// ---------------------------------------------------------------------------

/**
 * Pixels covered vertically by a sphere of `worldSizeM` diameter at `distanceM`:
 * `pixels = worldSize * (viewportHeightPx / 2) / (distance * tan(fov / 2))`.
 */
export function projectedPixelSize(
  worldSizeM: number,
  distanceM: number,
  view: RenderBenchView = DEFAULT_RENDER_BENCH_VIEW,
): number {
  const distance = Math.max(distanceM, MIN_PROJECTED_DISTANCE_M)
  const halfFovRad = (view.fovDegrees * Math.PI) / 360
  return (worldSizeM * (view.viewportHeightPx / 2)) / (distance * Math.tan(halfFovRad))
}

// ---------------------------------------------------------------------------
// Current distance-culling pass: driving and timing
// ---------------------------------------------------------------------------

/** Mutable state the culling pass expects from its owner (`RenderItemRegistry`). */
export type CullingPassState = {
  culledSleepingForScripts: Set<string>
  sleepToggle: DistanceCullingSleepToggleState
}

export function createCullingPassState(): CullingPassState {
  return {
    culledSleepingForScripts: new Set<string>(),
    sleepToggle: { lastSleepCulled: undefined },
  }
}

/**
 * One frame of the real culling pass over `items`. Physics is `null`: the benchmark
 * measures the registry-side loop (distance test, visibility toggle, script-id set),
 * not Rapier body sleep calls.
 */
export function runDistanceCullingPass(
  items: Iterable<RenderItem>,
  camPos: THREE.Vector3,
  settings: DistanceCullingSettings,
  state: CullingPassState,
): void {
  applyDistanceCullingPass(
    items,
    camPos,
    settings,
    null,
    state.culledSleepingForScripts,
    state.sleepToggle,
  )
}

export type CullingFrameTiming = {
  measuredFrames: number
  warmupFrames: number
  medianMs: number
  meanMs: number
  p95Ms: number
  maxMs: number
  /** Median divided by entity count; normalises across world sizes (nanoseconds). */
  perEntityNs: number
  /** Accumulator returned by the traversal-floor control, so the loop is not dead code. */
  sink?: number
}

/**
 * Times `applyDistanceCullingPass` over `cameras` (one camera pose per frame), skipping
 * the first `warmupFrames` samples so JIT warm-up is not reported.
 */
export function timeCullingPass(
  items: readonly RenderItem[],
  cameras: readonly THREE.Vector3[],
  settings: DistanceCullingSettings,
  opts?: { warmupFrames?: number; state?: CullingPassState },
): CullingFrameTiming {
  const warmupFrames = Math.min(opts?.warmupFrames ?? 5, Math.max(0, cameras.length - 1))
  const state = opts?.state ?? createCullingPassState()

  for (let i = 0; i < warmupFrames; i++) {
    runDistanceCullingPass(items, cameras[i]!, settings, state)
  }

  const samples: number[] = []
  for (let i = warmupFrames; i < cameras.length; i++) {
    const t0 = performance.now()
    runDistanceCullingPass(items, cameras[i]!, settings, state)
    samples.push(performance.now() - t0)
  }

  const stats = computeStats(samples)
  const entityCount = items.length
  return {
    measuredFrames: stats.count,
    warmupFrames,
    medianMs: stats.median,
    meanMs: stats.mean,
    p95Ms: stats.p95,
    maxMs: stats.max,
    perEntityNs: entityCount > 0 ? (stats.median / entityCount) * 1e6 : 0,
  }
}

/**
 * Control loop: reads the same fields the culling pass reads (`mesh.position`,
 * `worldSize`) without any visibility or `Set` mutation. Whatever this costs is
 * pointer-chasing/heap-locality, not culling logic, so phases can compare the pass
 * against the floor instead of against zero.
 */
export function timeItemTraversalFloor(
  items: readonly RenderItem[],
  cameras: readonly THREE.Vector3[],
  opts?: { warmupFrames?: number },
): CullingFrameTiming {
  const warmupFrames = Math.min(opts?.warmupFrames ?? 20, Math.max(0, cameras.length - 1))
  let sink = 0
  const frame = (cam: THREE.Vector3): void => {
    let acc = 0
    for (const item of items) {
      const p = item.mesh.position
      const dx = p.x - cam.x
      const dy = p.y - cam.y
      const dz = p.z - cam.z
      acc += item.worldSize + dx * dx + dy * dy + dz * dz
    }
    sink += acc
  }

  for (let i = 0; i < warmupFrames; i++) frame(cameras[i]!)

  const samples: number[] = []
  for (let i = warmupFrames; i < cameras.length; i++) {
    const t0 = performance.now()
    frame(cameras[i]!)
    samples.push(performance.now() - t0)
  }

  const stats = computeStats(samples)
  const entityCount = items.length
  return {
    measuredFrames: stats.count,
    warmupFrames,
    medianMs: stats.median,
    meanMs: stats.mean,
    p95Ms: stats.p95,
    maxMs: stats.max,
    perEntityNs: entityCount > 0 ? (stats.median / entityCount) * 1e6 : 0,
    sink,
  }
}

// ---------------------------------------------------------------------------
// Culled-but-large defect metric
// ---------------------------------------------------------------------------

export type CullingDefectStats = {
  total: number
  visible: number
  culled: number
  /** Culled entities whose worldSize still projects above 4 px. */
  culledAbove4px: number
  /** Culled entities whose worldSize still projects above 2 px. */
  culledAbove2px: number
  /** Largest projected pixels among culled entities. */
  maxCulledPixels: number
  /** Sum of projected pixels hidden by culling (all culled entities). */
  hiddenPixelSum: number
}

function emptyDefects(total: number): CullingDefectStats {
  return {
    total,
    visible: 0,
    culled: 0,
    culledAbove4px: 0,
    culledAbove2px: 0,
    maxCulledPixels: 0,
    hiddenPixelSum: 0,
  }
}

/**
 * Reads the state left by {@link runDistanceCullingPass} (`item.distanceCulled`) and
 * reports how many hidden entities still project above the pixel thresholds.
 */
export function measureCullingDefects(
  items: readonly RenderItem[],
  camPos: THREE.Vector3,
  view: RenderBenchView = DEFAULT_RENDER_BENCH_VIEW,
): CullingDefectStats {
  const out = emptyDefects(items.length)
  for (const item of items) {
    if (!item.distanceCulled) {
      out.visible++
      continue
    }
    out.culled++
    const p = item.mesh.position
    const dx = p.x - camPos.x
    const dy = p.y - camPos.y
    const dz = p.z - camPos.z
    const px = projectedPixelSize(item.worldSize, Math.sqrt(dx * dx + dy * dy + dz * dz), view)
    out.hiddenPixelSum += px
    if (px > CULL_DEFECT_PIXEL_THRESHOLDS[0]) out.culledAbove4px++
    if (px > CULL_DEFECT_PIXEL_THRESHOLDS[1]) out.culledAbove2px++
    if (px > out.maxCulledPixels) out.maxCulledPixels = px
  }
  return out
}

export type CullingPathDefects = {
  frames: number
  /** Worst frame: most culled entities still above 4 px. */
  maxCulledAbove4px: number
  /** Worst frame: most culled entities still above 2 px. */
  maxCulledAbove2px: number
  meanCulledAbove4px: number
  meanCulledAbove2px: number
  /** Largest single projected size hidden by culling along the path. */
  maxCulledPixels: number
}

/**
 * Runs the culling pass for each camera pose and aggregates the defect metric along
 * the path (used for the "camera moving through the world" columns).
 */
export function measureCullingDefectsAlongPath(
  items: readonly RenderItem[],
  cameras: readonly THREE.Vector3[],
  settings: DistanceCullingSettings,
  view: RenderBenchView = DEFAULT_RENDER_BENCH_VIEW,
  state: CullingPassState = createCullingPassState(),
): CullingPathDefects {
  let maxCulledAbove4px = 0
  let maxCulledAbove2px = 0
  let sumCulledAbove4px = 0
  let sumCulledAbove2px = 0
  let maxCulledPixels = 0

  for (const cam of cameras) {
    runDistanceCullingPass(items, cam, settings, state)
    const defects = measureCullingDefects(items, cam, view)
    if (defects.culledAbove4px > maxCulledAbove4px) maxCulledAbove4px = defects.culledAbove4px
    if (defects.culledAbove2px > maxCulledAbove2px) maxCulledAbove2px = defects.culledAbove2px
    if (defects.maxCulledPixels > maxCulledPixels) maxCulledPixels = defects.maxCulledPixels
    sumCulledAbove4px += defects.culledAbove4px
    sumCulledAbove2px += defects.culledAbove2px
  }

  const frames = cameras.length
  return {
    frames,
    maxCulledAbove4px,
    maxCulledAbove2px,
    meanCulledAbove4px: frames > 0 ? sumCulledAbove4px / frames : 0,
    meanCulledAbove2px: frames > 0 ? sumCulledAbove2px / frames : 0,
    maxCulledPixels,
  }
}

// ---------------------------------------------------------------------------
// Camera poses
// ---------------------------------------------------------------------------

/** Camera traversal speed for the moving-camera columns. */
export const BENCH_CAMERA_SPEED_MPS = 8
/** Reference frame rate for camera stepping and pass timing. */
export const BENCH_FPS = 60
/** Eye height above the ground plane. */
export const BENCH_EYE_HEIGHT_M = 1.7

export type CameraPlan = {
  start: THREE.Vector3
  direction: THREE.Vector3
  speedMps: number
  fps: number
}

/** Stationary reference view: world centre at eye height. */
export function stationaryCameraPosition(): THREE.Vector3 {
  return new THREE.Vector3(0, BENCH_EYE_HEIGHT_M, 0)
}

/**
 * Straight diagonal walk through the world starting from the stationary view,
 * so frame 0 of the moving path equals the stationary pose.
 */
export function straightCameraPlan(opts?: {
  speedMps?: number
  fps?: number
}): CameraPlan {
  return {
    start: stationaryCameraPosition(),
    direction: new THREE.Vector3(1, 0, 1).normalize(),
    speedMps: opts?.speedMps ?? BENCH_CAMERA_SPEED_MPS,
    fps: opts?.fps ?? BENCH_FPS,
  }
}

/** One camera position per frame along the plan (8 m/s at 60 fps = 0.133 m/frame). */
export function cameraPathFrames(plan: CameraPlan, frameCount: number): THREE.Vector3[] {
  const stepM = plan.speedMps / plan.fps
  const frames: THREE.Vector3[] = []
  for (let i = 0; i < frameCount; i++) {
    frames.push(
      new THREE.Vector3(
        plan.start.x + plan.direction.x * stepM * i,
        plan.start.y + plan.direction.y * stepM * i,
        plan.start.z + plan.direction.z * stepM * i,
      ),
    )
  }
  return frames
}
