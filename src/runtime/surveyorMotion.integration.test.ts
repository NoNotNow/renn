import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it, vi } from 'vitest'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { ModelMotion } from './modelMotion'
import { GUARD_CHARACTERS } from '@/globalCharacters/guards'

describe('surveyor articulated locomotion', () => {
  it('faces the controller forward direction in the shared guard and world', async () => {
    const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8'))
    const guard = world.entities.find((entity: { id: string }) => entity.id === 'nocturne_district_00145')
    expect(guard.modelRotation).toEqual(GUARD_CHARACTERS.surveyor!.entity.modelRotation)
    const bytes = readFileSync('public/global/characters/surveyor.glb')
    const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    const resolver = { loadModel: vi.fn().mockResolvedValue(gltf) } as unknown as DisposableAssetResolver
    for (const yaw of [0, Math.PI / 2, Math.PI]) {
      const root = await buildEntityMesh(
        { type: 'box', width: 6.8, height: 5.6, depth: 7.5 }, undefined,
        [0, 3.084, 0], [0, yaw, 0], [1, 1, 1], resolver, 'global-surveyor',
        [0, 0, 0], [0, Math.PI, 0], [8, 8, 8],
      )
      const body = root.getObjectByName('SurveyorBody')!
      const front = new THREE.Vector3(0, 0, 1).applyQuaternion(body.getWorldQuaternion(new THREE.Quaternion()))
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(root.quaternion)
      expect(front.dot(forward)).toBeCloseTo(1)
      const frontFoot = root.getObjectByName('Leg_1_Front_Foot')!.getWorldPosition(new THREE.Vector3())
      const rearFoot = root.getObjectByName('Leg_1_Rear_Foot')!.getWorldPosition(new THREE.Vector3())
      expect(frontFoot.sub(rearFoot).dot(forward)).toBeGreaterThan(0)
    }
  })

  it('moves its diagonal legs and keeps a foot near the ground while travelling', async () => {
    const bytes = readFileSync('public/global/characters/surveyor.glb')
    const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    const resolver = { loadModel: vi.fn().mockResolvedValue(gltf) } as unknown as DisposableAssetResolver
    const root = await buildEntityMesh(
      { type: 'box', width: 6.8, height: 5.6, depth: 7.5 }, undefined,
      [0, 3.084, 0], [0, 0, 0], [1, 1, 1], resolver, 'global-surveyor',
      [0, 0, 0], [0, Math.PI, 0], [8, 8, 8],
    )
    const hips = ['Leg_1_Front_Hip', 'Leg_-1_Rear_Hip'].map(name => root.getObjectByName(name)!)
    const feet = ['Leg_1_Front_Foot', 'Leg_-1_Front_Foot', 'Leg_1_Rear_Foot', 'Leg_-1_Rear_Foot']
      .map(name => root.getObjectByName(name)!)
    const rest = hips.map(hip => hip.quaternion.clone())
    const motion = new ModelMotion(root)
    let excursion = 0, maxGroundError = 0, lift = 0
    const sole = (foot: THREE.Object3D) => Math.min(...[[0, -.15, 0], [0, -.14, .12], [0, -.14, -.12]]
      .map(point => foot.localToWorld(new THREE.Vector3(...point as [number, number, number])).y))
    const ground = Math.min(...feet.map(sole))
    for (let frame = 0; frame < 180; frame++) {
      root.position.z -= 4.5 / 60
      motion.advance(root.position, 1 / 60)
      excursion = Math.max(excursion, ...hips.map((hip, i) => hip.quaternion.angleTo(rest[i]!)))
      const heights = feet.map(sole)
      maxGroundError = Math.max(maxGroundError, Math.abs(Math.min(...heights) - ground))
      lift = Math.max(lift, Math.max(...heights) - ground)
    }
    expect(excursion).toBeGreaterThan(.1)
    expect(lift).toBeGreaterThan(.03)
    expect(maxGroundError).toBeLessThan(.02)
  })
})
