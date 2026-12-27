import * as THREE from 'three'

/** Maximum edge of an image-backed texture in mobile performance mode. */
export const MOBILE_TEXTURE_MAX_EDGE = 256

interface OriginalTexture {
  source: THREE.Texture['source']
  flipY: boolean
  anisotropy: number
}

interface TextureQualityState {
  originals: Map<THREE.Texture, OriginalTexture>
  reducedSources: Map<THREE.Texture['source'], THREE.Texture['source']>
  sourceOriginals: Map<THREE.Texture['source'], OriginalTexture>
}

const states = new WeakMap<THREE.Object3D, TextureQualityState>()

function imageSize(image: unknown): { width: number; height: number } | null {
  if (!image || typeof image !== 'object') return null
  const source = image as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number }
  const width = source.naturalWidth || source.width || 0
  const height = source.naturalHeight || source.height || 0
  return width > 0 && height > 0 ? { width, height } : null
}

function forEachMaterialTexture(root: THREE.Object3D, visit: (texture: THREE.Texture) => void): void {
  const seen = new Set<THREE.Texture>()
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture && !seen.has(value)) {
          seen.add(value)
          visit(value)
        }
      }
    }
  })
}

/**
 * Replace image-backed material textures with small canvas images before upload.
 * Original sources are retained for restoring quality without reloading the world.
 * Compressed, data, cube and video textures are left untouched.
 */
export function setMobileTextureQuality(root: THREE.Object3D, enabled: boolean): void {
  const current = states.get(root)
  if (!enabled) {
    if (!current) return
    // A material may have been cloned after enabling the mode. Its texture shares the reduced
    // source, so restore it too, even if it did not exist during the first traversal.
    forEachMaterialTexture(root, (texture) => {
      if (current.originals.has(texture)) return
      const original = current.sourceOriginals.get(texture.source)
      if (original) current.originals.set(texture, original)
    })
    for (const [texture, original] of current.originals) {
      texture.dispose()
      texture.source = original.source
      texture.flipY = original.flipY
      texture.anisotropy = original.anisotropy
      texture.needsUpdate = true
    }
    states.delete(root)
    return
  }
  if (typeof document === 'undefined') return

  const state = current ?? {
    originals: new Map<THREE.Texture, OriginalTexture>(),
    reducedSources: new Map<THREE.Texture['source'], THREE.Texture['source']>(),
    sourceOriginals: new Map<THREE.Texture['source'], OriginalTexture>(),
  }
  const { originals, reducedSources, sourceOriginals } = state
  const visitTexture = (texture: THREE.Texture): void => {
    if (originals.has(texture)) return
    const alreadyReduced = sourceOriginals.get(texture.source)
    if (alreadyReduced) {
      originals.set(texture, alreadyReduced)
      return
    }
    const flags = texture as THREE.Texture & {
      isVideoTexture?: boolean
      isDataTexture?: boolean
      isCompressedTexture?: boolean
      isCubeTexture?: boolean
      isDataArrayTexture?: boolean
      isRenderTargetTexture?: boolean
    }
    if (flags.isVideoTexture || flags.isDataTexture || flags.isCompressedTexture ||
      flags.isCubeTexture || flags.isDataArrayTexture || flags.isRenderTargetTexture) return
    const image: unknown = texture.image
    const size = imageSize(image)
    if (!size || Math.max(size.width, size.height) <= MOBILE_TEXTURE_MAX_EDGE) return
    let source = reducedSources.get(texture.source)
    if (!source) {
      try {
        const canvas = document.createElement('canvas')
        const scale = MOBILE_TEXTURE_MAX_EDGE / Math.max(size.width, size.height)
        canvas.width = Math.max(1, Math.round(size.width * scale))
        canvas.height = Math.max(1, Math.round(size.height * scale))
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) return
        context.imageSmoothingEnabled = true
        context.imageSmoothingQuality = 'low'
        context.drawImage(image as CanvasImageSource, 0, 0, canvas.width, canvas.height)
        source = new THREE.TextureSource(canvas)
        reducedSources.set(texture.source, source)
        sourceOriginals.set(source, {
          source: texture.source, flipY: texture.flipY, anisotropy: texture.anisotropy,
        })
      } catch {
        // Unsupported or cross-origin sources continue using their original texture.
        return
      }
    }
    originals.set(texture, { source: texture.source, flipY: texture.flipY, anisotropy: texture.anisotropy })
    texture.dispose()
    texture.source = source
    // ImageBitmap uploads ignore flipY. Canvas uploads honor it, so preserve the bitmap's orientation.
    if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) texture.flipY = false
    texture.anisotropy = 1
    texture.needsUpdate = true
  }

  forEachMaterialTexture(root, visitTexture)
  states.set(root, state)
}
