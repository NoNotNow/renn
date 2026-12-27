import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { createSmokeTexture } from './smokeTexture'

// -------------------------------------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------------------------------------

function pixels(texture: THREE.CanvasTexture): Uint8ClampedArray {
  const canvas = texture.image as HTMLCanvasElement
  const context = canvas.getContext('2d')
  if (!context) throw new Error('expected a 2d context on the texture canvas')
  return context.getImageData(0, 0, canvas.width, canvas.height).data
}

function alphaAt(texture: THREE.CanvasTexture, x: number, y: number): number {
  const canvas = texture.image as HTMLCanvasElement
  return pixels(texture)[(y * canvas.width + x) * 4 + 3]
}

// -------------------------------------------------------------------------------------------------
// createSmokeTexture
// -------------------------------------------------------------------------------------------------

describe('createSmokeTexture', () => {
  it('returns a CanvasTexture flagged for upload', () => {
    const texture = createSmokeTexture()

    expect(texture).toBeInstanceOf(THREE.CanvasTexture)
    expect(texture.image).toBeInstanceOf(HTMLCanvasElement)
    // `needsUpdate` only has a setter in three; the version counters are the readable flag it drives.
    expect(texture.version).toBeGreaterThan(0)
    expect(texture.source.version).toBeGreaterThan(0)
  })

  it('defaults to 128px and honours an explicit size', () => {
    const defaultTexture = createSmokeTexture()
    const smallTexture = createSmokeTexture(64)

    expect((defaultTexture.image as HTMLCanvasElement).width).toBe(128)
    expect((defaultTexture.image as HTMLCanvasElement).height).toBe(128)
    expect((smallTexture.image as HTMLCanvasElement).width).toBe(64)
    expect((smallTexture.image as HTMLCanvasElement).height).toBe(64)
  })

  it('is a soft radial mask: opaque centre, transparent corners', () => {
    const texture = createSmokeTexture(64)
    const centre = alphaAt(texture, 32, 32)
    const nearEdge = alphaAt(texture, 62, 32)
    const corner = alphaAt(texture, 0, 0)

    expect(centre).toBeGreaterThan(200)
    expect(corner).toBe(0)
    expect(nearEdge).toBeLessThan(centre)
  })

  it('breaks the disc with noise instead of returning a perfect gradient', () => {
    const texture = createSmokeTexture(64)
    // Sample a ring halfway out: a pure gradient would give one value for every sample.
    const ring: number[] = []
    for (let i = 0; i < 16; i += 1) {
      const angle = (i / 16) * Math.PI * 2
      const x = Math.round(32 + Math.cos(angle) * 18)
      const y = Math.round(32 + Math.sin(angle) * 18)
      ring.push(alphaAt(texture, x, y))
    }

    expect(new Set(ring).size).toBeGreaterThan(1)
  })

  it('is deterministic for the same size', () => {
    const a = pixels(createSmokeTexture(48))
    const b = pixels(createSmokeTexture(48))

    expect(Array.from(a)).toEqual(Array.from(b))
  })

  it('keeps every pixel inside the 8-bit range', () => {
    const data = pixels(createSmokeTexture(32))

    for (let i = 0; i < data.length; i += 1) {
      expect(data[i]).toBeGreaterThanOrEqual(0)
      expect(data[i]).toBeLessThanOrEqual(255)
    }
  })
})
