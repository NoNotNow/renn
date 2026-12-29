import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it, vi } from 'vitest'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { ModelMotion } from './modelMotion'

async function sentinel() {
  const bytes = readFileSync('public/global/characters/foundry-sentinel.glb')
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
  const resolver = { loadModel: vi.fn().mockResolvedValue(gltf) } as unknown as DisposableAssetResolver
  const root = await buildEntityMesh(
    { type: 'box', width: 3.5, height: 13.8, depth: 3 }, undefined,
    [0, 7.15, 0], [0, 0, 0], [1, 1, 1], resolver, 'global-foundry-sentinel',
    [0, 0, 0], [0, Math.PI, 0], [14.3, 14.3, 14.3],
  )
  const motion = new ModelMotion(root)
  const soles = ['L', 'R'].map(side => {
    const ankle = root.getObjectByName(side + '_Ankle')!
    return () => ankle.localToWorld(new THREE.Vector3(0, -0.828, 0.25))
  })
  const ground = (p: THREE.Vector3) => ({
    point: new THREE.Vector3(p.x, 0, p.z), normal: new THREE.Vector3(0, 1, 0),
  })
  motion.advance(root.position, 1 / 60, ground)
  return { root, motion, soles, ground }
}

describe('Foundry sentinel foot planting', () => {
  it('swings the arms against the feet and turns the waist with the stride', async () => {
    const { root, motion, soles, ground } = await sentinel()
    const pelvis = root.getObjectByName('Pelvis')!
    const leftShoulder = root.getObjectByName('L_Shoulder')!
    const waist = root.getObjectByName('Waist')!
    let armCorrelation = 0, waistCorrelation = 0, samples = 0
    for (let frame = 0; frame < 180; frame++) {
      root.position.z -= 5 / 60
      motion.advance(root.position, 1 / 60, ground)
      if (frame < 30) continue
      const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(pelvis.getWorldQuaternion(new THREE.Quaternion()))
      const separation = soles[0]!().sub(soles[1]!()).dot(forward)
      armCorrelation += separation * leftShoulder.rotation.x
      waistCorrelation += separation * waist.rotation.y
      samples++
    }
    expect(armCorrelation / samples).toBeGreaterThan(0.1)
    expect(waistCorrelation / samples).toBeGreaterThan(0.03)
  })

  it('keeps the strike override when reprojecting the planted pose', async () => {
    const { root, motion, ground } = await sentinel()
    const shoulder = root.getObjectByName('R_Shoulder')!
    const waist = root.getObjectByName('Waist')!
    motion.setJoints(undefined, [{ nodeName: 'Waist', pitch: 1.15 }, { nodeName: 'R_Shoulder', pitch: -1.15 }])
    for (let frame = 0; frame < 120; frame++) motion.advance(root.position, 1 / 60, ground)
    const shoulderPose = shoulder.quaternion.clone(), waistPose = waist.quaternion.clone()
    expect(Math.abs(shoulder.rotation.x)).toBeGreaterThan(1)
    expect(Math.abs(waist.rotation.x)).toBeGreaterThan(1)
    for (let frame = 0; frame < 5; frame++) motion.refreshFootPlant()
    expect(shoulder.quaternion.angleTo(shoulderPose)).toBeLessThan(1e-6)
    expect(waist.quaternion.angleTo(waistPose)).toBeLessThan(1e-6)
  })

  it('plants a sole during travel in both directions and settles after stopping', async () => {
    const { root, motion, soles, ground } = await sentinel()
    expect(motion.usesFootPlant).toBe(true)
    const previous = soles.map(s => s())
    let plantedFrames = 0, liftedFrames = 0, drift = 0
    for (let frame = 0; frame < 360; frame++) {
      if (frame < 120) root.position.z -= 5 / 60
      else if (frame < 240) root.position.z += 5 / 60
      motion.advance(root.position, 1 / 60, ground)
      for (let i = 0; i < soles.length; i++) {
        const point = soles[i]!()
        if (point.y > 0.05) liftedFrames++
        if (Math.abs(point.y) < 0.00001 && Math.abs(previous[i]!.y) < 0.00001) {
          plantedFrames++
          drift = Math.max(drift, point.distanceTo(previous[i]!))
        }
        previous[i] = point
      }
    }
    expect(plantedFrames).toBeGreaterThan(100)
    expect(liftedFrames).toBeGreaterThan(30)
    expect(drift).toBeLessThan(0.001)
    for (const sole of soles) expect(Math.abs(sole().y)).toBeLessThan(0.01)
  })

  it('steps around a turn while keeping planted contacts fixed', async () => {
    const { root, motion, soles, ground } = await sentinel()
    const previous = soles.map(s => s())
    let lifted = 0, planted = 0, drift = 0
    for (let frame = 0; frame < 240; frame++) {
      root.rotation.y += Math.PI / 120
      motion.advance(root.position, 1 / 60, ground)
      for (let i = 0; i < soles.length; i++) {
        const point = soles[i]!()
        if (point.y > 0.05) lifted++
        if (Math.abs(point.y) < 0.00001 && Math.abs(previous[i]!.y) < 0.00001) {
          planted++
          drift = Math.max(drift, point.distanceTo(previous[i]!))
        }
        previous[i] = point
      }
    }
    expect(lifted).toBeGreaterThan(5)
    expect(planted).toBeGreaterThan(50)
    expect(drift).toBeLessThan(0.001)
  })

  it('replants after a teleport', async () => {
    const { root, motion, soles, ground } = await sentinel()
    root.position.x += 50
    motion.advance(root.position, 1 / 60, ground)
    for (const sole of soles) {
      expect(sole().x).toBeGreaterThan(45)
      expect(Math.abs(sole().y)).toBeLessThan(0.01)
    }
  })

  it('reprojects planted soles at display poses without changing the next physics step', async () => {
    const displayed = await sentinel()
    const authoritative = await sentinel()
    const dt = 1 / 60
    for (let frame = 0; frame < 60; frame++) {
      for (const actor of [displayed, authoritative]) {
        actor.root.position.z -= 5 * dt
        actor.motion.advance(actor.root.position, dt, actor.ground)
      }
    }
    const contacts = displayed.soles.map(sole => sole())
    const planted = contacts.map(point => Math.abs(point.y) < 0.00001)
    expect(planted.some(Boolean)).toBe(true)
    const physicsZ = displayed.root.position.z
    // Display interpolation moves the root back towards the preceding physics pose.
    displayed.root.position.z += 5 * dt * 0.6
    for (let frame = 0; frame < 4; frame++) {
      displayed.motion.refreshFootPlant()
      displayed.soles.forEach((sole, i) => {
        if (planted[i]) expect(sole().distanceTo(contacts[i]!)).toBeLessThan(0.001)
      })
    }
    displayed.root.position.z = physicsZ - 5 * dt
    authoritative.root.position.z = physicsZ - 5 * dt
    displayed.motion.advance(displayed.root.position, dt, displayed.ground)
    authoritative.motion.advance(authoritative.root.position, dt, authoritative.ground)
    displayed.soles.forEach((sole, i) => {
      expect(sole().distanceTo(authoritative.soles[i]!())).toBeLessThan(0.0001)
    })
  })
})
