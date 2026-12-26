# Nanite and automatic level of detail for Renn

Research date: 2026-12-26. Primary sources are linked below. This is a technical direction assessment, not an implementation or measured Renn benchmark.

## What Unreal Engine actually does

Nanite, introduced with UE5, lets an artist import one detailed source mesh. Its build step generates a hierarchy of progressively simplified triangle clusters. The renderer selects clusters according to projected geometric error and visibility, with boundaries coordinated to avoid cracks. An object can display different detail levels across its surface. Compressed geometry pages are brought into memory as needed. The GPU-driven rendering path avoids traditional per-object draw submission and handles fine-grained frustum and occlusion culling. Artists no longer have to manually author a chain of LOD models for Nanite-supported geometry, although Nanite still builds and stores multiple internal representations and can generate a fallback mesh for unsupported rendering paths. [Epic Nanite overview](https://dev.epicgames.com/documentation/en-us/unreal-engine/nanite-virtualized-geometry-in-unreal-engine), [Epic engineers' SIGGRAPH 2021 deep dive](https://advances.realtimerendering.com/s2021/Karis_Nanite_SIGGRAPH_Advances_2021_final.pdf)

The current Epic release announcement confirms UE 5.8 was released in June 2026. Epic also publishes 5.9-labeled documentation, so features described there should be checked against the exact release before relying on them. [UE 5.8 release announcement](https://www.unrealengine.com/news/unreal-engine-5-8-is-now-available)

## New foliage developments

Nanite Foliage extends the system beyond conventional triangle simplification. Its assemblies reuse small detailed parts, such as branches and leaves, across vegetation assets. Its voxel representation preserves the silhouette and density of fine disconnected geometry at distance, with specialized rasterization and shading. For each simplification stage, the builder can switch to a voxel representation when its error is lower than a triangle representation. Epic reports large memory/storage savings in its Witcher 4 technical demonstration; these are specific to its assets and renderer, not transferable FPS guarantees. [Epic Nanite Foliage](https://dev.epicgames.com/documentation/en-us/unreal-engine/nanite-foliage)

UE 5.8's Procedural Vegetation Editor produces assets with these techniques, including animated vegetation. Epic labels its workflow experimental and documents compatibility changes from 5.7 to 5.8. [Epic Procedural Vegetation Editor](https://dev.epicgames.com/documentation/en-us/unreal-engine/procedural-vegetation-editor-in-unreal-engine)

## What is feasible in Renn today

Renn uses Three.js 0.170.0 and WebGLRenderer. It already depends on meshoptimizer 1.0.1, whose JS/WASM APIs include `MeshoptSimplifier.simplifyWithAttributes`, `MeshoptClusterizer.buildMeshlets`, and cluster bounds. Upstream meshoptimizer also maintains a C++ `clusterlod.h` example/library for hierarchical cluster simplification; it is a useful reference rather than a complete browser renderer. The local JS 1.0.1 clusterizer does not expose every function described by newer upstream docs. [meshoptimizer JS API](https://github.com/zeux/meshoptimizer/tree/master/js), [cluster LOD reference](https://github.com/zeux/meshoptimizer/blob/master/demo/clusterlod.h)

Existing code has useful foundations:

- `src/utils/meshSimplifier.ts` uses meshoptimizer and falls back to Three.js SimplifyModifier.
- `src/utils/bakeSimplifiedModelAsset.ts` exports a replacement GLB under the same asset ID as part of the existing Performance booster. Its destructive asset bake is different from generating a derived rendering cache.
- `src/loader/lodGeometryCache.ts` (currently being developed) creates shared simplified render geometries, avoids blocking frame-path LOD requests, and keeps physics independent. This is compatible with the one-source-asset goal. It currently quantizes target triangle fractions and stores a relative simplification tolerance; it drops some source attributes. Inspect actual measured simplification error, normal/tangent preservation, UVs and material boundaries before relying on it for all models.

## Recommended architecture

### Phase A: automatic LOD, no author-facing LOD files

Keep one canonical GLB per model. Generate derived geometry once per asset/configuration on import, load or in a worker. Cache it in memory and optionally IndexedDB, keyed by source content hash, simplifier version and settings; bound both memory and disk usage. Rebuild when source or simplification version changes. Export canonical assets as before; generated data can be an optional acceleration cache. Keep a usable source/coarse fallback while the cache builds.

Choose detail by projected geometric error in pixels, accounting for model scale and camera projection. For perspective, a first-order estimate is `errorPx ≈ worldError * viewportHeight / (2 * tan(verticalFov/2) * depth)`, using conservative nearest depth/bounds for large or close objects and an orthographic-specific calculation. Measure actual simplifier error where feasible; avoid taking triangle ratio alone as a fidelity proxy. Add hysteresis and only apply invisible-size culling when warranted. Batch/instance geometry variants by spatial region and material. This captures the user-facing Nanite advantage without redesigning the renderer immediately.

### Phase B: optional cluster-hierarchy prototype

For high-poly opaque static geometry, generate meshlets, group neighbors, simplify while locking shared boundaries, recluster and retain hierarchy bounds/error. Traverse per camera until each chosen group falls within the error budget. Switch compatible groups together, preserve material/UV seams and measure cracks. Combine with frustum and conservative occlusion tests. Avoid creating a Three.js Mesh per cluster, which would multiply CPU traversal and draw calls. Benchmark aggregated draws against automatic whole-mesh LOD and instancing on both heavy unique assets and forests; only expand if it wins. Foliage also needs area/coverage preservation, or a separately tested procedural impostor/voxel strategy; ordinary surface simplification can thin foliage.

### Phase C: WebGPU research branch

A complete Nanite-style path needs GPU hierarchy traversal, visibility tests (e.g. hierarchical depth), indirect draw/cluster batching, compressed storage, progressive page residency and a custom render pipeline. WebGL lacks native compute shaders and GPU-driven indirect drawing, so CPU-driven cluster selection can easily cost more than it saves. WebGPU offers compute and indirect draws, making a substantial subset possible, but it does not supply Nanite automatically. Current Three.js WebGPURenderer provides WebGL2 fallback and a node-material/TSL system, but migrating from Renn's pinned older Three.js renderer requires a compatibility audit of materials, mirrors, shadows, selection, overlays, texture handling and target browsers. Validate the GPU prototype independently and keep the standard rendering path available. [WebGPU specification](https://www.w3.org/TR/webgpu/), [Three.js WebGPURenderer](https://threejs.org/manual/pages/webgpurenderer), [Epic Nanite technical details](https://dev.epicgames.com/documentation/en-us/unreal-engine/nanite-technical-details)

## Decision for the active optimization work

Do not create a required separate LOD GLB file or schema field per model. Continue automatic shared derived LOD with projected error, safe fallback and measured performance. Preserve source/collider semantics, instancing, spatial partitioning and diagnostics. Treat cluster LOD and voxel foliage as distinct research prototypes. This keeps Renn's asset workflow aligned with the lesson from Nanite and leaves room to evolve toward virtualized geometry when the measured workload justifies it.
