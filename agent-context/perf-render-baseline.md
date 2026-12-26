# Render-path baseline (CPU side, no GPU)

Baseline for the culling / instancing / LOD / spatial-partitioning rework. It measures
**render preparation only**: scene inventory, draw-call floor, triangle counts, the cost of
the current distance-culling pass, and how many entities the current culling hides while
they still cover a visible number of pixels. No WebGL, no `WebGLRenderer`, no GPU timings.

Reproduce (numbers below are from one run on the author's machine; wall-clock rows vary
between runs, count rows do not):

```bash
npx vitest run src/test/scenarios/render-benchmarks.integration.test.ts
# adds the wall-clock per-entity assertion, needs a quiet machine:
RUN_PERF_BENCHMARKS=1 npx vitest run src/test/scenarios/render-benchmarks.integration.test.ts
```

Harness: `src/test/helpers/renderBenchWorld.ts` (worlds), `src/test/helpers/renderBenchMetrics.ts`
(measurement), suite `src/test/scenarios/render-benchmarks.integration.test.ts`.

## Fixtures

Worlds are real `Entity` documents; every mesh comes from the real loader path
(`buildLoadedEntity` → `buildEntityMesh` → `createPrimitiveMesh` / `materialFromRef`, plus
`initVisualBaseFromShape` and the AABB shadow flag). The loader allocates a fresh geometry
and `MeshStandardMaterial` per entity, which would make every entity unique and leave
nothing to batch, so each *variant* is built once through `buildLoadedEntity` and the
remaining instances reuse the prototype's geometry and material, repeating the per-entity
metadata the loader does (`userData.entityId` / `entity` / `bodyType`, pose + visual base
quaternion, `visible`, shadow flags). `RenderItem`s are built the way
`RenderItemRegistry.create` builds them (`new RenderItem(entity, mesh, null)` then
`item.worldSize = computeMeshWorldMaxExtent(...)`); physics is `null`, so the timed pass
covers the registry-side loop, not Rapier body sleep calls.

| world | entities | variants | shape mix | spacing | extent for the largest count |
|---|---|---|---|---|---|
| forest | 1000 / 5000 / 10000 | 4 | cone x2, pyramid, small box (tree-like props) | 12 m | 1200 m |
| urban | 1000 / 5000 | 5 | box x4 (buildings, slabs, wall) + one 200 m ground plane | 24 m | 1697 m |
| dynamic | 500 / 1500 | 4 | box, sphere, cylinder, capsule; `bodyType: 'dynamic'` | 4 m | 155 m |

Scatter is deterministic (seeded mulberry32), scale ranges per variant, positions jittered
on a square of side `sqrt(n) * spacing`. Reference camera view: 1080p, 55 deg **vertical**
FOV (`world.fovDegrees` in this engine is horizontal, so the pixel formula treats 55 as
vertical and says so in code).

## Measured baseline

Stationary camera = world centre at eye height 1.7 m. Culling = `DEFAULT_DISTANCE_CULLING`
(`maxDistance` 2000, `minSizeDistanceRatio` 0.02, `sleepCulled` off). `cull ms/frame` is the
median of 30 timed frames after 20 warm-up frames; the moving camera walks 8 m/s at 60 fps
(0.133 m/frame) from the stationary pose.

### forest

| entities | visible meshes | draw calls (naive) | draw calls (batched) | triangles | cull ms/frame | culled >4px | culled >2px | moving >4px (max) | moving >2px (max) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1000 | 743 | 743 | 4 | 36904 | 0.024 | 257 | 257 | 285 | 285 |
| 5000 | 862 | 862 | 4 | 40756 | 0.109 | 4138 | 4138 | 4143 | 4143 |
| 10000 | 875 | 875 | 4 | 41772 | 1.886 | 9024 | 9125 | 9034 | 9134 |

| entities | extent (m) | variants | unique geometries | unique materials | scene nodes | culled | cull p95 ms | cull ns/entity | traverse floor ms |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1000 | 379 | 4 | 4 | 4 | 1001 | 257 | 0.037 | 23.9 | 0.008 |
| 5000 | 849 | 4 | 4 | 4 | 5001 | 4138 | 1.675 | 21.8 | 0.017 |
| 10000 | 1200 | 4 | 4 | 4 | 10001 | 9125 | 5.301 | 188.6 | 0.040 |

### urban

| entities | visible meshes | draw calls (naive) | draw calls (batched) | triangles | cull ms/frame | culled >4px | culled >2px | moving >4px (max) | moving >2px (max) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1000 | 999 | 999 | 5 | 11188 | 0.046 | 1 | 1 | 2 | 2 |
| 5000 | 3822 | 3822 | 5 | 41514 | 0.240 | 1178 | 1178 | 1185 | 1185 |

| entities | extent (m) | variants | unique geometries | unique materials | scene nodes | culled | cull p95 ms | cull ns/entity | traverse floor ms |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1000 | 759 | 5 | 5 | 5 | 1001 | 1 | 0.068 | 46.3 | 0.039 |
| 5000 | 1697 | 5 | 5 | 5 | 5001 | 1178 | 3.297 | 48.1 | 0.097 |

### dynamic

| entities | visible meshes | draw calls (naive) | draw calls (batched) | triangles | cull ms/frame | culled >4px | culled >2px | moving >4px (max) | moving >2px (max) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 500 | 455 | 455 | 4 | 323880 | 0.008 | 45 | 45 | 101 | 101 |
| 1500 | 1025 | 1025 | 4 | 762472 | 0.028 | 475 | 475 | 573 | 573 |

| entities | extent (m) | variants | unique geometries | unique materials | scene nodes | culled | cull p95 ms | cull ns/entity | traverse floor ms |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 500 | 89 | 4 | 4 | 4 | 501 | 45 | 0.008 | 15.1 | 0.048 |
| 1500 | 155 | 4 | 4 | 4 | 1501 | 475 | 0.495 | 18.8 | 0.040 |

Reading the tables:

- **Count rows are exact** (visible meshes, draw calls, triangles, geometries, materials,
  culled-but-large counts). They are the same on any machine.
- **Wall-clock rows are CPU-only and machine dependent.** The culling pass costs ~20–25 ns
  per render item up to 5000 items. At 10000 forest items it reads 1.9–3.0 ms across runs
  (p95 5–19 ms): the median is polluted by scavenges over the larger live heap, not by more
  culling logic. Compare phases on `ns/entity` and on the `traverse floor` control (a
  read-only loop over the same `RenderItem`s), not on `ms/frame` alone.
- `batched draw calls` is the floor for the current content: 4–5 draw calls per world
  regardless of entity count, because geometry and material are shared per variant. That is
  the instancing/batching headroom that actually exists today.
- `visible meshes` collapses to a few hundred at forest 5000+ because the size-ratio rule
  culls almost everything beyond `50 * worldSize` (a 3–5 m tree is culled at 150–270 m).

## What the numbers say about the current culling

`minSizeDistanceRatio 0.02` culls an entity when `worldSize / distance < 0.02`, i.e. beyond
`50 * worldSize`. At 1080p / 55 deg vertical FOV an object of size `s` at distance `50 * s`
projects to `s * 540 / (50 s * tan(27.5 deg)) = 20.7 px`. So the current rule hides objects
that are still ~21 px tall by construction — that is the defect, not an edge case:

- forest 10000: 9024 of 9125 culled entities still project > 4 px (9125 > 2 px); the moving
  camera peaks at 9034 / 9134. Culling removes 91% of the world but keeps ~none of it
  visually clean.
- The `maxDistance` cap (2000 m) does almost nothing in these worlds: the size ratio and,
  at large extents, the hard cap both cut at 150–1500 m depending on object size. Urban
  buildings (20–30 m world size) survive to 1000–1500 m, which is why urban culls far less
  than forest at the same count.
- Nothing here is a frustum test. Entities behind the camera are drawn.

## Claims future phases must improve (measurable, hardware independent)

1. **Batched draw calls per world** must fall below the naive count without raising triangles,
   and the `(geometry, material)` grouping floor (4–5 today) must stop being the story: an
   instancing pass should make instanced draw calls independent of entity count.
1b. **Size-rule precedence**: `minScreenPixels` (pixels) > an authored `minSizeDistanceRatio`
   (converted per frame with `minPixelsForLegacyRatio`) > the engine default of 2 px with 0.2
   hysteresis. `DEFAULT_DISTANCE_CULLING.minSizeDistanceRatio` is compatibility-only and no
   longer describes engine behaviour.
   **After wiring** (same harness): culled-but-above-4px is 0 in all three fixtures, stationary
   and moving, and `cull ns/entity` stays at 20–33 (baseline 21.8–48.1). `visible meshes` rises
   to 100% because every fixture object is above 2 px inside the 2000 m cap — the remaining wins
   must come from frustum coverage, instancing and LOD, which is why claims 1 and 5 matter more
   than they did against the old baseline.
2. **Culled-but->4px count** must approach 0 at the reference view (baseline 9024 of 9125
   culled in forest 10000, 475 of 475 in dynamic 1500). This is the primary visual-quality
   claim; any new culling rule that keeps more objects visible raises `visible meshes` and
   must not raise `culled >4px`.
3. **Culled-but->2px count** (baseline 9125 forest 10000) is the stricter target, for LOD
   transition decisions rather than for hiding.
4. **`cull ns/entity`** at 5000 entities (baseline 21.8 forest, 48.1 urban) must not
   regress; a spatial partition should make it sub-linear in entity count, which is visible
   as `cull ms/frame` staying flat between 5000 and 10000 while `visible meshes` stays
   constant.
5. **Triangles for visible meshes** (baseline 41 772 forest 10000, 762 472 dynamic 1500) must
   drop with LOD without dropping `visible meshes` or raising `culled >4px`.
6. **Visible meshes <= total** and **batched <= naive** must stay true (asserted by default,
   so a regression fails the suite without needing a quiet machine).

## Method notes and limits

- The `culled >Npx` columns use `RenderItem.worldSize` (max world AABB edge) as the sphere
  diameter, from the same cached value the culling pass uses, at the culling loop's own
  distance. Both are what the engine acts on, so the metric is conservative: real projected
  size of a thin object is smaller than its AABB sphere.
- Physics is `null` in the timed pass, so `sleepCulled: true` body freeze/unfreeze cost is not
  included. Camera motion covers 8 m/s at 60 fps; over 30 timed frames (4 m) almost no
  visibility flips occur, so the timed frames measure steady state, while the defect scan
  covers 240 frames (32 m) to catch flips.
- Frustum culling, shadows, texture/first-frame uploads and React are out of scope. Shadow
  pass draw calls are not counted; shadow flags are inherited from the variant prototype.
