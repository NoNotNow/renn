import { afterEach, describe, expect, it, vi } from 'vitest'
import { PerspectiveCamera } from 'three'
import { captureGameTesterCanvas, GameTesterFrameCaptureQueue, GameTesterFrameMetrics } from './captureFrame'
import type { GameTesterSnapshot } from '../snapshot'
import { captureGameTesterDocument } from '../captureDocument'
import type { RennWorld } from '@/types/world'

const world: RennWorld = { version: '1.0', world: {}, entities: [] }
const documentAtFrame = () => captureGameTesterDocument(world, new Map())

function snapshot(tick: number): GameTesterSnapshot {
  return {
    version: 1, worldId: 'fixture', worldHash: 'fixture-hash', buildId: null,
    capturedAt: new Date().toISOString(), camera: null, diagnostics: { unsupported: [] },
    simulation: { tick, time: tick / 60, entities: [], activeAvatarId: null, scripts: null },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('same-frame capture queue', () => {
  it('samples snapshot and canvas synchronously and shares one PNG among same-frame requests', async () => {
    let complete!: (result: { screenshot: Blob | null; warnings: string[] }) => void
    const png = new Blob(['png'], { type: 'image/png' })
    const canvas = document.createElement('canvas')
    const camera = new PerspectiveCamera()
    let tick = 15
    const encode = vi.fn(() => {
      expect(tick).toBe(15)
      return new Promise<{ screenshot: Blob | null; warnings: string[] }>(resolve => { complete = resolve })
    })
    const queue = new GameTesterFrameCaptureQueue(encode)
    const first = queue.request(renderedCamera => {
      expect(renderedCamera).toBe(camera)
      return { snapshot: snapshot(tick), document: documentAtFrame() }
    })
    const second = queue.request(() => ({ snapshot: snapshot(tick), document: documentAtFrame() }))
    expect(queue.hasPending).toBe(true)
    queue.capture(canvas, camera)
    expect(encode).toHaveBeenCalledOnce()
    expect(encode).toHaveBeenCalledWith(canvas)
    expect(queue.hasPending).toBe(false)
    tick = 99
    // Scene teardown cancels unrendered requests; this copied frame remains valid.
    queue.cancelPending()
    complete({ screenshot: png, warnings: [] })
    expect(await first).toMatchObject({ snapshot: { simulation: { tick: 15 } }, screenshot: png })
    expect(await second).toMatchObject({ snapshot: { simulation: { tick: 15 } }, screenshot: png })
  })

  it('rejects a pending request when the scene is reloaded and supports a later request', async () => {
    const queue = new GameTesterFrameCaptureQueue(async () => ({ screenshot: null, warnings: [] }))
    const first = queue.request(() => ({ snapshot: snapshot(1), document: documentAtFrame() }))
    const failed = expect(first).rejects.toThrow('closed or reloaded')
    queue.cancelPending()
    await failed
    const second = queue.request(() => ({ snapshot: snapshot(2), document: documentAtFrame() }))
    queue.capture(document.createElement('canvas'), new PerspectiveCamera())
    expect(await second).toMatchObject({ snapshot: { simulation: { tick: 2 } } })
  })

  it('rejects requests if no render arrives or runtime state is unavailable', async () => {
    vi.useFakeTimers()
    const queue = new GameTesterFrameCaptureQueue(async () => ({ screenshot: null, warnings: [] }), 50)
    const timeout = expect(queue.request(() => null)).rejects.toThrow('capture deadline')
    await vi.advanceTimersByTimeAsync(50)
    await timeout
    expect(queue.hasPending).toBe(false)
    const unavailable = expect(queue.request(() => null)).rejects.toThrow('not ready')
    queue.capture(document.createElement('canvas'), new PerspectiveCamera())
    await unavailable
  })

  it('keeps state when image capture fails', async () => {
    const queue = new GameTesterFrameCaptureQueue(async () => { throw new Error('lost context') })
    const pending = queue.request(() => ({ snapshot: snapshot(1), document: documentAtFrame() }))
    queue.capture(document.createElement('canvas'), new PerspectiveCamera())
    expect(await pending).toMatchObject({ screenshot: null, warnings: ['Screenshot capture failed: lost context'], snapshot: { simulation: { tick: 1 } } })
  })
})

describe('canvas PNG capture', () => {
  it('copies the real canvas synchronously into a detached bitmap before encoding', async () => {
    const source = document.createElement('canvas')
    source.width = 640
    source.height = 360
    source.dataset.renderer = 'webgpu'
    const drawImage = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
    const png = new Blob(['png'], { type: 'image/png' })
    let callback!: BlobCallback
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function(this: HTMLCanvasElement, done) {
      expect(this).not.toBe(source)
      expect(this.width).toBe(640)
      expect(this.height).toBe(360)
      callback = done
    })
    const pending = captureGameTesterCanvas(source)
    expect(drawImage).toHaveBeenCalledWith(source, 0, 0)
    source.width = 1
    source.height = 1
    callback(png)
    const result = await pending
    expect(result.screenshot).toBe(png)
    expect(result.warnings.some(w => w.includes('WebGPU'))).toBe(true)
  })

  it('returns a warning instead of throwing if canvas readback is unavailable', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    expect(await captureGameTesterCanvas(document.createElement('canvas'))).toMatchObject({ screenshot: null, warnings: expect.arrayContaining([expect.stringContaining('Could not create screenshot bitmap')]) })
  })
})


describe('frame diagnostics', () => {
  it('keeps bounded copies of RAF intervals and allowlisted events', () => {
    const metrics = new GameTesterFrameMetrics()
    metrics.recordInterval(0)
    metrics.recordInterval(NaN)
    for (let i = 0; i < 140; i++) metrics.recordInterval(20)
    for (let i = 0; i < 60; i++) metrics.recordError('physics', i)
    const result = metrics.snapshot()
    expect(result.frameTimesMs).toHaveLength(120)
    expect(result.fps).toBe(50)
    expect(result.logs).toHaveLength(50)
    expect(result.logs?.[0]).toEqual({ tick: 10, level: 'error', event: 'error', system: 'physics' })
    metrics.clear()
    expect(metrics.snapshot()).toEqual({ frameTimesMs: [], fps: null, logs: [] })
    expect(result.frameTimesMs).toHaveLength(120)
    expect(result.logs).toHaveLength(50)
  })
})
