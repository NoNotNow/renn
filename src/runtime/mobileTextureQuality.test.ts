import { afterEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { setMobileTextureQuality } from '@/runtime/mobileTextureQuality'

afterEach(() => vi.restoreAllMocks())

describe('mobile texture quality', () => {
  it('reduces shared image sources and restores the originals when disabled', () => {
    const drawImage = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never)
    const texture = new THREE.Texture({ width: 1024, height: 512 })
    texture.anisotropy = 8
    const clone = texture.clone()
    const original = texture.source
    const root = new THREE.Scene()
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: texture })))
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: clone })))

    setMobileTextureQuality(root, true)
    expect(texture.image.width).toBe(256)
    expect(texture.image.height).toBe(128)
    expect(texture.source).toBe(clone.source)
    expect(texture.anisotropy).toBe(1)
    expect(drawImage).toHaveBeenCalledTimes(1)
    setMobileTextureQuality(root, true)
    expect(drawImage).toHaveBeenCalledTimes(1)

    setMobileTextureQuality(root, false)
    expect(texture.source).toBe(original)
    expect(clone.source).toBe(original)
    expect(texture.anisotropy).toBe(8)
  })

  it('leaves data textures and small images untouched', () => {
    const data = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const small = new THREE.Texture({ width: 64, height: 64 })
    const source = small.source
    const root = new THREE.Scene()
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: data })))
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: small })))
    setMobileTextureQuality(root, true)
    expect(small.source).toBe(source)
    expect(data.image.width).toBe(1)
    setMobileTextureQuality(root, false)
  })

  it('restores textures cloned by a material edit while mobile mode is active', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
    const texture = new THREE.Texture({ width: 1024, height: 512 })
    texture.anisotropy = 8
    const original = texture.source
    const root = new THREE.Scene()
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: texture })))
    setMobileTextureQuality(root, true)
    const edited = texture.clone()
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: edited })))
    setMobileTextureQuality(root, false)
    expect(edited.source).toBe(original)
    expect(edited.anisotropy).toBe(8)
  })
})
