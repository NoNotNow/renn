const MAX_THUMBNAIL_EDGE = 480
const JPEG_QUALITY = 0.82

function encodeThumbnail(source: CanvasImageSource, width: number, height: number): string | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  const scale = Math.min(1, MAX_THUMBNAIL_EDGE / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    const image = canvas.toDataURL('image/jpeg', JPEG_QUALITY)
    return image.startsWith('data:image/') ? image : null
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

/** A bounded data URL for IndexedDB save previews. Returns null when decoding is unavailable. */
export async function gameTesterScreenshotThumbnail(screenshot: Blob | null): Promise<string | null> {
  if (!screenshot || !screenshot.size) return null
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(screenshot)
      try { return encodeThumbnail(bitmap, bitmap.width, bitmap.height) }
      finally { bitmap.close() }
    } catch { /* Older browsers can use the HTML image decoder instead. */ }
  }
  let url: string | null = null
  try {
    url = URL.createObjectURL(screenshot)
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Could not decode screenshot.'))
      image.src = url!
    })
    return encodeThumbnail(image, image.naturalWidth, image.naturalHeight)
  } catch { return null }
  finally { if (url) URL.revokeObjectURL(url) }
}
