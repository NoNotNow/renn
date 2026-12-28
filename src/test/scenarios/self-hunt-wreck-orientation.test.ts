import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { convertZUpToYUpIfNeeded } from '@/utils/normalizeModelToUnitCube'

it('keeps the authored wreck horizontal and grounded on import', async () => {
  const bytes = readFileSync('public/exampleWorlds/self_hunt_rebuild/assets/hunt-wreck.glb')
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
  convertZUpToYUpIfNeeded(gltf.scene)
  const bounds = new THREE.Box3().setFromObject(gltf.scene, true)
  const size = bounds.getSize(new THREE.Vector3())
  expect(size.toArray()).toEqual([12, 5, 18])
  expect(bounds.min.y).toBeCloseTo(0)
})
