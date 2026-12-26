# WebGPU backend + MeshletDrawingPipeline (r188)

Status: **Stage A (renderer abstraction + standard WebGPU backend) done; Stage B (official meshlet
pipeline) attached and rendering, not yet benchmarked.** WebGL is still the default backend.

Supersedes the "Still outstanding for the WebGPU stage" list in
[`r188-migration-notes.md`](./r188-migration-notes.md) where the two disagree.

Code map:

| File | Role |
|---|---|
| `src/runtime/sceneRenderer.ts` | `RenderBackend`, narrow `SceneRenderer` type, `detectWebGpuSupport()`, `resolveRenderBackendSettings()`, `createSceneRenderer()`, `info` helpers, URL debug override |
| `src/types/world.ts` | `RenderBackendSetting`, `DEFAULT_RENDER_BACKEND`, `DEFAULT_MESHLET_PIPELINE`, `resolvedRenderBackend()`, `resolvedMeshletPipeline()` |
| `world-schema.json` | `world.renderBackend` (`webgl` \| `webgpu` \| `auto`), `world.meshletPipeline` (boolean) |
| `src/runtime/sceneRuntimeSessionLoad.ts` | builds the renderer through the factory (async), reports diagnostics, disposes a stale one |
| `src/runtime/sceneRuntimeSessionTeardown.ts` | `disposeSceneRenderer()` — disposes either backend, handles the WebGPU `Promise` |
| `src/components/FrameStatsOverlay.tsx` | `Renderer: WebGPU · meshlets` / `WebGL` row + fallback reason |
| `e2e/webgpu-renderer.spec.ts` | asserts WebGPU **or** a clean WebGL fallback with the reason |
| `src/runtime/sceneRenderer.test.ts` | capability/settings/info/factory tests (node-safe, no GPU) |

## 1. Backend / fallback matrix

| `world.renderBackend` (or `?renderer=`) | `navigator.gpu` + adapter | Result | Meshlet pipeline | Diagnostics |
|---|---|---|---|---|
| `webgl` / omitted (**default**) | any | `WebGLRenderer` | never | `Renderer: WebGL`, no fallback row (nothing was requested) |
| `webgpu` | adapter available | `WebGPURenderer` | attached unless `meshletPipeline: false` / `?meshlets=0` | `WebGPU · meshlets` or `WebGPU` |
| `webgpu` | no `navigator.gpu` | `WebGLRenderer` | no | `WebGL` + `fallback: navigator.gpu is unavailable (no WebGPU in this browser)` |
| `webgpu` | `requestAdapter()` → `null` | `WebGLRenderer` | no | `WebGL` + `fallback: no WebGPU adapter available` |
| `webgpu` | `requestAdapter()` rejects | `WebGLRenderer` | no | `WebGL` + `fallback: WebGPU adapter request failed: …` |
| `webgpu` | adapter available, `init()` throws | `WebGLRenderer` | no | `WebGL` + `fallback: WebGPU init failed: …` |
| `webgpu` | adapter available, `compileAsync()` rejects | `WebGLRenderer` (the WebGPU canvas is removed) | no | `WebGL` + `fallback: WebGPU init failed: …` |
| `webgpu` | adapter available, pipeline import fails | `WebGLRenderer` | no | same as above |
| `auto` | adapter available | `WebGPURenderer` | as above | as above |
| `auto` | no adapter | `WebGLRenderer` | no | `WebGL` + reason |

Rules encoded in `resolveRenderBackendSettings()` (pure, unit-tested):

- An explicit `webgl` **never** probes WebGPU: the default startup path is byte-for-byte the old one
  (no `requestAdapter()` call, no WebGPU chunk download — `three/webgpu` and
  `MeshletDrawingPipeline` are dynamic imports in separate build chunks).
- `'auto'` means "WebGPU when an adapter is available", so it degrades silently but records why.
- The meshlet flag is force-off whenever the backend resolves to WebGL; that is not a fallback and
  produces no reason.
- Any WebGPU failure never throws at the app: the factory catches, cleans up its half-built canvas
  and constructs `WebGLRenderer` instead.

Debug overrides (read once per page load, memoized; documented in the module header):

```
/renn/?renderer=webgpu|webgl|auto
/renn/?meshlets=0|1
```

The factory also annotates its canvas with `data-renderer`, `data-meshlets` and (on fallback)
`data-renderer-fallback`, which is what the e2e spec and browser debugging read.

## 2. Settings and defaults

| Setting | Schema | Type | Default | Notes |
|---|---|---|---|---|
| `world.renderBackend` | `renderBackend` | `'webgl' \| 'webgpu' \| 'auto'` | `'webgl'` | unknown values fall back to `'webgl'` (old/hand-edited documents) |
| `world.meshletPipeline` | `meshletPipeline` | boolean | `true` | only meaningful when the backend resolves to WebGPU; ignored on WebGL and on the standard WebGPU path when set to `false` |

Both are optional and accepted by `world-schema.json` (`additionalProperties: false`), verified by
`src/schema/validate.test.ts`. Changing either restarts the runtime
(`buildSceneRuntimeRestartKey` includes them), same as `logarithmicDepthBuffer`.

Meshlet pipeline parameters (production starting point, `MESHLET_PIPELINE_PARAMETERS` in
`sceneRenderer.ts`):

| Parameter | Value | Why |
|---|---|---|
| `lodThreshold` | `1` | Research starting point: one pixel of projected error. |
| `dag` | `true` | Cluster-group DAG lets large geometry pick detail per region; must be set before geometry is processed. |
| `lodTransition` | `0.15` | 15 % of `lodThreshold` as a dithered crossfade; hides LOD popping that would otherwise need a per-world exception. |
| `occlusionCulling` | `true` | Hierarchical depth culling of clusters — the main draw of the pipeline. |
| `minScreenRadius` | `0` | Renn already culls by projected pixels (`distanceCulling`, `minScreenPixels`); a second radius rule would fight it. Revisit after benchmarking. |

`shadowLodThreshold` (default 1 texel), `transitionScreenRadius` (0), `coarseScreenRadius` (0),
`depthPrepass` (false) and impostors are left at upstream defaults: none of them was measured yet.

## 3. Why WebGL stays the default

- WebGL is what every existing world, benchmark and screenshot was taken on; the migration notes
  already recorded shader/look differences from r170 → r188 that must not be compounded by a backend
  switch.
- The WebGPU path is new in Renn (renderer, materials through node materials, second render pass for
  the rear-view mirror, reversed depth) and has **no measurements yet**. Flipping the default before
  the benchmark plan below runs would be a behaviour change without evidence.
- Meshlet acceleration is workload dependent: upstream reports a city scene 5.3 ms → 2.4 ms GPU but a
  *slower* Sponza. Renn's worlds are a mix of primitives, imported GLBs and instanced props; what
  accelerates is decided per geometry/material at runtime.
- Flipping the default later is a one-line change: `DEFAULT_RENDER_BACKEND = 'auto'` (or `'webgpu'`)
  in `src/types/world.ts`.

## 4. What the meshlet path requires (and how Renn satisfies it)

Read from the r188 source `node_modules/three/examples/jsm/pipelines/MeshletDrawingPipeline.js`:

- **Native WebGPU backend.** `renderer.backend.isWebGPUBackend === true`; `WebGPURenderer`'s WebGL2
  fallback backend does ordinary drawing.
- **No logarithmic depth.** `renderer.logarithmicDepthBuffer === true` disables the pipeline, so a
  meshlet renderer is built with `reversedDepthBuffer: true` instead and the world's
  `logarithmicDepthBuffer` setting is **ignored on that path** (honoured on WebGL and on the
  standard WebGPU path). Three disables `logarithmicDepthBuffer` itself when reversed depth is on.
  Reverse-Z gives comparable far-field precision; z-fighting at distance must still be validated per
  world (see "Unverified").
- **No clipping planes**, global (`renderer.clippingPlanes`) or `localClippingEnabled`. Renn sets
  neither anywhere in `src/`.
- **No custom render-object function** (`renderer.getRenderObjectFunction() === null`). Renn never
  calls `setRenderObjectFunction`.
- **Perspective main camera.** `camera.isPerspectiveCamera === true`; otherwise the whole path is
  off. `SceneView` always renders the scene `PerspectiveCamera` (orthographic shadow cameras are
  handled inside the pipeline).
- **No `ArrayCamera`, no cube/3D render targets** in the draw call. The frame path renders to the
  canvas only (no `setRenderTarget` anywhere in `src/`).
- **VSM shadow maps unsupported.** Renn sets `PCFShadowMap`, which the pipeline accelerates.
- Per-object eligibility is conservative: opaque/alpha-tested, front/double sided, material nodes
  that do not change geometry, coverage or draw output. Ineligible objects (and objects whose
  geometry has not been processed yet) draw through the regular pipeline, so a miss is a perf miss,
  not a visual bug.
- Static `BundleGroup`s are not used by Renn yet: every mesh transform is still inspected on the CPU
  each frame, which is the documented cost of the non-bundled path.

Each of these is commented at the point that respects it: the pipeline construction and options in
`sceneRenderer.ts`, the single main-pass `render()` call in `sceneFrameLoop.ts`, the scissored
second pass in `rearViewMirror.ts`.

## 5. Backend differences handled in one place

| Concern | WebGL | WebGPU | Handled by |
|---|---|---|---|
| Draw calls | `info.render.calls` (since last reset) | `info.render.drawCalls` (per frame); `calls` is cumulative since start | `rendererDrawCalls()` |
| Triangles | `info.render.triangles` | `info.render.triangles` | `rendererTriangles()` |
| Geometries | `info.memory.geometries` | `info.memory.geometries` | `rendererGeometryCount()` |
| Per-pass reset | `info.reset()`, `autoReset = false` | same API | `resetRendererInfo()` |
| Viewport/scissor origin | bottom-left (GL) | top-left | `rendererViewportY()` |
| Shadow map freeze for the mirror pass | `shadowMap.autoUpdate = false` | no such switch; shadows re-render per `render()` | `read/writeShadowAutoUpdate()` |
| Dispose | sync | `Promise<void>` | `disposeSceneRenderer()` |
| Texture warm-up | `initTexture()` | `initTexture()` | optional member on `SceneRenderer` |

`modelPreview.ts` deliberately keeps a raw `WebGLRenderer`: thumbnails render once and call
`canvas.toBlob()`, and must not depend on WebGPU availability or warmth.

## 6. Verified on this machine vs still unverified

Verified (M-series Mac, Chrome via Playwright `channel: 'chrome'`):

- `navigator.gpu` is present and `?renderer=webgpu` builds a **WebGPU** renderer;
  `data-renderer="webgpu"`, `data-meshlets="1"`, no fallback attribute.
- The meshlet pipeline attaches before `init()` and does not get disabled: no
  `MeshletDrawingPipeline: Meshlet drawing is disabled …` warning in the console for
  `?example=world1` / `?example=world_default`.
- WebGL default (`/?`), WebGPU standard (`?meshlets=0`) and WebGPU meshlets (`?meshlets=1`) produce
  visually identical frames of the same world after the same settle time (screenshots within 1 % of
  each other's byte size, same scene/camera/HUD), i.e. the meshlet path does not corrupt transforms,
  depth or colours.
- Unit tests cover resolution, capability probe, both `info` shapes, viewport-y, shadow-autoUpdate,
  factory fallback (unavailable / `init()` throws / `compileAsync()` rejects).
- `?renderer=webgpu` with no WebGPU in the browser is only covered by unit tests here (this machine
  has WebGPU); the e2e spec asserts that branch when a browser without `navigator.gpu` runs it.

Unverified / open:

- **No performance numbers at all** (see §7). Whether meshlets help Renn worlds is unknown.
- Per-object meshlet acceleration ratio: `meshletPipeline.info` (`clusters`, `triangles`,
  `transitionClusters`, `lodBias`) is not surfaced in the UI yet, so "attached and rendering" is
  proven but "these N meshes drew as clusters" is not.
- Reversed depth instead of logarithmic depth on meshlet worlds: far-plane z-fighting on the large
  terrain/ground planes has not been compared side by side.
- Materials beyond the primitives probed: imported GLBs, alpha-tested foliage, transparent
  materials, `VideoTexture` maps, texture-painted materials, skinned/`InstancedMesh` props.
- Rear-view mirror on WebGPU: the pane renders, but the pass costs a second shadow pass (no
  `autoUpdate` switch) and per-frame LOD is computed against the drawing-buffer size, so small panes
  may over-detail. Needs a correctness + cost check.
- Builder interactions on WebGPU: gizmo picking (raycasting is CPU-side, expected fine), CSS2D
  overlays, fullscreen, device-lost recovery (`renderer.onDeviceLost` is not wired).
- Mobile/other browsers: only desktop Chrome on this machine was probed.
- `renderer.info.autoReset = false` plus manual reset is verified for the WebGL counters before this
  stage; on WebGPU the per-frame `drawCalls`/`triangles` semantics were read from source, not yet
  validated against a live HUD reading.

## 7. Benchmark plan: three configurations, identical worlds and camera paths

Configurations (only the backend differs):

| # | URL | Meaning |
|---|---|---|
| A | `/renn/?example=<world>&renderer=webgl` | baseline, shipping path |
| B | `/renn/?example=<world>&renderer=webgpu&meshlets=0` | WebGPU standard pipeline (reversed/log depth per world) |
| C | `/renn/?example=<world>&renderer=webgpu&meshlets=1` | WebGPU meshlet pipeline |

Worlds (identical JSON, identical assets, nothing edited between runs):

1. `world_default` — mixed primitives + imported props, small.
2. `world1` — the larger shipped scene (boxes/props, dynamic bodies).
3. A heavy unique-mesh world (imported GLB with > 100k triangles) — the case meshlets exist for.
4. A repeated-geometry world (the same GLB instanced many times) — the case `InstancedMesh`
   batching already covers; expected to be where meshlets *lose*.

Method:

1. Fresh browser context per run (`browser.newContext()`), 1600×900, `--enable-unsafe-webgpu` not
   needed on this machine.
2. Same camera path in every run: do **not** rely on the restored editor pose. Load the world, switch
   to Builder free-fly, then replay a fixed key sequence (e.g. `W` 2 s, `D` 1 s, mouse-drag 200 px
   right) with `page.keyboard`/`page.mouse`, or better: drive `SceneView` through the exposed handle
   to set identical camera poses per sampled frame.
3. Freeze the simulation (`gameFrozen`) so physics does not perturb the comparison, and disable the
   rear-view mirror in the first pass (it is a second pass and hides differences).
4. Warm-up: 120 frames discarded (shader compile, meshlet processing, `compileAsync`).
5. Measure 600 frames per configuration and record, from the frame-stats overlay / `RenderStats`:
   - `mainRenderMs`, `rearViewRenderMs`, `render` total, frame ms and fps,
   - `drawCalls`, `triangles`, `geometries` (per backend through the helpers),
   - memory: `renderer.info.memory` (WebGPU exposes `total`, `programsSize`, `texturesSize`),
   - first-frame cost of `WebGPURenderer.init()` + `compileAsync()` (meshlet geometry processing).
6. Repeat each configuration 3× and take the median; rotate the configuration order to cancel
   thermal drift.
7. Acceptance: C must beat A on the heavy unique-mesh world by a margin larger than the run-to-run
   spread on *both* GPU and CPU frame time, and must not lose more than ~5 % on `world_default`.
   If C loses on the repeated-geometry world, record it — that world should stay on WebGL.

Open questions the benchmark has to answer before the default flips:

- Which value of `lodThreshold` / `lodTransition` / `minScreenRadius` is actually best (start from
  §2 and sweep one at a time)?
- Is `dag: true` worth its processing cost on Renn-sized meshes?
- Does the rear-view mirror need to be disabled or downscaled on the WebGPU path?
- Does reversed depth suffice where logarithmic depth is used today (visual A/B on the far plane)?
