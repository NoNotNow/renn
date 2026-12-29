import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it, vi } from 'vitest'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { ModelMotion } from './modelMotion'

async function vine(planting = true) {
  const bytes = readFileSync('public/global/characters/nox-vine.glb')
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
  if (!planting) gltf.scene.getObjectByName('Pelvis')!.userData.rennHumanoidGait = undefined
  const resolver = { loadModel: vi.fn().mockResolvedValue(gltf) } as unknown as DisposableAssetResolver
  const root = await buildEntityMesh(
    { type: 'box', width: 5.46, height: 12.48, depth: 3.9 }, undefined,
    [0, 9.75, 0], [0, 0, 0], [1, 1, 1], resolver, 'global-nox-vine',
    [0, 0, 0], [0, Math.PI, 0], [19.5, 19.5, 19.5],
  )
  const motion = new ModelMotion(root)
  const ground = (p: THREE.Vector3) => ({
    point: new THREE.Vector3(p.x, 0, p.z), normal: new THREE.Vector3(0, 1, 0),
  })
  const config = root.getObjectByName('Pelvis')!.userData.rennHumanoidGait as {
    legs: { ankle: string; sole: [number, number, number] }[]
  } | undefined
  const soles = config?.legs.map(leg => {
    const ankle = root.getObjectByName(leg.ankle)!
    return () => ankle.localToWorld(new THREE.Vector3(...leg.sole))
  }) ?? []
  motion.advance(root.position, 1 / 60, ground)
  return { root, motion, ground, soles }
}

describe('Nox vine walking contacts', () => {
  it('plants the supporting foot during slow travel and settles after stopping', async () => {
    const { root, motion, ground, soles } = await vine()
    const previous = soles.map(s => s())
    let planted = 0, lifted = 0, drift = 0
    for (let frame = 0; frame < 300; frame++) {
      if (frame < 180) root.position.z -= 2 / 60
      motion.advance(root.position, 1 / 60, ground)
      for (let i = 0; i < soles.length; i++) {
        const point = soles[i]!()
        if (point.y > 0.02) lifted++
        if (Math.abs(point.y) < 0.00001 && Math.abs(previous[i]!.y) < 0.00001) {
          planted++
          drift = Math.max(drift, point.distanceTo(previous[i]!))
        }
        previous[i] = point
      }
    }
    expect(planted).toBeGreaterThan(100)
    expect(lifted).toBeGreaterThan(20)
    expect(drift).toBeLessThan(0.001)
    for (const sole of soles) expect(Math.abs(sole().y)).toBeLessThan(0.01)
  })

  it('keeps the existing running pose at high speed', async () => {
    const planted = await vine(), original = await vine(false)
    for (let frame = 0; frame < 120; frame++) {
      for (const sim of [planted, original]) {
        sim.root.position.z -= 12 / 60
        sim.motion.advance(sim.root.position, 1 / 60, sim.ground)
      }
      if (frame < 60) continue
      for (const name of ['Body', 'L_Hip', 'R_Hip', 'L_Knee', 'R_Knee', 'L_Ankle', 'R_Ankle']) {
        const a = planted.root.getObjectByName(name)!, b = original.root.getObjectByName(name)!
        expect(a.getWorldPosition(new THREE.Vector3()).distanceTo(b.getWorldPosition(new THREE.Vector3()))).toBeLessThan(1e-5)
        expect(a.getWorldQuaternion(new THREE.Quaternion()).angleTo(b.getWorldQuaternion(new THREE.Quaternion()))).toBeLessThan(1e-5)
      }
    }
  })

  it('preserves the authored reach and carry pose while stationary', async () => {
    const planted = await vine(), original = await vine(false)
    for (const sim of [planted, original]) sim.motion.setReach({ position: [1, 4, -4], bend: 1 })
    for (let frame = 0; frame < 90; frame++) {
      for (const sim of [planted, original]) sim.motion.advance(sim.root.position, 1 / 60, sim.ground)
    }
    for (const name of ['Body', 'L_Hip', 'R_Hip', 'L_Shoulder', 'R_Shoulder', 'GrabSocket']) {
      const a = planted.root.getObjectByName(name)!, b = original.root.getObjectByName(name)!
      expect(a.getWorldPosition(new THREE.Vector3()).distanceTo(b.getWorldPosition(new THREE.Vector3()))).toBeLessThan(1e-5)
    }
  })
})
