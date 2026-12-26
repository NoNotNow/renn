import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { materialFromRef } from './createPrimitive'
import type { DisposableAssetResolver } from './assetResolverImpl'

describe('material texture mapping', () => {
  it('keeps UV transforms and wrapping independent for surfaces sharing an image', async () => {
    const source = new THREE.Texture()
    const resolver = {
      isVideoAsset: () => false,
      loadTexture: async () => source,
    } as unknown as DisposableAssetResolver
    const first = await materialFromRef({
      map: 'floor', mapRepeat: [8, 4, 0], mapWrapS: 'mirroredRepeat', mapOffset: [0.2, 0, 0],
    }, resolver)
    const second = await materialFromRef({ map: 'floor' }, resolver)
    expect(first.map).not.toBe(second.map)
    expect(first.map?.repeat.toArray()).toEqual([8, 4])
    expect(first.map?.offset.toArray()).toEqual([0.2, 0])
    expect(first.map?.wrapS).toBe(THREE.MirroredRepeatWrapping)
    expect(second.map?.repeat.toArray()).toEqual([1, 1])
    expect(second.map?.wrapS).toBe(THREE.RepeatWrapping)
    expect(source.repeat.toArray()).toEqual([1, 1])
    expect(source.wrapS).toBe(THREE.ClampToEdgeWrapping)
    first.map?.dispose()
    second.map?.dispose()
    first.dispose()
    second.dispose()
    source.dispose()
  })
})
