import { afterEach, describe, expect, it, vi } from 'vitest'
import { PerspectiveCamera } from 'three'
import { resolveSceneViewportSize } from './sceneViewportSize'
import { installSceneRuntimeResizeHandling } from './sceneRuntimeSessionFrame'

function containerWithSize(width: number, height: number) {
  const container = document.createElement('div')
  const size = { width, height }
  Object.defineProperties(container, {
    clientWidth: { get: () => size.width },
    clientHeight: { get: () => size.height },
  })
  return { container, size }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('scene viewport sizes', () => {
  it('uses independent initial fallbacks and a one-pixel minimum for resize', () => {
    const { container, size } = containerWithSize(0, 0)
    expect(resolveSceneViewportSize(container, 'initial')).toEqual({ width: 800, height: 600 })
    expect(resolveSceneViewportSize(container, 'resize')).toEqual({ width: 1, height: 1 })
    size.width = 640
    expect(resolveSceneViewportSize(container, 'initial')).toEqual({ width: 640, height: 600 })
    expect(resolveSceneViewportSize(container, 'resize')).toEqual({ width: 640, height: 1 })
    size.width = -10
    size.height = -5
    expect(resolveSceneViewportSize(container, 'initial')).toEqual({ width: 1, height: 1 })
  })

  it('updates projection and both renderers on window and observer resize', () => {
    const { container, size } = containerWithSize(0, 0)
    let observerCallback: ResizeObserverCallback = () => {}
    const observe = vi.fn()
    const disconnect = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { observerCallback = callback }
      observe = observe
      disconnect = disconnect
      unobserve() {}
    })
    const camera = new PerspectiveCamera()
    const updateProjectionMatrix = vi.spyOn(camera, 'updateProjectionMatrix')
    const renderer = { setSize: vi.fn() }
    const css2d = { setSize: vi.fn() }
    const resizeHandlerRef = { current: null as (() => void) | null }
    const ctx = {
      container, getCam: () => camera, getRend: () => renderer,
      handles: { resizeHandlerRef, css2dRendererRef: { current: css2d } },
    } as unknown as Parameters<typeof installSceneRuntimeResizeHandling>[0]
    const observer = installSceneRuntimeResizeHandling(ctx)
    try {
      expect(observe).toHaveBeenCalledWith(container)
      window.dispatchEvent(new Event('resize'))
      expect(camera.aspect).toBe(1)
      expect(renderer.setSize).toHaveBeenLastCalledWith(1, 1)
      expect(css2d.setSize).toHaveBeenLastCalledWith(1, 1)
      size.width = 900
      size.height = 600
      observerCallback([], observer)
      expect(camera.aspect).toBe(1.5)
      expect(updateProjectionMatrix).toHaveBeenCalledTimes(2)
      expect(renderer.setSize).toHaveBeenLastCalledWith(900, 600)
      expect(css2d.setSize).toHaveBeenLastCalledWith(900, 600)
    } finally {
      if (resizeHandlerRef.current) window.removeEventListener('resize', resizeHandlerRef.current)
      observer.disconnect()
    }
    const calls = renderer.setSize.mock.calls.length
    window.dispatchEvent(new Event('resize'))
    expect(renderer.setSize).toHaveBeenCalledTimes(calls)
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('does nothing on resize when the camera or renderer is unavailable', () => {
    const { container } = containerWithSize(800, 600)
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    const renderer = { setSize: vi.fn() }
    const resizeHandlerRef = { current: null as (() => void) | null }
    const ctx = {
      container, getCam: () => null, getRend: () => renderer,
      handles: { resizeHandlerRef, css2dRendererRef: { current: null } },
    } as unknown as Parameters<typeof installSceneRuntimeResizeHandling>[0]
    const observer = installSceneRuntimeResizeHandling(ctx)
    try {
      window.dispatchEvent(new Event('resize'))
      expect(renderer.setSize).not.toHaveBeenCalled()
    } finally {
      if (resizeHandlerRef.current) window.removeEventListener('resize', resizeHandlerRef.current)
      observer.disconnect()
    }
  })
})
