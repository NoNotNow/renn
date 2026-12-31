/**
 * Renderer factory and the narrow renderer surface the runtime codes against.
 *
 * Two GPU backends live behind {@link SceneRenderer}:
 *
 * - `'webgl'` — `THREE.WebGLRenderer` (today's renderer, still the default),
 * - `'webgpu'` — `WebGPURenderer`, optionally with the official
 *   `MeshletDrawingPipeline` (cluster LOD + GPU culling, r187+).
 *
 * Everything the runtime does with the renderer (sizing, shadow flags, viewport/scissor for the
 * rear-view mirror, `info` counters) goes through this module, so gameplay, physics, scripts and
 * picking never learn which backend is active. `info` differences are hidden by
 * {@link rendererDrawCalls} / {@link rendererTriangles} / {@link rendererGeometryCount} —
 * `WebGLRenderer` reports `calls`/`triangles` since the last reset, `WebGPURenderer` reports
 * `calls` cumulatively but `drawCalls`/`triangles` per frame.
 *
 * ## Debug overrides (read once per page load, before any world is loaded)
 *
 * ```
 * /renn/?renderer=webgpu     force the WebGPU backend (falls back to WebGL with a reason)
 * /renn/?renderer=webgl      force WebGL, ignoring the world's `renderBackend`
 * /renn/?renderer=auto       WebGPU when an adapter is available, else WebGL
 * /renn/?meshlets=0          disable the meshlet pipeline (WebGPU standard path)
 * /renn/?meshlets=1          enable it even if the world sets `meshletPipeline: false`
 * ```
 *
 * The override exists so benchmarks can force a configuration without editing a world document.
 * It is parsed once and memoized: no per-frame work, no allocation on the frame path.
 *
 * ## Failure policy
 *
 * Every WebGPU problem (no `navigator.gpu`, no adapter, `init()` throws, pipeline import or
 * `compileAsync()` rejects) falls back to `WebGLRenderer` silently. The reason is returned to the
 * caller (`fallbackReason`) and shown in the frame stats overlay; it is never thrown at the app and
 * never leaves a blank canvas.
 */

import * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { disposeRearViewSurface } from '@/runtime/rearViewSurface'
import { resolveSceneViewportSize } from '@/runtime/sceneViewportSize'
import {
  resolveExposureSettings,
  resolvedLogarithmicDepthBuffer,
  resolvedMeshletPipeline,
  resolvedPixelRatio,
  resolvedRenderBackend,
  type ExposureToneMapping,
  type RenderBackendSetting,
  type ResolvedExposure,
  type WorldSettings,
} from '@/types/world'

/** Concrete backend, i.e. the world setting after `'auto'` has been resolved. */
export type RenderBackend = Exclude<RenderBackendSetting, 'auto'>

/**
 * The renderer members the runtime uses. Deliberately narrow: a new backend only has to provide
 * these to be usable, and every call site stops depending on `WebGLRenderer` specifics.
 */
export interface SceneRenderer {
  readonly domElement: HTMLCanvasElement
  readonly info: SceneRendererInfo
  readonly shadowMap: { enabled: boolean; type: number; autoUpdate?: boolean }
  /**
   * three.js tone-mapping curve (`NoToneMapping` unless the world opts into `exposure`). Both
   * backends expose it; values are three's `ToneMapping` constants.
   */
  toneMapping: number
  /** Exposure multiplier applied before the curve; 1 = untouched. Driven by camera exposure. */
  toneMappingExposure: number
  autoClear?: boolean
  setSize(width: number, height: number, updateStyle?: boolean): void
  setPixelRatio(value?: number): void
  getSize(target: THREE.Vector2): THREE.Vector2
  setViewport(x: number, y: number, width: number, height: number): void
  setScissor(x: number, y: number, width: number, height: number): void
  setScissorTest(enable: boolean): void
  /** Optional for renderer adapters that support the low-resolution mirror surface. */
  getRenderTarget?(): THREE.RenderTarget | null
  setRenderTarget?(target: THREE.WebGLRenderTarget | null): void
  render(scene: THREE.Object3D, camera: THREE.Camera): void
  /** `WebGPURenderer.dispose()` is async; callers use {@link disposeSceneRenderer}. */
  dispose(): void | Promise<void>
  /** Uploads a texture ahead of the first draw; both backends expose it. */
  initTexture?(texture: THREE.Texture): void
}

export interface SceneRendererInfoRender {
  /** `WebGLRenderer`: draw calls since the last reset. `WebGPURenderer`: since the renderer started. */
  calls: number
  /** `WebGPURenderer` only: render calls of the current frame. */
  frameCalls?: number
  /** `WebGPURenderer` only: draw calls of the current frame (the per-pass counter). */
  drawCalls?: number
  /** Triangles since the last reset (WebGL) / of the current frame (WebGPU). */
  triangles: number
}

export interface SceneRendererInfo {
  autoReset: boolean
  render: SceneRendererInfoRender
  memory: { geometries: number }
  reset(): void
}

/** What the frame stats overlay reports about the active backend. */
export interface RendererDiagnostics {
  backend: RenderBackend
  meshlets: boolean
  /** Why a WebGPU request was served by WebGL, `null` when the request was honoured. */
  fallbackReason: string | null
}

export interface CreatedSceneRenderer extends RendererDiagnostics {
  renderer: SceneRenderer
}

// ---------------------------------------------------------------------------------------------
// Capability probe
// ---------------------------------------------------------------------------------------------

export interface WebGpuSupport {
  available: boolean
  /** Human-readable reason for `available: false`; surfaced in diagnostics. */
  reason: string | null
}

const WEBGPU_NOT_PROBED: WebGpuSupport = {
  available: false,
  reason: 'WebGPU support was not probed (backend not requested)',
}

/** Minimal structural view of `navigator.gpu`; the DOM lib does not ship WebGPU types. */
interface GpuAdapterLike {
  readonly info?: unknown
}
interface GpuLike {
  requestAdapter(options?: unknown): Promise<GpuAdapterLike | null>
}
type NavigatorWithGpu = Navigator & { gpu?: GpuLike }

function errorReason(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error.length > 0) return error
  return 'unknown error'
}

/**
 * Whether this browser can build a WebGPU renderer, plus a reason when it cannot.
 *
 * `three/addons/capabilities/WebGPU.js` exists but only returns a boolean, resolves the adapter
 * once at module-evaluation time (top-level await) and therefore cannot say *why* WebGPU is
 * unavailable — which is the part diagnostics need. Probing `navigator.gpu.requestAdapter()`
 * ourselves keeps the reason, guards for an absent `navigator.gpu`, and never throws.
 */
export async function detectWebGpuSupport(): Promise<WebGpuSupport> {
  const gpu = typeof navigator === 'undefined' ? undefined : (navigator as NavigatorWithGpu).gpu
  if (!gpu || typeof gpu.requestAdapter !== 'function') {
    return { available: false, reason: 'navigator.gpu is unavailable (no WebGPU in this browser)' }
  }
  try {
    const adapter = await gpu.requestAdapter()
    if (!adapter) return { available: false, reason: 'no WebGPU adapter available' }
    return { available: true, reason: null }
  } catch (error) {
    return { available: false, reason: `WebGPU adapter request failed: ${errorReason(error)}` }
  }
}

// ---------------------------------------------------------------------------------------------
// Settings resolution
// ---------------------------------------------------------------------------------------------

export interface ResolveRenderBackendInput {
  settings?: Pick<WorldSettings, 'renderBackend' | 'meshletPipeline'>
  /** Result of {@link detectWebGpuSupport}; only consulted when WebGPU is requested. */
  support?: WebGpuSupport
  /** `?renderer=` override, `null`/omitted when absent. Wins over the world setting. */
  backendOverride?: RenderBackendSetting | null
  /** `?meshlets=` override, `null`/omitted when absent. */
  meshletOverride?: boolean | null
}

export interface ResolvedRenderBackendSettings {
  /** Backend the world (or the URL override) asked for. */
  requested: RenderBackend
  /** Backend to construct: `'webgpu'` only when it was requested *and* is available. */
  backend: RenderBackend
  /** Attach the meshlet pipeline: only on the WebGPU backend, and only when enabled. */
  meshlets: boolean
  /** Why a WebGPU request degraded to WebGL, `null` otherwise. */
  fallbackReason: string | null
}

/**
 * Pure resolution of world settings + capability into what to build. No DOM, no GPU call.
 */
export function resolveRenderBackendSettings(
  input: ResolveRenderBackendInput = {},
): ResolvedRenderBackendSettings {
  const requestedSetting = input.backendOverride ?? resolvedRenderBackend(input.settings)
  const meshletsEnabled = input.meshletOverride ?? resolvedMeshletPipeline(input.settings)

  if (requestedSetting === 'webgl') {
    // The default path: nothing was asked for, so there is nothing to fall back from.
    return { requested: 'webgl', backend: 'webgl', meshlets: false, fallbackReason: null }
  }

  const support = input.support ?? WEBGPU_NOT_PROBED
  if (!support.available) {
    return {
      requested: 'webgpu',
      backend: 'webgl',
      meshlets: false,
      fallbackReason: support.reason ?? 'WebGPU is unavailable',
    }
  }

  return { requested: 'webgpu', backend: 'webgpu', meshlets: meshletsEnabled, fallbackReason: null }
}

// ---------------------------------------------------------------------------------------------
// Debug override (`?renderer=` / `?meshlets=`)
// ---------------------------------------------------------------------------------------------

export interface RendererDebugOverride {
  backend: RenderBackendSetting | null
  meshlets: boolean | null
}

const NO_DEBUG_OVERRIDE: RendererDebugOverride = { backend: null, meshlets: null }

/** Pure parse of a query string (`location.search`). Unknown values are ignored. */
export function parseRendererDebugOverride(search: string): RendererDebugOverride {
  if (!search) return NO_DEBUG_OVERRIDE
  let params: URLSearchParams
  try {
    params = new URLSearchParams(search)
  } catch {
    return NO_DEBUG_OVERRIDE
  }
  const rawBackend = params.get('renderer')
  const backend: RenderBackendSetting | null =
    rawBackend === 'webgl' || rawBackend === 'webgpu' || rawBackend === 'auto' ? rawBackend : null
  const rawMeshlets = params.get('meshlets')
  const meshlets = rawMeshlets === '1' ? true : rawMeshlets === '0' ? false : null
  return { backend, meshlets }
}

let cachedDebugOverride: RendererDebugOverride | null = null

/** Query-string override, read once per page load and then memoized. */
export function readRendererDebugOverride(): RendererDebugOverride {
  if (cachedDebugOverride) return cachedDebugOverride
  const search = typeof window === 'undefined' ? '' : window.location.search
  cachedDebugOverride = parseRendererDebugOverride(search)
  return cachedDebugOverride
}

/** Test-only: drop the memoized override so a fresh `window.location` is read again. */
export function resetRendererDebugOverrideCache(): void {
  cachedDebugOverride = null
}

// ---------------------------------------------------------------------------------------------
// `info` helpers — the WebGL/WebGPU counter differences live here, nowhere else
// ---------------------------------------------------------------------------------------------

/** `WebGPURenderer` with the native WebGPU backend (not its WebGL2 fallback backend). */
function isWebGpuBackend(renderer: SceneRenderer): boolean {
  // Property read on the renderer's backend object: no allocation, no per-frame cost.
  const backend = (renderer as { backend?: { isWebGPUBackend?: boolean } }).backend
  return backend?.isWebGPUBackend === true
}

function finiteOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/**
 * Draw calls of the last pass.
 *
 * Both renderers run with `info.autoReset = false` and the frame loop resets before each pass, so
 * this is `info.render.calls` on WebGL and the per-frame counter `info.render.drawCalls` on WebGPU
 * (`calls` there is cumulative since start and must not be shown as per-pass).
 */
export function rendererDrawCalls(renderer: SceneRenderer | null | undefined): number {
  const render = renderer?.info?.render
  if (!render) return 0
  return finiteOrZero(isWebGpuBackend(renderer as SceneRenderer) ? render.drawCalls : render.calls)
}

/** Triangles of the last pass (per-pass on both backends because of the manual reset). */
export function rendererTriangles(renderer: SceneRenderer | null | undefined): number {
  return finiteOrZero(renderer?.info?.render?.triangles)
}

/** Unique geometry count, for the instancing analysis in the overlay. */
export function rendererGeometryCount(renderer: SceneRenderer | null | undefined): number {
  return finiteOrZero(renderer?.info?.memory?.geometries)
}

/** Clears the per-pass counters; `autoReset` is off so the frame loop owns the reset. */
export function resetRendererInfo(renderer: SceneRenderer): void {
  const info = renderer.info
  if (info && typeof info.reset === 'function') info.reset()
}

// ---------------------------------------------------------------------------------------------
// Viewport / shadow differences
// ---------------------------------------------------------------------------------------------

/**
 * `setViewport`/`setScissor` y coordinate for a pane given in top-left DOM pixels.
 *
 * `WebGLRenderer` keeps the GL convention (origin at the bottom of the drawing buffer); the WebGPU
 * backend takes the y of the upper-left corner directly, so the flip must not be applied there.
 */
export function rendererViewportY(
  renderer: SceneRenderer,
  paneY: number,
  paneHeight: number,
  canvasHeight: number,
): number {
  if (isWebGpuBackend(renderer)) return Math.max(0, paneY)
  return Math.max(0, canvasHeight - paneY - paneHeight)
}

/** Current `shadowMap.autoUpdate`, or `null` when the backend has no such switch (WebGPU). */
export function readShadowAutoUpdate(renderer: SceneRenderer): boolean | null {
  const value = renderer.shadowMap?.autoUpdate
  return typeof value === 'boolean' ? value : null
}

/** Writes `shadowMap.autoUpdate` when the backend has one; a no-op on WebGPU. */
export function writeShadowAutoUpdate(renderer: SceneRenderer, value: boolean): void {
  if (readShadowAutoUpdate(renderer) === null) return
  renderer.shadowMap.autoUpdate = value
}

/** Disposes either backend; the WebGPU promise is swallowed so teardown stays synchronous. */
export function disposeSceneRenderer(renderer: SceneRenderer): void {
  disposeRearViewSurface(renderer)
  try {
    const result = renderer.dispose()
    if (result && typeof (result as Promise<void>).then === 'function') {
      void (result as Promise<void>).catch((error: unknown) => {
        console.warn('Error disposing WebGPU renderer:', error)
      })
    }
  } catch (error) {
    console.warn('Error disposing renderer:', error)
  }
}

// ---------------------------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------------------------

export interface CreateSceneRendererOptions {
  container: HTMLElement
  settings?: WorldSettings
  /** Shadow maps as resolved from the world (`resolvedShadowsEnabled`). Defaults to `true`. */
  shadowsEnabled?: boolean
  /** Optional device-local override for the initial canvas resolution. */
  pixelRatio?: number
  /** Pre-computed probe; when omitted it only runs if WebGPU was actually requested. */
  support?: WebGpuSupport
  /** Debug override; defaults to {@link readRendererDebugOverride}. */
  override?: RendererDebugOverride | null
  /**
   * Documented WebGPU warm-up: `compileAsync()` compiles the scene's node materials and runs the
   * drawing pipeline's geometry preparation (`MeshletDrawingPipeline.prepareAsync`), which avoids a
   * first-frame hitch. Ignored on WebGL, which has no equivalent.
   */
  warmUp?: { scene: THREE.Object3D; camera: THREE.Camera }
  /** Injection point for tests (defaults to {@link detectWebGpuSupport}). */
  detectSupport?: () => Promise<WebGpuSupport>
}

function applyRendererSizing(renderer: SceneRenderer, options: CreateSceneRendererOptions): void {
  const { width, height } = resolveSceneViewportSize(options.container, 'initial')
  renderer.setPixelRatio(options.pixelRatio ?? resolvedPixelRatio(options.settings))
  renderer.setSize(width, height)
}

function applyShadowSetup(renderer: SceneRenderer, shadowsEnabled: boolean): void {
  renderer.shadowMap.enabled = shadowsEnabled
  // r182+ deprecated PCFSoftShadowMap for WebGLRenderer and r188 removed it: it now warns and
  // resolves to PCFShadowMap, which uses the soft PCF path itself. Setting PCFShadowMap keeps the
  // resolved behaviour and avoids the warning. WebGPU defaults to PCFShadowMap as well.
  renderer.shadowMap.type = THREE.PCFShadowMap
}

/** three's `ToneMapping` constants for the world's `exposure.toneMapping` names. */
const EXPOSURE_TONE_MAPPING: Record<ExposureToneMapping, number> = {
  linear: THREE.LinearToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
  neutral: THREE.NeutralToneMapping,
}

/**
 * Point the renderer at the world's exposure curve, or restore the untouched default (`null`).
 * `linear` is the identity curve at exposure 1, so a world that opts in does not change its look
 * until the meter moves the exposure.
 */
export function applyExposureToneMapping(
  renderer: SceneRenderer,
  settings: ResolvedExposure | null,
): void {
  renderer.toneMapping = settings ? EXPOSURE_TONE_MAPPING[settings.toneMapping] : THREE.NoToneMapping
  renderer.toneMappingExposure = 1
}

/** Per-frame write of the adapted exposure. No allocation, one property assignment. */
export function writeRendererExposure(renderer: SceneRenderer, exposure: number): void {
  renderer.toneMappingExposure = Number.isFinite(exposure) && exposure > 0 ? exposure : 1
}

function applyCanvasStyles(canvas: HTMLCanvasElement): void {
  // Touch-action is not inherited: the canvas itself must disable browser take-over, or iOS
  // fires pointercancel on the first move and the camera gesture recognizer never sees it.
  canvas.style.touchAction = 'none'
  canvas.style.overscrollBehavior = 'none'
  canvas.style.userSelect = 'none'
}

/** Marks the canvas so diagnostics (and the e2e spec) can read the active backend without a probe. */
function annotateCanvas(renderer: SceneRenderer, diagnostics: RendererDiagnostics): void {
  const dataset = renderer.domElement?.dataset
  if (!dataset) return
  dataset.renderer = diagnostics.backend
  dataset.meshlets = diagnostics.meshlets ? '1' : '0'
  if (diagnostics.fallbackReason) dataset.rendererFallback = diagnostics.fallbackReason
  else delete dataset.rendererFallback
}

/**
 * Today's WebGL construction, verbatim: `antialias`, world `logarithmicDepthBuffer`, sizing,
 * pixel ratio, shadow map, canvas touch styles, appended to the container.
 */
function createWebGlRenderer(options: CreateSceneRendererOptions): SceneRenderer {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    logarithmicDepthBuffer: resolvedLogarithmicDepthBuffer(options.settings),
  })
  applyRendererSizing(renderer, options)
  applyShadowSetup(renderer, options.shadowsEnabled !== false)
  applyExposureToneMapping(renderer, resolveExposureSettings(options.settings?.exposure))
  applyCanvasStyles(renderer.domElement)
  options.container.appendChild(renderer.domElement)
  return renderer
}

/** Meshlet pipeline production defaults (see `agent-context/plan-webgpu-meshlet.md`). */
const MESHLET_PIPELINE_PARAMETERS = {
  /** Projected error in pixels below which a simpler LOD is selected. */
  lodThreshold: 1,
  /** Cluster-group DAG: large geometry selects detail per region. Set before processing. */
  dag: true,
  /** Dithered crossfade over 15 % of `lodThreshold`; hides LOD popping. */
  lodTransition: 0.15,
  /** Hierarchical depth culling of clusters (shadow passes are not occlusion culled). */
  occlusionCulling: true,
  /** `0` draws every object; Renn's own distance culling already drops the tiny ones. */
  minScreenRadius: 0,
} as const

/**
 * `WebGPURenderer` construction. The meshlet pipeline must be assigned **before** `init()`, and a
 * meshlet renderer must not enable logarithmic depth (the pipeline disables itself then) — it uses
 * `reversedDepthBuffer` instead.
 */
async function createWebGpuRenderer(
  options: CreateSceneRendererOptions,
  meshlets: boolean,
): Promise<WebGPURenderer> {
  const { WebGPURenderer: WebGpuRendererCtor } = await import('three/webgpu')
  let renderer: WebGPURenderer | null = null
  let appended = false
  try {
    renderer = new WebGpuRendererCtor({
      antialias: true,
      ...(meshlets
        ? { reversedDepthBuffer: true }
        : { logarithmicDepthBuffer: resolvedLogarithmicDepthBuffer(options.settings) }),
    })

    if (meshlets) {
      const { MeshletDrawingPipeline } = await import(
        'three/addons/pipelines/MeshletDrawingPipeline.js'
      )
      renderer.drawingPipeline = new MeshletDrawingPipeline(MESHLET_PIPELINE_PARAMETERS)
    }

    await renderer.init()
    applyRendererSizing(renderer, options)
    applyShadowSetup(renderer, options.shadowsEnabled !== false)
    applyExposureToneMapping(renderer, resolveExposureSettings(options.settings?.exposure))
    applyCanvasStyles(renderer.domElement)
    options.container.appendChild(renderer.domElement)
    appended = true

    if (options.warmUp) {
      await renderer.compileAsync(options.warmUp.scene, options.warmUp.camera)
    }
    return renderer
  } catch (error) {
    const canvas = renderer?.domElement
    if (renderer) disposeSceneRenderer(renderer)
    if (appended && canvas && canvas.parentNode === options.container) {
      options.container.removeChild(canvas)
    }
    throw error
  }
}

/**
 * Builds the renderer the world (or `?renderer=`) asks for, falling back to `WebGLRenderer` when
 * WebGPU cannot be used. Never throws for WebGPU reasons and never returns a renderer without a
 * canvas in the container.
 */
export async function createSceneRenderer(
  options: CreateSceneRendererOptions,
): Promise<CreatedSceneRenderer> {
  const override = options.override ?? readRendererDebugOverride()
  const wantsWebGpu = (override.backend ?? resolvedRenderBackend(options.settings)) !== 'webgl'

  let support: WebGpuSupport = WEBGPU_NOT_PROBED
  if (options.support) {
    support = options.support
  } else if (wantsWebGpu) {
    // Only probe when WebGPU is actually requested: the default WebGL startup stays identical.
    support = await (options.detectSupport ?? detectWebGpuSupport)()
  }

  const resolved = resolveRenderBackendSettings({
    settings: options.settings,
    support,
    backendOverride: override.backend,
    meshletOverride: override.meshlets,
  })

  if (resolved.backend === 'webgpu') {
    try {
      const renderer = await createWebGpuRenderer(options, resolved.meshlets)
      const diagnostics: RendererDiagnostics = {
        backend: 'webgpu',
        meshlets: resolved.meshlets,
        fallbackReason: null,
      }
      annotateCanvas(renderer, diagnostics)
      return { renderer, ...diagnostics }
    } catch (error) {
      const fallbackReason = `WebGPU init failed: ${errorReason(error)}`
      console.warn(`[renderer] ${fallbackReason} — falling back to WebGL.`)
      const renderer = createWebGlRenderer(options)
      const diagnostics: RendererDiagnostics = { backend: 'webgl', meshlets: false, fallbackReason }
      annotateCanvas(renderer, diagnostics)
      return { renderer, ...diagnostics }
    }
  }

  const renderer = createWebGlRenderer(options)
  const diagnostics: RendererDiagnostics = {
    backend: 'webgl',
    meshlets: false,
    fallbackReason: resolved.fallbackReason,
  }
  annotateCanvas(renderer, diagnostics)
  return { renderer, ...diagnostics }
}
