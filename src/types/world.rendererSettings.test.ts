import { describe, it, expect } from 'vitest'
import {
  clampVideoTextureMaxAnisotropy,
  DEFAULT_VIDEO_TEXTURE_MAX_ANISOTROPY,
  resolvedLogarithmicDepthBuffer,
  resolvedMeshletPipeline,
  resolvedPixelRatio,
  resolvedRenderBackend,
  resolvedShadowsEnabled,
} from './world'

describe('resolvedLogarithmicDepthBuffer', () => {
  it('defaults to enabled when undefined or true', () => {
    expect(resolvedLogarithmicDepthBuffer(undefined)).toBe(true)
    expect(resolvedLogarithmicDepthBuffer({})).toBe(true)
    expect(resolvedLogarithmicDepthBuffer({ logarithmicDepthBuffer: true })).toBe(true)
  })

  it('is disabled only when false', () => {
    expect(resolvedLogarithmicDepthBuffer({ logarithmicDepthBuffer: false })).toBe(false)
  })
})

describe('resolvedShadowsEnabled', () => {
  it('defaults to enabled when undefined or true', () => {
    expect(resolvedShadowsEnabled(undefined)).toBe(true)
    expect(resolvedShadowsEnabled({})).toBe(true)
    expect(resolvedShadowsEnabled({ shadowsEnabled: true })).toBe(true)
  })

  it('is disabled only when false', () => {
    expect(resolvedShadowsEnabled({ shadowsEnabled: false })).toBe(false)
  })
})

describe('resolvedPixelRatio', () => {
  it('defaults to medium (min(dpr, 1.5)) when omitted', () => {
    expect(resolvedPixelRatio(undefined, 1)).toBe(1)
    expect(resolvedPixelRatio(undefined, 2)).toBe(1.5)
    expect(resolvedPixelRatio({}, 3)).toBe(1.5)
    expect(resolvedPixelRatio({ renderPixelRatio: 'medium' }, 2)).toBe(1.5)
  })

  it('returns 1 for low regardless of dpr', () => {
    expect(resolvedPixelRatio({ renderPixelRatio: 'low' }, 1)).toBe(1)
    expect(resolvedPixelRatio({ renderPixelRatio: 'low' }, 3)).toBe(1)
  })

  it('returns min(dpr, 2) for high', () => {
    expect(resolvedPixelRatio({ renderPixelRatio: 'high' }, 1)).toBe(1)
    expect(resolvedPixelRatio({ renderPixelRatio: 'high' }, 2)).toBe(2)
    expect(resolvedPixelRatio({ renderPixelRatio: 'high' }, 3)).toBe(2)
  })
})

describe('clampVideoTextureMaxAnisotropy', () => {
  it('defaults to 16 when omitted or non-finite', () => {
    expect(clampVideoTextureMaxAnisotropy(undefined)).toBe(DEFAULT_VIDEO_TEXTURE_MAX_ANISOTROPY)
    expect(clampVideoTextureMaxAnisotropy(Number.NaN)).toBe(DEFAULT_VIDEO_TEXTURE_MAX_ANISOTROPY)
  })

  it('clamps to 1–16', () => {
    expect(clampVideoTextureMaxAnisotropy(0)).toBe(1)
    expect(clampVideoTextureMaxAnisotropy(1)).toBe(1)
    expect(clampVideoTextureMaxAnisotropy(8)).toBe(8)
    expect(clampVideoTextureMaxAnisotropy(16)).toBe(16)
    expect(clampVideoTextureMaxAnisotropy(99)).toBe(16)
  })
})

describe('resolvedRenderBackend', () => {
  it('defaults to webgl so WebGL stays the shipped backend', () => {
    expect(resolvedRenderBackend(undefined)).toBe('webgl')
    expect(resolvedRenderBackend({})).toBe('webgl')
  })

  it('honours an explicit webgl, webgpu or auto', () => {
    expect(resolvedRenderBackend({ renderBackend: 'webgl' })).toBe('webgl')
    expect(resolvedRenderBackend({ renderBackend: 'webgpu' })).toBe('webgpu')
    expect(resolvedRenderBackend({ renderBackend: 'auto' })).toBe('auto')
  })

  it('treats an unknown value as the default (old documents / hand-edited JSON)', () => {
    expect(resolvedRenderBackend({ renderBackend: 'vulkan' as never })).toBe('webgl')
  })
})

describe('resolvedMeshletPipeline', () => {
  it('defaults to enabled', () => {
    expect(resolvedMeshletPipeline(undefined)).toBe(true)
    expect(resolvedMeshletPipeline({})).toBe(true)
    expect(resolvedMeshletPipeline({ meshletPipeline: true })).toBe(true)
  })

  it('is disabled only when false', () => {
    expect(resolvedMeshletPipeline({ meshletPipeline: false })).toBe(false)
  })
})
