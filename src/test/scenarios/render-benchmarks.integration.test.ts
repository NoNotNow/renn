/**
 * Render-path benchmark (CPU side only; no WebGL, no GPU timings).
 *
 * Measures render *preparation* for three synthetic world shapes (forest / urban /
 * dynamic) at increasing entity counts, using the real `Entity` type, the real mesh
 * creation path and the real distance-culling pass. Prints one markdown table per
 * world shape and asserts only hardware-independent properties by default.
 *
 *   npx vitest run src/test/scenarios/render-benchmarks.integration.test.ts
 *   RUN_PERF_BENCHMARKS=1 npx vitest run src/test/scenarios/render-benchmarks.integration.test.ts
 *
 * Baseline numbers and the claims future phases must improve live in
 * `agent-context/perf-render-baseline.md`.
 */

import { describe, it, expect } from 'vitest'
import { DEFAULT_DISTANCE_CULLING, DEFAULT_MIN_SCREEN_PIXELS } from '@/types/world'
import {
  RENDER_BENCH_ENTITY_COUNTS,
  buildRenderBenchWorld,
  type RenderBenchWorld,
  type RenderBenchWorldKind,
} from '@/test/helpers/renderBenchWorld'
import {
  BENCH_CAMERA_SPEED_MPS,
  DEFAULT_RENDER_BENCH_VIEW,
  MIN_PROJECTED_DISTANCE_M,
  cameraPathFrames,
  collectSceneObjectStats,
  createCullingPassState,
  measureCullingDefects,
  measureCullingDefectsAlongPath,
  projectedPixelSize,
  runDistanceCullingPass,
  stationaryCameraPosition,
  straightCameraPlan,
  timeCullingPass,
  timeItemTraversalFloor,
  type CullingDefectStats,
  type CullingPathDefects,
  type SceneObjectStats,
} from '@/test/helpers/renderBenchMetrics'

/** Wall-clock assertions need a quiet machine; set by `RUN_PERF_BENCHMARKS=1`. */
const runPerfAssertions = process.env.RUN_PERF_BENCHMARKS === '1'

/** Timed frames after warm-up; the report quotes the median of these. */
const TIMED_FRAMES = 30
/** Warm-up frames discarded before timing (the required minimum is 5). */
const WARMUP_FRAMES = 20
/** Path length for the moving-camera defect scan (8 m/s at 60 fps). */
const PATH_FRAMES = 240

/** `--expose-gc` is set by vite.config.ts; absent GC just means no forced collection. */
function collectGarbage(): void {
  ;(globalThis as { gc?: () => void }).gc?.()
}

type WorldMeasurement = {
  kind: RenderBenchWorldKind
  entityCount: number
  variantCount: number
  extentM: number
  stats: SceneObjectStats
  stationaryDefects: CullingDefectStats
  pathDefects: CullingPathDefects
  cullMedianMs: number
  cullP95Ms: number
  cullPerEntityNs: number
  /** Same-items pointer-chase control: heap locality, not culling logic. */
  floorMedianMs: number
  world: RenderBenchWorld
}

async function measureWorld(
  kind: RenderBenchWorldKind,
  entityCount: number,
): Promise<WorldMeasurement> {
  const world = await buildRenderBenchWorld(kind, entityCount)
  const settings = { ...DEFAULT_DISTANCE_CULLING }

  // Current culling at the stationary reference view, then the inventory it leaves.
  const stationaryCam = stationaryCameraPosition()
  const state = createCullingPassState()
  runDistanceCullingPass(world.renderItems, stationaryCam, settings, state)
  const stats = collectSceneObjectStats([world.scene])
  const stationaryDefects = measureCullingDefects(world.renderItems, stationaryCam)

  // Timed pass: camera walking through the world at 8 m/s, one pose per frame.
  const plan = straightCameraPlan({ speedMps: BENCH_CAMERA_SPEED_MPS })
  const timingCameras = cameraPathFrames(plan, WARMUP_FRAMES + TIMED_FRAMES)
  // Collect first so a scavenge from world construction is not billed to the pass.
  collectGarbage()
  const timing = timeCullingPass(world.renderItems, timingCameras, settings, {
    warmupFrames: WARMUP_FRAMES,
  })
  const floor = timeItemTraversalFloor(world.renderItems, timingCameras, {
    warmupFrames: WARMUP_FRAMES,
  })

  // Defect scan along a longer walk (same speed, more frames).
  const pathDefects = measureCullingDefectsAlongPath(
    world.renderItems,
    cameraPathFrames(plan, PATH_FRAMES),
    settings,
  )

  return {
    kind,
    entityCount,
    variantCount: world.variantCount,
    extentM: world.extentM,
    stats,
    stationaryDefects,
    pathDefects,
    cullMedianMs: timing.medianMs,
    cullP95Ms: timing.p95Ms,
    cullPerEntityNs: timing.perEntityNs,
    floorMedianMs: floor.medianMs,
    world,
  }
}

function markdownTable(measurements: readonly WorldMeasurement[]): string {
  const view = DEFAULT_RENDER_BENCH_VIEW
  const lines = [
    `view ${view.viewportHeightPx}p, ${view.fovDegrees} deg vertical FOV, culling=default (maxDistance ${DEFAULT_DISTANCE_CULLING.maxDistance}, minScreenPixels ${DEFAULT_MIN_SCREEN_PIXELS}), camera ${BENCH_CAMERA_SPEED_MPS} m/s`,
    '',
    '| entities | visible meshes | draw calls (naive) | draw calls (batched) | triangles | cull ms/frame | culled >4px | culled >2px | moving >4px (max) | moving >2px (max) |',
    '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ]
  for (const m of measurements) {
    lines.push(
      `| ${m.entityCount} | ${m.stats.visibleMeshCount} | ${m.stats.naiveDrawCalls} | ${m.stats.batchedDrawCalls} | ${m.stats.triangleCount} | ${m.cullMedianMs.toFixed(3)} | ${m.stationaryDefects.culledAbove4px} | ${m.stationaryDefects.culledAbove2px} | ${m.pathDefects.maxCulledAbove4px} | ${m.pathDefects.maxCulledAbove2px} |`,
    )
  }
  return lines.join('\n')
}

/** Content-sharing and culling summary; the counts instancing/LOD/spatial passes change. */
function contentTable(measurements: readonly WorldMeasurement[]): string {
  const lines = [
    '| entities | extent (m) | variants | unique geometries | unique materials | scene nodes | culled | cull p95 ms | cull ns/entity | traverse floor ms |',
    '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ]
  for (const m of measurements) {
    lines.push(
      `| ${m.entityCount} | ${Math.round(m.extentM)} | ${m.variantCount} | ${m.stats.uniqueGeometryCount} | ${m.stats.uniqueMaterialCount} | ${m.stats.nodeCount} | ${m.stationaryDefects.culled} | ${m.cullP95Ms.toFixed(3)} | ${m.cullPerEntityNs.toFixed(1)} | ${m.floorMedianMs.toFixed(3)} |`,
    )
  }
  return lines.join('\n')
}

function assertHardwareIndependent(m: WorldMeasurement): void {
  const { stats, stationaryDefects: defects, pathDefects } = m

  // Visible meshes can never exceed the entity count, and each visible mesh is one
  // draw call today (single material slot per entity mesh).
  expect(stats.visibleMeshCount).toBeLessThanOrEqual(m.entityCount)
  expect(stats.naiveDrawCalls).toBeLessThanOrEqual(stats.visibleMeshCount)
  // Batching floor: grouping by (geometry, material) can only reduce draw calls.
  expect(stats.batchedDrawCalls).toBeLessThanOrEqual(stats.naiveDrawCalls)
  expect(stats.batchedDrawCalls).toBeGreaterThan(0)
  // Shared variant content: never more unique geometry/material than variants.
  expect(stats.uniqueGeometryCount).toBeLessThanOrEqual(m.variantCount)
  expect(stats.uniqueMaterialCount).toBeLessThanOrEqual(m.variantCount)
  expect(stats.triangleCount).toBeGreaterThan(0)
  expect(Number.isInteger(stats.triangleCount)).toBe(true)

  // Culling bookkeeping is consistent, and defect counts are recorded (not asserted
  // to be zero: the current baseline does hide large entities - see the report).
  expect(defects.visible + defects.culled).toBe(m.entityCount)
  expect(Number.isInteger(defects.culledAbove4px)).toBe(true)
  expect(Number.isInteger(defects.culledAbove2px)).toBe(true)
  expect(defects.culledAbove2px).toBeGreaterThanOrEqual(defects.culledAbove4px)
  expect(defects.culledAbove4px).toBeLessThanOrEqual(defects.culled)
  expect(defects.hiddenPixelSum).toBeGreaterThanOrEqual(0)
  expect(defects.maxCulledPixels).toBeGreaterThanOrEqual(0)

  expect(pathDefects.frames).toBe(PATH_FRAMES)
  expect(pathDefects.maxCulledAbove2px).toBeGreaterThanOrEqual(pathDefects.maxCulledAbove4px)
  expect(pathDefects.maxCulledAbove4px).toBeGreaterThanOrEqual(pathDefects.meanCulledAbove4px)
  // The control loop must be measurable (it is the floor the pass is compared against).
  expect(m.floorMedianMs).toBeGreaterThanOrEqual(0)
}

function assertPerfBudget(m: WorldMeasurement): void {
  // The pass is a flat loop over render items; a regression to anything super-linear
  // (allocation per item, off-by-default sqrt, Map churn) breaks this per-entity cost.
  expect(m.cullPerEntityNs).toBeLessThan(2000)
}

const kinds: readonly RenderBenchWorldKind[] = ['forest', 'urban', 'dynamic']

describe('render path benchmarks (CPU side, no GPU)', () => {
  for (const kind of kinds) {
    it(`${kind}: inventory, draw calls, culling cost and culled-but-large defects`, async () => {
      const measurements: WorldMeasurement[] = []
      for (const entityCount of RENDER_BENCH_ENTITY_COUNTS[kind]) {
        const m = await measureWorld(kind, entityCount)
        assertHardwareIndependent(m)
        if (runPerfAssertions) assertPerfBudget(m)
        measurements.push(m)
      }

      console.log(`\n### ${kind}\n`)
      console.log(markdownTable(measurements))
      console.log('')
      console.log(contentTable(measurements))
      console.log('')

      for (const m of measurements) m.world.dispose()
    }, 120_000)
  }

  it('projected pixel size follows worldSize * (h/2) / (d * tan(fov/2))', () => {
    const view = DEFAULT_RENDER_BENCH_VIEW
    // 1 m sphere at 10 m, 1080p, 55 deg vertical FOV.
    expect(projectedPixelSize(1, 10, view)).toBeCloseTo(
      540 / (10 * Math.tan((55 * Math.PI) / 360)),
      9,
    )
    // Inverse square of distance: half the distance, double the pixels (linear).
    expect(projectedPixelSize(1, 5, view)).toBeCloseTo(projectedPixelSize(1, 10, view) * 2, 9)
    // Distance floor keeps the figure finite at the camera.
    expect(Number.isFinite(projectedPixelSize(1, 0, view))).toBe(true)
    expect(projectedPixelSize(1, MIN_PROJECTED_DISTANCE_M / 2, view)).toBe(
      projectedPixelSize(1, MIN_PROJECTED_DISTANCE_M, view),
    )
  })
})
