# Three.js r170 → r188 migration notes

Migration stage only: dependency bump + code compatibility. `WebGLRenderer` stays; the
`WebGPURenderer` / `MeshletDrawingPipeline` swap is the next stage and depends on this one.
Sources read: official migration guide sections 170→171 … 187→188, and the r188 addon sources in
`node_modules/three/examples/jsm/`.

## Versions

| Package | Before | After |
| ------- | ------ | ----- |
| `three` | `^0.170.0` | `^0.188.0` (resolved 0.188.0) |
| `@types/three` | `^0.170.0` | `^0.188.0` (resolved 0.188.0) |
| `three-stdlib` | `^2.36.1` | **removed** (its only use was `GLTFLoader`) |

`three@0.188.0` ships `build/three.webgpu.js`, `build/three.tsl.js` (subpaths `three/webgpu`,
`three/tsl`) and `examples/jsm/pipelines/{MeshletDrawingPipeline,VisibilityBufferDrawingPipeline}.js`.
It still ships no types of its own, hence `@types/three`; that package maps the same subpaths and
already declares `three/webgpu`, `three/tsl` and both pipeline addons, so the next stage gets real
types for the pipeline options.

## Breaking changes that touched Renn

1. **`three-stdlib` `GLTFLoader` → official addon** (7 files: `src/loader/createPrimitive.ts`,
   `src/loader/assetResolverImpl.ts` (type-only), `src/utils/modelPreview.ts`,
   `src/utils/bakeSimplifiedModelAsset.ts` + its test, and the two trimesh scenario tests).
   Only `load(url, onLoad, onProgress, onError)`, `loadAsync(url)` and `parseAsync(buffer, '')` are
   used; all three have the same signature in the r188 official loader, so call sites are unchanged.
   Renn sets up no DRACO/KTX2/Meshopt decoder, so nothing else had to move. With that, nothing
   imported `three-stdlib` any more and the dependency was dropped.
2. **`Controls.connect()` requires a DOM element** (r175) — `src/editor/transformGizmoController.ts`
   called `controls.connect()` with no argument, which throws in r188 (`undefined.addEventListener`).
   Now `controls.connect(p.domElement)`, which also reproduces the r170 behaviour of re-registering
   the gizmo's canvas listeners after the others (selection listener still registers last).
3. **`SimplifyModifier` rewritten and `modify()` is async** (r186) — `src/utils/meshSimplifier.ts`.
   The `simplifyModifier` backend is called from synchronous paths (`createColliderDesc` runs during
   the synchronous Rapier world build), so the async addon cannot be awaited there. The backend is
   now a local count-driven, UV-weighted `MeshoptSimplifier.simplifyWithAttributes` call that mirrors
   the r188 addon (same algorithm family, same output shape: indexed, compacted). `simplifyGeometry`
   therefore stays synchronous and every call site is untouched.
4. **`PCFSoftShadowMap` removed for `WebGLRenderer`** (deprecated r182, removed r188 — it warns and
   resolves to `PCFShadowMap`, which now uses the soft PCF path) — `src/runtime/sceneRuntimeSessionLoad.ts`
   now sets `THREE.PCFShadowMap`. This is the value r188 forces anyway; it just avoids the warning.
5. **`CapsuleGeometry` `length` parameter renamed to `height`** (r176, same value) — only the drift
   guard in `src/loader/createPrimitive.test.ts` read `geometry.parameters`, so only that expectation
   changed. No production code reads geometry parameters.
6. Doc comments that described the old backends updated: `src/types/world.ts`
   (`SimplificationAlgorithm`), `src/loader/lodGeometryCache.ts`. The Performance booster select still
   labels the option "Fast (Three.js modifier)" — the stored value stays `simplifyModifier`.

## Migration-guide entries checked and not applicable

No hits anywhere in `src/` for: `ColorManagement.fromWorkingColorSpace`/`toWorkingColorSpace`
(r177), `Clock`/`Timer` (r174/r179/r183), `FileLoader`/`ImageBitmapLoader` return value (r184),
`toTrianglesDrawMode` (r186), `Source`/`TextureSource` (r186), `Sky`/`SkyMesh` (r183/r186 — Renn's sky
is a hand-built dome in `src/hooks/useSkyDome.ts`), `LightProbe`/`LightProbeGenerator` (r188),
`Float16BufferAttribute` (r188), `Object3D.DEFAULT_MATRIX_AUTO_UPDATE` (r188), `PMREMGenerator`,
`RGBELoader`/`RGBMLoader`, `MultiplyBlending`/`SubtractiveBlending`, and every pass/shader removed in
r188 (`SSRPass`, `SSAOPass`/`GTAOPass`, `TAARenderPass`, `GammaCorrectionShader`, `Refractor`,
`Water2`, `SavePass`, …) — Renn has no `EffectComposer` pipeline at all.

- `Object3D.updateWorldMatrix()` now honours `matrixWorldNeedsUpdate` (r185): the only
  `matrixAutoUpdate = false` site (`src/runtime/instanceBatches.ts`) calls `updateMatrix()`, which
  sets that flag, so batch world matrices still update.
- `WebGLRenderer.setViewport()/setScissor()` no longer scale by pixel ratio when a render target is
  bound (r187): `src/runtime/rearViewMirror.ts` writes viewport/scissor on the canvas only, and Renn
  has no `WebGLRenderTarget` anywhere.
- `GLTFExporter` parent-node ordering / JSON format 4.7 (r177): the export path
  (`bakeSimplifiedModelAssetBlob`) is verified by round-trip tests, no golden bytes.

## Behaviour that does differ, from upstream shader changes

These are three.js changes, not Renn edits; they cannot be reverted without forking shaders:

- r181: PBR indirect specular + energy conservation → `MeshStandardMaterial`/`MeshPhysicalMaterial`
  get a little brighter, mostly at roughness > 0.5.
- r188: `AmbientLight` (and `HemisphereLight`) now contribute specular to Standard/Physical, so metals
  are no longer black and rough surfaces brighten at grazing angles. Renn always adds one ambient
  light (`src/loader/loadWorld.ts`, intensity 1; `src/utils/modelPreview.ts`, 0.8), so every scene and
  every thumbnail is affected. If the look must be restored, lower that light's intensity — data
  change, decide in a follow-up.
- r182/r188: shadows now render through `PCFShadowMap` instead of the removed `PCFSoftShadowMap`, so
  shadow edges/filtering differ slightly from r170.
- Not applicable here: r187 PMREM quality and r188 multi-bounce AO only matter with an environment
  map / `aoMap`, and Renn uses neither.

## Verification (this stage)

- `npx tsc --noEmit -p tsconfig.app.json` clean.
- `npm run build` succeeds (official addons resolve; no manual alias needed).
- `npx vitest run`: 165 failed / 4310 passed / 82 skipped of 4557 — the same pre-existing
  AV/policy/evolution failures plus `DropdownMenu.test.tsx`, same 38 files, no new failure and no
  failure in a rendering/loader/editor/runtime file. Two caveats when re-running this measurement:
  those AV scenario suites are CPU-load sensitive (concurrent builds inflate the count), and
  `src/policyEvolution/wfCandidateWorlds.test.ts` is order dependent — 83 tests, 7 failing inside a
  parallel full run but 80 failing in isolation, on r170 *and* r188 (it does not import three), which
  is why a plain console full run reports ~238. Control: the same working tree on r170 reports 239.
- `three/webgpu`, `three/tsl` and `MeshletDrawingPipeline` were probed once with a throwaway import
  (deleted afterwards): the production bundle grows from 2.94 MB to 3.76 MB raw (+238 kB gzip), so
  they resolve and bundle cleanly in Vite.

## Still outstanding for the WebGPU stage

The backend abstraction and the meshlet attach landed afterwards: see
[`plan-webgpu-meshlet.md`](./plan-webgpu-meshlet.md) for the current state, the fallback matrix and the
benchmark plan. The list below is kept as the r188-stage checklist; items resolved there are noted inline.

- **Logarithmic depth conflicts with the meshlet pipeline.** Renn defaults
  `logarithmicDepthBuffer: true` (`resolvedLogarithmicDepthBuffer`). The meshlet path needs
  `WebGPURenderer({ reversedDepthBuffer: true })` instead, so the world/camera setting, the far-plane
  precision for distant terrain and any depth-dependent shader need re-validation. `WebGLRenderer`'s
  `reverseDepthBuffer` option was renamed `reversedDepthBuffer` in r179 and is available now.
- **Renderer swap is untouched**: `new THREE.WebGLRenderer({ antialias, logarithmicDepthBuffer })`
  in `src/runtime/sceneRuntimeSessionLoad.ts` and `src/utils/modelPreview.ts` is unchanged on purpose.
- **Meshlet eligibility limits** (from `research-three-nanite-rendering.md`): perspective camera only,
  no clipping/array camera/cube render targets, orthographic shadow cameras handled separately, VSM
  unsupported, conservative material/geometry eligibility, static `BundleGroup` membership must track
  editor edits, and the rear-view scissored pane needs a correctness/perf check.
- `three-stdlib` removal also removes its bundled loader variants; if a future model needs
  DRACO/KTX2/Meshopt compression, use the official `three/addons/loaders/*` versions.
