import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it, vi } from 'vitest'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { ModelMotion } from './modelMotion'

describe('Foundry sentinel articulated fist', () => {
  it('uses the articulated walking rig for the east sentinel and settles when stopped', async () => {
    const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as {
      entities: { id: string; model?: string; modelScale?: number[]; modelRotation?: number[] }[]
    }
    const east = world.entities.find(entity => entity.id === 'baked-visual-nocturne-sentinel-east')!
    expect(east.model).toBe('foundry-robot-articulated')
    const bytes = readFileSync('public/exampleWorlds/self_hunt_rebuild/assets/foundry-robot-articulated.glb')
    const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    const resolver = { loadModel: vi.fn().mockResolvedValue(gltf) } as unknown as DisposableAssetResolver
    const root = await buildEntityMesh(
      { type: 'box', width: 3.5, height: 13.8, depth: 3 }, undefined,
      [458, 7.75, -132], [0, 0, 0], [1, 1, 1], resolver, east.model,
      [0, 0, 0], east.modelRotation as [number, number, number], east.modelScale as [number, number, number],
    )
    const hip = root.getObjectByName('R_Hip')!
    const rest = hip.quaternion.clone()
    const motion = new ModelMotion(root)
    let stride = 0
    for (let frame = 0; frame < 120; frame++) {
      root.position.z -= 5 / 60
      motion.advance(root.position, 1 / 60)
      stride = Math.max(stride, hip.quaternion.angleTo(rest))
    }
    expect(stride).toBeGreaterThan(0.1)
    for (let frame = 0; frame < 180; frame++) motion.advance(root.position, 1 / 60)
    expect(hip.quaternion.angleTo(rest)).toBeLessThan(0.02)
  })

  it('raises the actual fist above its head and brings it down to ground level', async () => {
    const bytes = readFileSync('public/exampleWorlds/self_hunt_rebuild/assets/foundry-robot-articulated.glb')
    const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    const resolver = { loadModel: vi.fn().mockResolvedValue(gltf) } as unknown as DisposableAssetResolver
    const root = await buildEntityMesh(
      { type: 'box', width: 3.5, height: 13.8, depth: 3 }, undefined,
      [435, 7.3, -195], [0, Math.PI, 0], [1, 1, 1], resolver, 'foundry-robot-articulated',
      [0, 0, 0], [0, Math.PI, 0], [14.3, 14.3, 14.3],
    )
    const wrist = root.getObjectByName('R_Wrist')!
    const head = root.getObjectByName('Head')!
    const motion = new ModelMotion(root)
    const wristPosition = () => wrist.getWorldPosition(new THREE.Vector3())
    const hold = (waist: number, shoulder: number) => {
      motion.setJoints(undefined, [{ nodeName: 'Waist', pitch: waist }, { nodeName: 'R_Shoulder', pitch: shoulder }])
      for (let frame = 0; frame < 120; frame++) motion.advance(root.position, 1 / 60)
    }
    hold(-0.15, -2.7)
    expect(wristPosition().y).toBeGreaterThan(head.getWorldPosition(new THREE.Vector3()).y + 1)
    hold(1.15, -1.15)
    expect(wristPosition().y).toBeGreaterThan(0.5)
    expect(wristPosition().y).toBeLessThan(2.5)
    motion.setJoints(undefined)
    for (let frame = 0; frame < 120; frame++) motion.advance(root.position, 1 / 60)
    expect(wristPosition().y).toBeGreaterThan(2.5)
  })
})
