import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as THREE from 'three'
import {
  createSceneRenderer,
  detectWebGpuSupport,
  parseRendererDebugOverride,
  readRendererDebugOverride,
  readShadowAutoUpdate,
  rendererDrawCalls,
  rendererGeometryCount,
  rendererTriangles,
  rendererViewportY,
  resetRendererDebugOverrideCache,
  resolveRenderBackendSettings,
  writeShadowAutoUpdate,
  type SceneRenderer,
} from './sceneRenderer'

/**
 * Node-safe: no real GPU is touched. `three` is mocked so the WebGL leg builds a stub renderer
 * (jsdom cannot create a WebGL context) and `three/webgpu` is mocked so the WebGPU leg records how
 * it was constructed without needing `navigator.gpu`.
 */
const mocks = vi.hoisted(() => {
  const state = {
    webglInstances: [] as Array<Record<string, unknown>>,
    webgpuInstances: [] as Array<Record<string, unknown>>,
    pipelineParameters: [] as Array<Record<string, unknown>>,
    initCalls: 0,
    pipelineAssignedBeforeInit: true,
    failInitWith: null as Error | null,
    failCompileWith: null as Error | null,
    compileCalls: 0,
  }
  return { state }
})

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>()
  class MockWebGLRenderer {
    domElement = document.createElement('canvas')
    shadowMap = { enabled: false, autoUpdate: true, type: 0 }
    info = {
      autoReset: true,
      render: { calls: 0, triangles: 0 },
      memory: { geometries: 0 },
      reset() {},
    }
    parameters: Record<string, unknown>
    constructor(parameters: Record<string, unknown> = {}) {
      this.parameters = parameters
      mocks.state.webglInstances.push(this as unknown as Record<string, unknown>)
    }
    setSize() {}
    setPixelRatio() {}
    getSize(target: InstanceType<typeof actual.Vector2>) {
      return target
    }
    setViewport() {}
    setScissor() {}
    setScissorTest() {}
    render() {}
    initTexture() {}
    dispose() {}
  }
  return { ...actual, WebGLRenderer: MockWebGLRenderer }
})

vi.mock('three/webgpu', () => {
  class MockWebGPURenderer {
    isWebGPURenderer = true
    backend = { isWebGPUBackend: true }
    domElement = document.createElement('canvas')
    // Mirrors the real WebGPU shadow config: no `autoUpdate` switch.
    shadowMap = { enabled: false, transmitted: false, type: 0 }
    info = {
      autoReset: true,
      render: { calls: 0, frameCalls: 0, drawCalls: 0, triangles: 0 },
      memory: { geometries: 0 },
      reset() {},
    }
    parameters: Record<string, unknown>
    drawingPipeline: unknown = null
    constructor(parameters: Record<string, unknown> = {}) {
      this.parameters = parameters
      mocks.state.webgpuInstances.push(this as unknown as Record<string, unknown>)
    }
    async init() {
      mocks.state.initCalls += 1
      mocks.state.pipelineAssignedBeforeInit = this.drawingPipeline !== null
      if (mocks.state.failInitWith) throw mocks.state.failInitWith
      return this
    }
    async compileAsync() {
      mocks.state.compileCalls += 1
      if (mocks.state.failCompileWith) throw mocks.state.failCompileWith
    }
    setSize() {}
    setPixelRatio() {}
    getSize(target: InstanceType<typeof THREE.Vector2>) {
      return target
    }
    setViewport() {}
    setScissor() {}
    setScissorTest() {}
    render() {}
    initTexture() {}
    dispose() {}
  }
  return { WebGPURenderer: MockWebGPURenderer }
})

vi.mock('three/addons/pipelines/MeshletDrawingPipeline.js', () => {
  class MockMeshletDrawingPipeline {
    constructor(parameters: Record<string, unknown> = {}) {
      mocks.state.pipelineParameters.push(parameters)
    }
  }
  return { MeshletDrawingPipeline: MockMeshletDrawingPipeline }
})

const AVAILABLE = { available: true, reason: null }
const UNAVAILABLE = { available: false, reason: 'no WebGPU adapter available' }
const NO_OVERRIDE = { backend: null, meshlets: null }

function makeContainer(): HTMLElement {
  return document.createElement('div')
}

function resetMocks(): void {
  mocks.state.webglInstances.length = 0
  mocks.state.webgpuInstances.length = 0
  mocks.state.pipelineParameters.length = 0
  mocks.state.initCalls = 0
  mocks.state.pipelineAssignedBeforeInit = true
  mocks.state.failInitWith = null
  mocks.state.failCompileWith = null
  mocks.state.compileCalls = 0
}

beforeEach(() => {
  resetMocks()
  resetRendererDebugOverrideCache()
})

afterEach(() => {
  delete (navigator as Navigator & { gpu?: unknown }).gpu
})

// ---------------------------------------------------------------------------------------------
// Settings resolution
// ---------------------------------------------------------------------------------------------

describe('resolveRenderBackendSettings', () => {
  it('defaults to WebGL and asks for no meshlets', () => {
    expect(resolveRenderBackendSettings({ settings: {}, support: AVAILABLE })).toEqual({
      requested: 'webgl',
      backend: 'webgl',
      meshlets: false,
      fallbackReason: null,
    })
    // Nothing requested means nothing to fall back from, even without WebGPU support.
    expect(resolveRenderBackendSettings({ settings: {}, support: UNAVAILABLE }).fallbackReason).toBeNull()
  })

  it('honours an explicit webgl even when WebGPU is available', () => {
    const resolved = resolveRenderBackendSettings({
      settings: { renderBackend: 'webgl', meshletPipeline: true },
      support: AVAILABLE,
    })
    expect(resolved.backend).toBe('webgl')
    expect(resolved.meshlets).toBe(false)
  })

  it('honours an explicit webgpu when an adapter is available', () => {
    expect(
      resolveRenderBackendSettings({ settings: { renderBackend: 'webgpu' }, support: AVAILABLE }),
    ).toEqual({ requested: 'webgpu', backend: 'webgpu', meshlets: true, fallbackReason: null })
  })

  it('falls back to WebGL with the reason when webgpu is requested but unavailable', () => {
    expect(
      resolveRenderBackendSettings({ settings: { renderBackend: 'webgpu' }, support: UNAVAILABLE }),
    ).toEqual({
      requested: 'webgpu',
      backend: 'webgl',
      meshlets: false,
      fallbackReason: 'no WebGPU adapter available',
    })
  })

  it('treats auto as webgpu when an adapter is available and webgl when not', () => {
    expect(
      resolveRenderBackendSettings({ settings: { renderBackend: 'auto' }, support: AVAILABLE }).backend,
    ).toBe('webgpu')
    const withoutAdapter = resolveRenderBackendSettings({
      settings: { renderBackend: 'auto' },
      support: UNAVAILABLE,
    })
    expect(withoutAdapter.backend).toBe('webgl')
    expect(withoutAdapter.fallbackReason).toBe('no WebGPU adapter available')
  })

  it('keeps meshlets off when the world disables them, without calling it a fallback', () => {
    const resolved = resolveRenderBackendSettings({
      settings: { renderBackend: 'webgpu', meshletPipeline: false },
      support: AVAILABLE,
    })
    expect(resolved.backend).toBe('webgpu')
    expect(resolved.meshlets).toBe(false)
    expect(resolved.fallbackReason).toBeNull()
  })

  it('lets the URL override win over the world setting', () => {
    expect(
      resolveRenderBackendSettings({
        settings: { renderBackend: 'webgl' },
        support: AVAILABLE,
        backendOverride: 'webgpu',
      }).backend,
    ).toBe('webgpu')
    expect(
      resolveRenderBackendSettings({
        settings: { renderBackend: 'webgpu' },
        support: AVAILABLE,
        backendOverride: 'webgl',
      }).backend,
    ).toBe('webgl')
    expect(
      resolveRenderBackendSettings({
        settings: { renderBackend: 'webgpu', meshletPipeline: true },
        support: AVAILABLE,
        meshletOverride: false,
      }).meshlets,
    ).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------
// Capability probe
// ---------------------------------------------------------------------------------------------

describe('detectWebGpuSupport', () => {
  it('reports a missing navigator.gpu', async () => {
    const support = await detectWebGpuSupport()
    expect(support.available).toBe(false)
    expect(support.reason).toMatch(/navigator\.gpu/)
  })

  it('reports no adapter', async () => {
    Object.defineProperty(navigator, 'gpu', {
      configurable: true,
      value: { requestAdapter: async () => null },
    })
    await expect(detectWebGpuSupport()).resolves.toEqual({
      available: false,
      reason: 'no WebGPU adapter available',
    })
  })

  it('reports a rejected adapter request instead of throwing', async () => {
    Object.defineProperty(navigator, 'gpu', {
      configurable: true,
      value: {
        requestAdapter: async () => {
          throw new Error('gpu process crashed')
        },
      },
    })
    const support = await detectWebGpuSupport()
    expect(support.available).toBe(false)
    expect(support.reason).toBe('WebGPU adapter request failed: gpu process crashed')
  })

  it('is available when an adapter resolves', async () => {
    Object.defineProperty(navigator, 'gpu', {
      configurable: true,
      value: { requestAdapter: async () => ({}) },
    })
    await expect(detectWebGpuSupport()).resolves.toEqual({ available: true, reason: null })
  })
})

// ---------------------------------------------------------------------------------------------
// Debug override
// ---------------------------------------------------------------------------------------------

describe('renderer debug override', () => {
  it('parses renderer and meshlets', () => {
    expect(parseRendererDebugOverride('?renderer=webgpu')).toEqual({
      backend: 'webgpu',
      meshlets: null,
    })
    expect(parseRendererDebugOverride('renderer=auto&meshlets=1')).toEqual({
      backend: 'auto',
      meshlets: true,
    })
    expect(parseRendererDebugOverride('?renderer=webgl&meshlets=0')).toEqual({
      backend: 'webgl',
      meshlets: false,
    })
  })

  it('ignores unknown values', () => {
    expect(parseRendererDebugOverride('')).toEqual(NO_OVERRIDE)
    expect(parseRendererDebugOverride('?renderer=vulkan&meshlets=maybe')).toEqual(NO_OVERRIDE)
  })

  it('is read once and memoized until reset', () => {
    window.history.replaceState(null, '', '/?renderer=webgpu')
    expect(readRendererDebugOverride().backend).toBe('webgpu')
    window.history.replaceState(null, '', '/?renderer=webgl')
    // Memoized: a later URL change must not reconfigure a renderer mid-session.
    expect(readRendererDebugOverride().backend).toBe('webgpu')
    resetRendererDebugOverrideCache()
    expect(readRendererDebugOverride().backend).toBe('webgl')
    window.history.replaceState(null, '', '/')
  })
})

// ---------------------------------------------------------------------------------------------
// `info` helpers against both shapes
// ---------------------------------------------------------------------------------------------

type FakeRenderer = SceneRenderer & { backend?: { isWebGPUBackend?: boolean } }

function webglShaped(): FakeRenderer {
  return {
    domElement: document.createElement('canvas'),
    info: {
      autoReset: false,
      render: { calls: 7, triangles: 70 },
      memory: { geometries: 3 },
      reset() {},
    },
    shadowMap: { enabled: true, autoUpdate: true, type: 1 },
    toneMapping: 0,
    toneMappingExposure: 1,
    setSize() {},
    setPixelRatio() {},
    getSize: (target) => target,
    setViewport() {},
    setScissor() {},
    setScissorTest() {},
    render() {},
    dispose() {},
  }
}

function webgpuShaped(): FakeRenderer {
  return {
    ...webglShaped(),
    backend: { isWebGPUBackend: true },
    shadowMap: { enabled: true, type: 1 },
    info: {
      autoReset: false,
      // `calls` is cumulative since start on WebGPU; the per-pass counter is `drawCalls`.
      render: { calls: 40_000, frameCalls: 2, drawCalls: 5, triangles: 50 },
      memory: { geometries: 9 },
      reset() {},
    },
  }
}

describe('renderer info helpers', () => {
  it('reads `calls` on WebGL and the per-frame `drawCalls` on WebGPU', () => {
    expect(rendererDrawCalls(webglShaped())).toBe(7)
    expect(rendererDrawCalls(webgpuShaped())).toBe(5)
  })

  it('reads triangles and geometry counts on both', () => {
    expect(rendererTriangles(webglShaped())).toBe(70)
    expect(rendererTriangles(webgpuShaped())).toBe(50)
    expect(rendererGeometryCount(webglShaped())).toBe(3)
    expect(rendererGeometryCount(webgpuShaped())).toBe(9)
  })

  it('is 0 for a missing renderer or missing counters', () => {
    expect(rendererDrawCalls(null)).toBe(0)
    expect(rendererDrawCalls(undefined)).toBe(0)
    expect(rendererGeometryCount({ ...webglShaped(), info: undefined as never })).toBe(0)
  })

  it('computes the viewport y per backend convention', () => {
    // Pane at y=10, height=40, canvas 100 tall.
    // WebGL: bottom-left origin -> 100 - 10 - 40 = 50. WebGPU: top-left origin -> 10.
    expect(rendererViewportY(webglShaped(), 10, 40, 100)).toBe(50)
    expect(rendererViewportY(webgpuShaped(), 10, 40, 100)).toBe(10)
  })

  it('only touches `shadowMap.autoUpdate` when the backend has it', () => {
    const webgl = webglShaped()
    expect(readShadowAutoUpdate(webgl)).toBe(true)
    writeShadowAutoUpdate(webgl, false)
    expect(webgl.shadowMap.autoUpdate).toBe(false)

    const webgpu = webgpuShaped()
    expect(readShadowAutoUpdate(webgpu)).toBeNull()
    writeShadowAutoUpdate(webgpu, false)
    expect((webgpu.shadowMap as { autoUpdate?: boolean }).autoUpdate).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------------------------
// Factory + fallback
// ---------------------------------------------------------------------------------------------

describe('createSceneRenderer', () => {
  it('builds WebGL by default, with today’s options', async () => {
    const container = makeContainer()
    const created = await createSceneRenderer({
      container,
      settings: { logarithmicDepthBuffer: false },
      override: NO_OVERRIDE,
    })

    expect(created.backend).toBe('webgl')
    expect(created.meshlets).toBe(false)
    expect(created.fallbackReason).toBeNull()
    const webgl = mocks.state.webglInstances[0] as unknown as {
      parameters: Record<string, unknown>
      domElement: HTMLCanvasElement
      shadowMap: { enabled: boolean; type: number }
    }
    expect(webgl.parameters).toEqual({ antialias: true, logarithmicDepthBuffer: false })
    expect(webgl.shadowMap.enabled).toBe(true)
    expect(webgl.shadowMap.type).toBe(THREE.PCFShadowMap)
    expect(webgl.domElement.style.touchAction).toBe('none')
    expect(container.contains(webgl.domElement)).toBe(true)
    expect(webgl.domElement.dataset.renderer).toBe('webgl')
    expect(webgl.domElement.dataset.meshlets).toBe('0')
    expect(webgl.domElement.dataset.rendererFallback).toBeUndefined()
  })

  it('yields WebGL with a recorded reason when WebGPU is requested but unavailable', async () => {
    const container = makeContainer()
    const created = await createSceneRenderer({
      container,
      settings: { renderBackend: 'webgpu' },
      support: UNAVAILABLE,
      override: NO_OVERRIDE,
    })

    expect(created.backend).toBe('webgl')
    expect(created.meshlets).toBe(false)
    expect(created.fallbackReason).toBe('no WebGPU adapter available')
    expect(mocks.state.webgpuInstances).toHaveLength(0)
    const webgl = mocks.state.webglInstances[0] as unknown as { domElement: HTMLCanvasElement }
    expect(container.contains(webgl.domElement)).toBe(true)
    expect(webgl.domElement.dataset.renderer).toBe('webgl')
    expect(webgl.domElement.dataset.rendererFallback).toBe('no WebGPU adapter available')
  })

  it('does not probe WebGPU at all on the default WebGL path', async () => {
    const detectSupport = vi.fn(async () => AVAILABLE)
    const created = await createSceneRenderer({
      container: makeContainer(),
      settings: {},
      override: NO_OVERRIDE,
      detectSupport,
    })
    expect(detectSupport).not.toHaveBeenCalled()
    expect(created.backend).toBe('webgl')
  })

  it('attaches the meshlet pipeline before init, with reversed depth instead of log depth', async () => {
    const container = makeContainer()
    const created = await createSceneRenderer({
      container,
      settings: { renderBackend: 'webgpu', logarithmicDepthBuffer: true },
      support: AVAILABLE,
      override: NO_OVERRIDE,
    })

    expect(created.backend).toBe('webgpu')
    expect(created.meshlets).toBe(true)
    expect(mocks.state.pipelineAssignedBeforeInit).toBe(true)
    // Log depth is ignored on the meshlet path: reversed depth replaces it.
    const webgpu = mocks.state.webgpuInstances[0] as unknown as { parameters: Record<string, unknown> }
    expect(webgpu.parameters).toEqual({ antialias: true, reversedDepthBuffer: true })
    expect(mocks.state.pipelineParameters[0]).toEqual({
      lodThreshold: 1,
      dag: true,
      lodTransition: 0.15,
      occlusionCulling: true,
      minScreenRadius: 0,
    })
    const canvas = created.renderer.domElement
    expect(canvas.dataset.renderer).toBe('webgpu')
    expect(canvas.dataset.meshlets).toBe('1')
    expect(container.contains(canvas)).toBe(true)
  })

  it('keeps log depth and no pipeline on the standard WebGPU path', async () => {
    await createSceneRenderer({
      container: makeContainer(),
      settings: { renderBackend: 'webgpu', meshletPipeline: false, logarithmicDepthBuffer: true },
      support: AVAILABLE,
      override: NO_OVERRIDE,
    })
    const webgpu = mocks.state.webgpuInstances[0] as unknown as { parameters: Record<string, unknown> }
    expect(webgpu.parameters).toEqual({ antialias: true, logarithmicDepthBuffer: true })
    expect(mocks.state.pipelineParameters).toHaveLength(0)
  })

  it('runs the documented compileAsync warm-up when a scene is supplied', async () => {
    await createSceneRenderer({
      container: makeContainer(),
      settings: { renderBackend: 'webgpu' },
      support: AVAILABLE,
      override: NO_OVERRIDE,
      warmUp: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() },
    })
    expect(mocks.state.compileCalls).toBe(1)
  })

  it('falls back to WebGL when init throws, removing the half-built canvas', async () => {
    mocks.state.failInitWith = new Error('WebGPU is not available')
    const container = makeContainer()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const created = await createSceneRenderer({
        container,
        settings: { renderBackend: 'webgpu' },
        support: AVAILABLE,
        override: NO_OVERRIDE,
      })
      expect(created.backend).toBe('webgl')
      expect(created.fallbackReason).toBe('WebGPU init failed: WebGPU is not available')
      const webgl = mocks.state.webglInstances[0] as unknown as { domElement: HTMLCanvasElement }
      const webgpu = mocks.state.webgpuInstances[0] as unknown as { domElement: HTMLCanvasElement }
      expect(container.contains(webgpu.domElement)).toBe(false)
      expect(container.contains(webgl.domElement)).toBe(true)
      expect(webgl.domElement.dataset.rendererFallback).toBe(
        'WebGPU init failed: WebGPU is not available',
      )
    } finally {
      warn.mockRestore()
    }
  })

  it('falls back to WebGL when the warm-up compile rejects', async () => {
    mocks.state.failCompileWith = new Error('shader compile failed')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const created = await createSceneRenderer({
        container: makeContainer(),
        settings: { renderBackend: 'webgpu' },
        support: AVAILABLE,
        override: NO_OVERRIDE,
        warmUp: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() },
      })
      expect(created.backend).toBe('webgl')
      expect(created.fallbackReason).toBe('WebGPU init failed: shader compile failed')
    } finally {
      warn.mockRestore()
    }
  })
})
