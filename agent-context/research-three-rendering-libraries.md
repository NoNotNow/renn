# Existing Three.js rendering optimization tools

Research date: 2026-12-26. Current Renn dependency is Three.js 0.170.0, using `WebGLRenderer`, and meshoptimizer 1.0.1. This is a source and compatibility assessment; no library was installed and no Renn performance measurements were taken.

## Executive recommendation

**Three.js itself now provides the most promising Nanite-like solution.** Its official `MeshletDrawingPipeline` addon shipped in r187 and is available in the latest r188 release (December 21). Prototype upgrading to r188 and `WebGPURenderer` in an isolated branch before investing further in a custom meshlet renderer. The addon is experimental even though the release is stable. Preserve the existing automatic mesh LOD cache for ordinary renderer fallback and keep a single canonical GLB per model. The pipeline does not require user-created LOD files.

## 1. Official Three.js MeshletDrawingPipeline — strongest match

[Original merged PR](https://github.com/mrdoob/three.js/pull/35191), [r187 release](https://github.com/mrdoob/three.js/releases/tag/r187), [r188 release](https://github.com/mrdoob/three.js/releases/tag/r188), [r188 exact implementation](https://raw.githubusercontent.com/mrdoob/three.js/r188/examples/jsm/pipelines/MeshletDrawingPipeline.js), [Three.js MIT license](https://github.com/mrdoob/three.js/blob/r188/LICENSE).

The official addon preprocesses compatible geometry into 64-triangle clusters with simplified levels of detail. GPU compute chooses detail by screen-space error and performs frustum, back-facing cluster and hierarchical depth-based occlusion culling. It aggregates draws using indirect GPU commands; meshes can retain their individual Three.js identities. Static `BundleGroup`s can keep transforms resident on the GPU and avoid recurring scene traversal until `needsUpdate`. Incompatible geometry/materials and devices lacking WebGPU use normal rendering. Its companion `VisibilityBufferDrawingPipeline` also rasterizes small triangles in compute; evaluate only after the standard meshlet path succeeds.

The r188 tagged code (not merely current website docs) confirms this API:

```ts
import { WebGPURenderer } from 'three/webgpu'
import { MeshletDrawingPipeline } from 'three/addons/pipelines/MeshletDrawingPipeline.js'

const renderer = new WebGPURenderer({ reversedDepthBuffer: true })
renderer.drawingPipeline = new MeshletDrawingPipeline({
  lodThreshold: 1,
  minScreenRadius: 0,
  occlusionCulling: true,
  dag: true,
  lodTransition: 0.15,
})
await renderer.init()
```

This is illustrative future r188 code, not runnable under Renn's current r170. The specified pixel threshold and transition are initial benchmark parameters, not predetermined production defaults. `dag` defaults false, but when enabled before processing it uses a cluster group directed acyclic graph allowing different portions of large geometry to select independent detail. `lodTransition` defaults zero; a positive value enables dithered transitions. `shadowLodThreshold` defaults one texel. `minScreenRadius` defaults zero, preserving small objects. The tagged source also includes impostor attachment through `setImpostor` and crossfade support; impostors still need their own generated atlas. The addon uses GPU buffers and geometry preprocessing, but no verified evidence here establishes Nanite-style out-of-core disk streaming or voxel foliage.

**Important integration constraints verified in r188 source**

- Native WebGPU backend required for acceleration. The WebGL2 backend uses conventional rendering.
- Logarithmic depth **disables** the meshlet pipeline. Renn defaults to logarithmic depth; reverse-Z (`reversedDepthBuffer`) is supported in r188, making it a plausible replacement. Validate distant terrain/z-fighting and depth-dependent shaders.
- Main meshlet path requires perspective camera and no incompatible custom render callback; global/local clipping, array camera and cube/3D render targets cause fallback. Orthographic shadow cameras are supported separately.
- Shadow meshlet acceleration is explicitly enabled for recognized shadow passes with a shadow pass material and a perspective or orthographic camera, except VSM shadow maps. Shadow-specific LOD uses projected shadow texels; occlusion and LOD dithering are disabled for the shadow pass. Cube shadow/render targets fail the earlier support check. Some class-level prose mentions custom pass fallback generally; these are the precise implementation conditions.
- Material/geometry eligibility is conservative, including unsupported shader features and blending/coverage changes. Compatible material groups may accelerate while other groups fall back. Meshlets regenerate on attribute/index changes. Test alpha-tested tree leaves, imported GLBs, transparent materials, skinned characters and shader customizations; do not assume all accelerate.
- Main and rear view need correctness/performance tests. r188 computes LOD against drawing buffer size or render-target size in `_drawBatches`, so a small scissored mirror viewport deserves attention.
- Individual render object transforms are still inspected each frame outside static bundle groups. Static membership must reflect editor changes, and should not include moving entities unless updates are explicitly handled.

The upstream PR reported an RTX 4070 demonstration with the city scene GPU time falling from 5.3 ms to 2.4 ms and CPU from 5.2 ms to 1.5 ms; the Sponza scene's GPU time instead slightly increased. These author measurements are workload-specific and do not predict Renn FPS. Prioritize measurements with unique high-poly assets, repeated foliage and occluders. [Upstream benchmark methodology](https://github.com/mrdoob/three.js/pull/35191)

## 2. `@three.ez/simplify-geometry` — reusable conventional LOD generation

MIT, repository 1.0.0, peer dependency `three >= 0.159.0`, development Node minimum 22.18.0, dependency meshoptimizer ^1.3.0. Compatible by declared range with Renn r170; locally verify build tooling and actual geometries. [Package metadata](https://raw.githubusercontent.com/agargaro/simplify-geometry/master/package.json), [API](https://github.com/agargaro/simplify-geometry).

It wraps meshoptimizer for `BufferGeometry`. `simplifyReady()`, `simplifyGeometry()` and `simplifyGeometryLOD()` generate geometry and numeric approximation error; attribute weights and seam protection help maintain visual quality. Shared or reordered vertex buffers can reduce duplicated vertex memory. Restrictions include non-indexed geometry, multiple groups/custom draw ranges, and certain interleaved or invalid attributes; these inputs throw and need adaptation. The package is recent and only version 1.0.0 in reviewed metadata, so production reliability should be checked. It could simplify Renn's in-development `lodGeometryCache` builder, but the existing direct meshoptimizer integration may already be sufficient after adding attribute-aware simplification and measured error. Neither path requires exporting separate model files.

## 3. `@three.ez/instanced-mesh` — WebGL instancing fallback with advanced features

MIT. `InstancedMesh2` adds per-instance frustum culling, dynamic instance lifecycle, per-instance visibility, dynamic BVH for culling and raycasting, distance LOD and shadow LOD. API includes `addInstances`, `removeInstances`, `computeBVH`, `addLOD`, `addShadowLOD`; supported feature examples exist. [Repository and docs](https://github.com/agargaro/instanced-mesh).

Version matters: current reviewed master/npm 0.3.16 requires Three.js >=0.186.0; older tagged r3/package 0.3.1 accepts >=0.159.0 and includes LOD/shadow LOD in its keywords. Its development types were r174. Older r2/package 0.2.0 accepts >=0.159.0 with r167-era types, but does not advertise the complete modern LOD feature set. [Current package metadata](https://raw.githubusercontent.com/agargaro/instanced-mesh/master/package.json), [r3 metadata](https://raw.githubusercontent.com/agargaro/instanced-mesh/r3/package.json), [r2 metadata](https://raw.githubusercontent.com/agargaro/instanced-mesh/r2/package.json).

The declared minimum is not proof of behavior with every shader in Renn r170. Older r3 metadata has a placeholder test script; current master shows test and regression tooling. If remaining on r170, evaluate a pinned compatible release in a benchmark and test global shader interactions, raycasting/selection, dynamic edits, disposal, shadows and the rear-view camera. Given the official pipeline, avoid adopting this dependency before determining the native fallback cost and whether a shared standard batch implementation is sufficient.

## 4. Native `THREE.BatchedMesh` and `THREE.InstancedMesh`

Already in Renn's installed r170 distribution, MIT. `BatchedMesh` supports different compatible geometries sharing materials, per-instance visibility, geometry selection via `setGeometryIdAt`, and CPU-side per-object frustum culling (`perObjectFrustumCulled` defaults true). `InstancedMesh` efficiently handles repeated geometry and materials and culls with a batch bounding volume. Use spatial cells where appropriate to avoid rendering large dispersed batches. These existing tools remain a practical WebGL fallback; no additional package is needed. [BatchedMesh API](https://threejs.org/docs/pages/BatchedMesh), [InstancedMesh API](https://threejs.org/docs/pages/InstancedMesh). Relevant APIs also checked against local `node_modules/three/src/objects/BatchedMesh.js`.

## 5. `three-mesh-bvh` — geometry picking and spatial queries

MIT, reviewed master/package 0.10.1 lists Three.js >=0.159.0, but its development types are r185. Mature repository with tests and worker APIs. It accelerates raycasting and geometry spatial queries, useful for editor selection on complex assets. A mesh triangle BVH is not a GPU visibility system; investigate scene/object-level acceleration APIs separately and pin a tested version. [Source](https://github.com/gkjohnson/three-mesh-bvh), [package metadata](https://github.com/gkjohnson/three-mesh-bvh/blob/master/package.json).

## 6. Other meshlet and occlusion projects

`three-meshlet` builds meshlet and LOD payloads from GLTF/GLB; its documented exports include `buildThreeMeshletAssetFromUrls` and `buildThreeMeshletAssetFromArrayBuffers`. Its WebGPU renderer is a separate demo, so integrating runtime visibility/materials requires more work. Source package version/license and peer dependencies could not be verified and no npm release was established by this research. Prefer official upstream pipeline. [Project API](https://github.com/seanhlewis/three-meshlet).

Meshoptimizer (already in Renn) implements meshlet construction and simplification in JS/WASM, and upstream `clusterlod.h` demonstrates Nanite-like hierarchical simplification. It supplies processing primitives, while the official Three.js addon supplies a complete integrated render path. [Meshoptimizer JS API](https://github.com/zeux/meshoptimizer/tree/master/js), [cluster LOD reference](https://github.com/zeux/meshoptimizer/blob/master/demo/clusterlod.h).

Independent production-ready drop-in WebGL occlusion integration was not established. Three.js maintainers confirm the ordinary WebGPURenderer has opt-in occlusion queries managed by applications, and local r170 common `Renderer.js` already defines `isOccluded(object)` and `occlusionTest` handling; this is not the standard WebGLRenderer and does not implement automatic cluster occlusion. The official r188 addon now integrates cluster occlusion; prefer it. [Maintainer issue](https://github.com/mrdoob/three.js/issues/32305).

## Suggested evaluation sequence

1. Isolate a Three.js r188 migration branch and audit all migration steps plus package types/three-stdlib compatibility. Preserve WebGL support through an existing renderer or standard drawing pipeline fallback, as appropriate.
2. Compare standard rendering and meshlet pipelines on the same scenes. Record GPU/CPU frame time, draw calls, triangle estimates, memory, first load and pipeline compilation time. Test WebGPU availability and feature fallback across desktop, Mac and mobile devices.
3. Test reversed depth separately, then test DAG and dither transitions with stable defaults. Audit material eligibility, viewport/mirror rendering and shadow compatibility. Verify builder picking and edits and invalidate static groups without affecting physics/script entity identity.
4. Keep current automatic whole-model LOD/instancing as fallback. Avoid manual LOD assets, redundant cluster hierarchy code or premature dependencies. Benchmark `@three.ez/simplify-geometry` only where it reduces implementation/attribute handling complexity. Adopt additional WebGL instancing/BVH dependencies only on measured benefit.

This changes the recommendation from the earlier Nanite research: Renn can evaluate a real upstream cluster-rendering implementation today instead of starting one from scratch.
