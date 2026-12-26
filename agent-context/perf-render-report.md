# Rendering rework — before and after

Measurements taken while reworking Renn's render path (r170 → r188, screen-space
culling, shared assets, instancing, viewer-fitted shadows, WebGPU meshlet backend).

**Scope of the numbers.** Everything here is CPU-side, hardware-independent or
scene-graph level, produced by the repo's own suites:
`npx vitest run src/test/scenarios/render-benchmarks.integration.test.ts`,
`src/test/scenarios/instancing.integration.test.ts`,
`src/test/scenarios/example-world-culling.integration.test.ts`, plus the loader and
shadow tests. **No browser FPS, GPU frame time or GPU memory numbers were taken.**
Those need the three-configuration benchmark that
[plan-webgpu-meshlet.md](plan-webgpu-meshlet.md) specifies and are the first item in
"still open" below. Wall-clock rows vary between runs; count rows do not.

Fixture view for the culling numbers: 1080p, 55° vertical FOV, `maxDistance` 2000.

## Culling

| Metric | Before | After |
|---|---|---|
| Rule | `worldSize / distance < minSizeDistanceRatio` (0.02) | projected CSS pixels per active camera, with hysteresis |
| Effective cut-off at 1080p/55° | ~20.7 px hidden by construction | 2 px kept (0.2 hysteresis band) |
| Forest 10000: entities hidden but still > 4 px | **9024 of 9125** | **0** |
| Forest 5000 / 1000 | 4138 / 257 | 0 / 0 |
| Urban 5000 | 1178 | 0 |
| Dynamic 1500 | 475 | 0 |
| Moving camera, worst case (forest 10000) | 9034 | 0 |
| Cull pass cost | 21.8–48.1 ns/entity (1.9–3.0 ms at 10k) | 20–33 ns/entity (0.22 ms at 10k) |
| Large objects whose centre is outside the view | dropped by the hard cap | kept (sphere surface distance + surrounding-camera exemption) |
| Cameras considered | main camera position only | main camera + HUD rear-view mirror when it renders |

`visible meshes` rises to 100% in these fixtures because every fixture object is
above 2 px inside the 2000 m cap. That is the point of the change — nothing reachable
is hidden any more — and it moves the draw-call problem to batching, below. The hard
cap remains the tool for reducing reach; it is now measured to the bounding sphere.

Self Hunt Rebuild (4266 entities, 742 imported models, the newest example world) had
`distanceCulling: false`. It now runs the pixel rule at `maxDistance` 1200: at the
default follow pose 600 entities fall below 2 px and 137 sit between 2 and 4 px,
i.e. ~14% of its draws are removable without hiding anything visible.

## Draw calls and geometry

| Metric | Before | After |
|---|---|---|
| 320-entity registry fixture (300 identical + 20 unique) | 320 draw calls | **21** (1 batch + 20 detail meshes) |
| Batch keys | nothing shareable: every entity owned its own geometry and material | geometry + material + shadow flags, ≥ 2 holders |
| 250-entity world (200 identical boxes, 50 identical spheres) | 250 geometries, 250 materials, ~2.4 MiB | **2 geometries, 2 materials, 46 KiB** |
| Imported GLTF content | per-entity (unchanged) | per-entity, documented: the import pipeline rewrites vertex data |

Batching is automatic and identity-preserving: selection, hover pick, gizmo drag,
colour and material edits, authored hide, delete, undo and distance culling each
promote or release exactly the affected entity, and the batch mirror never touches an
authoritative pose.

## Shadows

| Metric | Before | After |
|---|---|---|
| Extent source | max ground-plane extent of the world | `shadowDistance` around the camera (default 70 units, 77 m half-extent) |
| 200 m plane world at 1024² | 110 m extent, 0.215 m/texel | 0.150 m/texel |
| 1000 m plane world at 1024² | 1100 m extent, **2.148 m/texel** | **0.150 m/texel** (14× sharper) |
| Camera motion | recentred each frame, texel grid not aligned → shimmer | ortho window snapped to texels; a fixed caster keeps a constant sub-texel phase |
| Distant casters | always in the shadow pass | soft band ending outside the shadow frustum, so they leave it without popping |
| Map size | fixed 1024 | `shadowMapSize` 256–4096 |

## Diagnostics

`RenderStats` now carries total/visible/culled entities, per-level LOD counters,
instanced entities and batches, detail meshes, shadow casters, per-pass draw calls,
triangles and per-pass timings, plus the active renderer and fallback reason. The
Builder Frame Stats overlay shows them grouped under Culling / LOD / Batching /
Passes / Renderer.

## Renderer

| Item | Before | After |
|---|---|---|
| Three.js | 0.170.0 | **0.188.0** (`three-stdlib` removed) |
| Backend | `WebGLRenderer` only | `WebGLRenderer` (default) or `WebGPURenderer`, chosen per world |
| GPU-driven LOD, cluster culling, occlusion | none | `MeshletDrawingPipeline` on WebGPU |
| Depth | logarithmic (default) | logarithmic on WebGL/standard WebGPU; reversed depth on the meshlet path, which upstream requires |
| Fallback | – | any WebGPU failure returns `WebGLRenderer` with a recorded reason |

On the development machine (Chrome, `navigator.gpu` present) the meshlet path
activated with no disable warning, and `world_default` rendered identically under
WebGL, standard WebGPU and WebGPU + meshlets.

## Test-suite status

Both before and after, the same 38 files fail: the AV/policy/evolution scenario
suites and `DropdownMenu.test.tsx`. No failure was introduced in a rendering, loader,
editor or runtime file, and the migration commit was verified against an r170
control run (`4310 passed / 165 failed` both ways).

## Still open

1. **Browser benchmark of the three configurations** (WebGL, WebGPU standard, WebGPU
   meshlets) on identical worlds and a replayed camera path. This is the missing half
   of the after-report; the plan and acceptance criteria are in
   [plan-webgpu-meshlet.md](plan-webgpu-meshlet.md).
2. **Meshlet eligibility coverage**: imported GLBs, alpha-tested foliage, transparent
   and video-texture materials, skinned content, and what fraction of a real world
   actually accelerates.
3. **Rear-view mirror on WebGPU** pays a second shadow pass because that backend has
   no `shadowMap.autoUpdate`; worth freezing per frame.
4. **Default backend**: `renderBackend` defaults to `'webgl'`. Flip to `'auto'` only
   after (1) shows a win and (3) is fixed.
5. **r188 look change**: ambient light now contributes specular, so scenes and model
   thumbnails are slightly brighter. Decide whether to compensate the ambient intensity
   in world data.
6. **Occlusion culling for the WebGL fallback** and **adaptive quality** are
   unaddressed; the meshlet path covers occlusion natively.
7. **Off-screen simulation scheduling** (physics/script sleeping by activity rather
   than camera visibility) is unaddressed; rendering visibility was deliberately kept
   independent of gameplay.
