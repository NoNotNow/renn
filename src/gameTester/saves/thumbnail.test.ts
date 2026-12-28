import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gameTesterScreenshotThumbnail } from './thumbnail'

const screenshot = new Blob(['image'], { type: 'image/png' })
const dataUrl = 'data:image/jpeg;base64,aW1hZ2U='
const drawImage = vi.fn()
const close = vi.fn()

beforeEach(() => {
  drawImage.mockClear()
  close.mockClear()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(dataUrl)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('game tester screenshot thumbnail', () => {
  it('resizes a screenshot proportionally to 480px and releases its bitmap', async () => {
    const bitmap = { width: 1920, height: 1080, close }
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap))
    expect(await gameTesterScreenshotThumbnail(screenshot)).toBe(dataUrl)
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 480, 270)
    expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenCalledWith('image/jpeg', 0.82)
    expect(close).toHaveBeenCalledOnce()
  })

  it('never upscales a small image', async () => {
    const bitmap = { width: 220, height: 100, close }
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap))
    await gameTesterScreenshotThumbnail(screenshot)
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 220, 100)
    expect(close).toHaveBeenCalledOnce()
  })

  it('falls back to the HTML image decoder and revokes the temporary object URL', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('Unsupported decoder') }))
    const createObjectURL = vi.fn(() => 'blob:screenshot')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
    class TestImage {
      naturalWidth = 500
      naturalHeight = 1000
      onload?: () => void
      set src(_url: string) { this.onload?.() }
    }
    vi.stubGlobal('Image', TestImage)
    expect(await gameTesterScreenshotThumbnail(screenshot)).toBe(dataUrl)
    expect(drawImage).toHaveBeenCalledWith(expect.any(TestImage), 0, 0, 240, 480)
    expect(createObjectURL).toHaveBeenCalledWith(screenshot)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:screenshot')
  })

  it('returns null on unavailable screenshot or failed decoders and cleans up', async () => {
    expect(await gameTesterScreenshotThumbnail(null)).toBeNull()
    vi.stubGlobal('createImageBitmap', undefined)
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:invalid', revokeObjectURL })
    class TestImage {
      onerror?: () => void
      set src(_url: string) { this.onerror?.() }
    }
    vi.stubGlobal('Image', TestImage)
    expect(await gameTesterScreenshotThumbnail(screenshot)).toBeNull()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:invalid')
  })
})
