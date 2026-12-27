import * as THREE from 'three'

/**
 * Procedural sprite used by every smoke and flame billboard in the launch effect.
 *
 * A plain radial gradient reads as a soft dot; smoke needs structure, so the radial falloff is
 * multiplied by a small deterministic value-noise field. The result is one alpha mask with a soft
 * edge, a bright centre (so additive flames have a hot core) and noise-broken cover (so normal-blended
 * smoke looks like cloud rather than a grid of discs).
 *
 * The noise is hashed from integer lattice coordinates, not `Math.random`, so two calls with the same
 * size produce byte-identical pixels. That keeps tests and screenshots stable.
 */

const DEFAULT_SIZE_PX = 128
const NOISE_SEED = 0x51f5a3
const OCTAVES = 4

/** Deterministic 32-bit hash of a lattice point -> [0, 1). */
function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Smoothstep, so lattice cells blend without visible seams. */
function smooth(t: number): number {
  return t * t * (3 - 2 * t)
}

/** Bilinear value noise on the integer lattice. */
function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = smooth(x - xi)
  const fy = smooth(y - yi)
  const a = hash2(xi, yi, seed)
  const b = hash2(xi + 1, yi, seed)
  const c = hash2(xi, yi + 1, seed)
  const d = hash2(xi + 1, yi + 1, seed)
  const top = a + (b - a) * fx
  const bottom = c + (d - c) * fx
  return top + (bottom - top) * fy
}

/** Fractal sum of value noise, normalised to [0, 1]. */
function fbm(x: number, y: number, seed: number): number {
  let sum = 0
  let amplitude = 0.5
  let frequency = 1
  let norm = 0
  for (let octave = 0; octave < OCTAVES; octave += 1) {
    sum += amplitude * valueNoise(x * frequency, y * frequency, seed + octave * 977)
    norm += amplitude
    amplitude *= 0.5
    frequency *= 2.07
  }
  return norm > 0 ? sum / norm : 0
}

/**
 * Soft, noise-broken radial sprite used for smoke and flame billboards. Deterministic.
 *
 * RGB carries brightness only (the per-instance tint arrives through the vertex colour), alpha
 * carries coverage. `CanvasTexture` is returned already flagged `needsUpdate` so the first frame
 * uploads it even when the texture is created after the renderer warmed up.
 */
export function createSmokeTexture(sizePx: number = DEFAULT_SIZE_PX): THREE.CanvasTexture {
  const size = Number.isFinite(sizePx) ? Math.max(2, Math.floor(sizePx)) : DEFAULT_SIZE_PX
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size

  const context = canvas.getContext('2d')
  const texture = new THREE.CanvasTexture(canvas)
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.generateMipmaps = false
  texture.colorSpace = THREE.SRGBColorSpace

  if (context) {
    const image = context.createImageData(size, size)
    const data = image.data
    const centre = (size - 1) / 2
    const radius = size / 2
    const noiseScale = 3.4

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const dx = (x - centre) / radius
        const dy = (y - centre) / radius
        const distance = Math.min(1, Math.sqrt(dx * dx + dy * dy))
        const falloff = 1 - smooth(distance)
        const cloud = fbm((x / size) * noiseScale, (y / size) * noiseScale, NOISE_SEED)
        // Noise decides how much of the radial disc survives, which is what breaks the circular edge.
        const coverage = Math.max(0, Math.min(1, falloff * (0.35 + 1.15 * cloud)))
        const alpha = Math.pow(coverage, 1.35)
        // Hot centre for additive flames; smoke tints it back down through its instance colour.
        const brightness = 0.7 + 0.3 * falloff
        const offset = (y * size + x) * 4
        data[offset] = Math.round(255 * brightness)
        data[offset + 1] = Math.round(255 * brightness)
        data[offset + 2] = Math.round(255 * brightness)
        data[offset + 3] = Math.round(255 * alpha)
      }
    }

    context.putImageData(image, 0, 0)
  }

  // A context-less canvas (very old headless environments) still yields an opaque texture object that
  // renders nothing rather than throwing during scene construction.
  texture.needsUpdate = true
  return texture
}
