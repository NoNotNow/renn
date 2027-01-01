import { readFile } from 'node:fs/promises'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { expect, it } from 'vitest'
import { EXPLORER } from '@/globalCharacters/explorer'
import { buildLoadedEntity } from './loadWorld'
import type { DisposableAssetResolver } from './assetResolverImpl'
import { syncShadowCastersForPass } from '@/runtime/renderItemRegistryMeshSync'
import type { RenderItem } from '@/runtime/renderItem'

it('allows the Explorer’s facial and hair meshes to cast and receive shadows', async () => {
  const bytes = await readFile('public/global/characters/explorer.glb')
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
  const resolver = { loadModel: async () => gltf } as unknown as DisposableAssetResolver
  const { mesh } = await buildLoadedEntity({ ...EXPLORER.entity, id: 'explorer', characterRef: 'explorer' }, resolver)
  const facial: THREE.Mesh[] = []
  mesh.traverse(child => {
    if (child instanceof THREE.Mesh && /faceTint|beardFade/.test(child.name)) facial.push(child)
  })
  expect(facial.length).toBeGreaterThan(0)
  for (const child of facial) {
    expect(child.castShadow, child.name).toBe(true)
    expect(child.receiveShadow, child.name).toBe(true)
  }

  const scene = new THREE.Scene()
  scene.userData.directionalLight = new THREE.DirectionalLight()
  scene.userData.directionalLight.castShadow = true
  const camera = new THREE.PerspectiveCamera()
  const item = { mesh, entity: { characterRef: 'explorer' }, shadowCastsBySize: true } as unknown as RenderItem
  mesh.position.set(0, 0, 0)
  syncShadowCastersForPass([item], scene, camera)
  expect(facial.every(child => child.castShadow)).toBe(true)
  camera.position.z = 1000
  syncShadowCastersForPass([item], scene, camera)
  expect(facial.every(child => !child.castShadow)).toBe(true)
  camera.position.z = 0
  syncShadowCastersForPass([item], scene, camera)
  expect(facial.every(child => child.castShadow)).toBe(true)
})
