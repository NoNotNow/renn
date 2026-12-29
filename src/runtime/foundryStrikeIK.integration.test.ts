import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { ModelMotion } from './modelMotion'

async function foundry(yaw = 0) {
  const bytes = readFileSync('public/global/characters/foundry-sentinel.glb')
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
  const resolver = { loadModel: async () => gltf } as unknown as DisposableAssetResolver
  const root = await buildEntityMesh(
    { type: 'box', width: 3.5, height: 13.8, depth: 3 }, undefined,
    [12, 7.3, -4], [0, yaw, 0], [1, 1, 1], resolver, 'global-foundry-sentinel',
    [0, 0, 0], [0, Math.PI, 0], [14.3, 14.3, 14.3],
  )
  // These tests check the IK solution itself. The full game-loop test covers rate-limited strikes.
  delete root.getObjectByName('FoundryRobot')!.userData.rennNodeSpeedLimits
  return { root, motion: new ModelMotion(root), socket: root.getObjectByName('R_StrikeSocket')!,
    waist: root.getObjectByName('Waist')!, shoulder: root.getObjectByName('R_Shoulder')!,
    elbow: root.getObjectByName('R_Elbow')! }
}

describe('Foundry visual strike IK', () => {
  it('crouches with planted feet to reach a ground-level target', async () => {
    const { root, motion, socket } = await foundry()
    const pelvis = root.getObjectByName('Pelvis')!
    const knee = root.getObjectByName('R_Knee')!
    const neutralKnee = knee.quaternion.clone()
    const neutralHeight = pelvis.getWorldPosition(new THREE.Vector3()).y
    const target = new THREE.Vector3(root.position.x, 0, root.position.z - 3.5)
    const ground = (p: THREE.Vector3) => ({
      point: new THREE.Vector3(p.x, 0, p.z), normal: new THREE.Vector3(0, 1, 0),
    })
    motion.setStrike({ position: target.toArray(), weight: 1 })
    motion.advance(root.position, 1 / 60, ground)
    expect(pelvis.getWorldPosition(new THREE.Vector3()).y).toBeLessThan(neutralHeight - 0.5)
    expect(knee.quaternion.angleTo(neutralKnee)).toBeGreaterThan(0.2)
    for (const side of ['L', 'R']) {
      const sole = root.getObjectByName(side + '_Ankle')!.localToWorld(new THREE.Vector3(0, -.828, .25))
      expect(Math.abs(sole.y)).toBeLessThan(0.01)
    }
    expect(socket.getWorldPosition(new THREE.Vector3()).distanceTo(target)).toBeLessThan(0.2)
    motion.refreshFootPlant()
    expect(socket.getWorldPosition(new THREE.Vector3()).distanceTo(target)).toBeLessThan(0.2)
    const crouchedHeight = pelvis.getWorldPosition(new THREE.Vector3()).y
    motion.setStrike(undefined)
    motion.advance(root.position, 1 / 60, ground)
    expect(pelvis.getWorldPosition(new THREE.Vector3()).y).toBeGreaterThan(crouchedHeight)
  })

  it('keeps elbow flex on the local X hinge and extends toward distant targets', async () => {
    const { root, motion, elbow, socket } = await foundry()
    const neutral = elbow.quaternion.clone()
    const angles: number[] = []
    for (const offset of [[0, -3.3, -4], [0, -6, -3.98]]) {
      const target = new THREE.Vector3(...offset as [number, number, number]).add(root.position)
      motion.setStrike({ position: target.toArray(), weight: 1 })
      motion.advance(root.position, 1 / 60)
      const flex = neutral.clone().invert().multiply(elbow.quaternion)
      expect(Math.abs(flex.y) + Math.abs(flex.z)).toBeLessThan(1e-6)
      angles.push(2 * Math.atan2(flex.x, flex.w))
      expect(socket.getWorldPosition(new THREE.Vector3()).distanceTo(target)).toBeLessThan(.01)
    }
    expect(angles[0]).toBeLessThan(-.2)
    expect(Math.abs(angles[1]!)).toBeLessThan(.05)
  })

  it.each([0, Math.PI / 2, -1.1])('places the fist on reachable world targets at yaw %s', async yaw => {
    const { root, motion, socket, waist } = await foundry(yaw)
    const ground = (p: THREE.Vector3) => ({
      point: new THREE.Vector3(p.x, 0, p.z), normal: new THREE.Vector3(0, 1, 0),
    })
    // Legacy windup offsets must not compound the solved waist and arm pose.
    motion.setJoints(undefined, [{ nodeName: 'Waist', pitch: 1.15 }, { nodeName: 'R_Shoulder', pitch: -1.15 }])
    const waistRest = waist.quaternion.clone()
    for (const offset of [[3, -6.3, -2.3], [0, -5.3, -3.8], [1, -4.3, -4.5]]) {
      const target = new THREE.Vector3(...offset as [number, number, number])
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(root.position)
      motion.setStrike({ position: target.toArray(), weight: 1 })
      for (let frame = 0; frame < 60; frame++) motion.advance(root.position, 1 / 60, ground)
      expect(socket.getWorldPosition(new THREE.Vector3()).distanceTo(target)).toBeLessThan(0.01)
      for (let frame = 0; frame < 20; frame++) motion.refreshFootPlant()
      expect(socket.getWorldPosition(new THREE.Vector3()).distanceTo(target)).toBeLessThan(0.01)
    }
    expect(waist.quaternion.angleTo(waistRest)).toBeGreaterThan(0.1)
  })

  it('blends from the current pose and restores it when the request ends', async () => {
    const a = await foundry(), b = await foundry()
    const target = new THREE.Vector3(15, 1, -6.3)
    for (let frame = 0; frame < 30; frame++) {
      a.motion.advance(a.root.position, 1 / 60)
      b.motion.advance(b.root.position, 1 / 60)
    }
    b.motion.setStrike({ position: target.toArray(), weight: 0 })
    b.motion.advance(b.root.position, 1 / 60)
    a.motion.advance(a.root.position, 1 / 60)
    expect(a.socket.getWorldPosition(new THREE.Vector3()).distanceTo(b.socket.getWorldPosition(new THREE.Vector3()))).toBeLessThan(1e-6)
    b.motion.setStrike({ position: target.toArray(), weight: 0.5 })
    b.motion.advance(b.root.position, 1 / 60)
    const halfway = b.shoulder.quaternion.clone()
    b.motion.setStrike({ position: target.toArray(), weight: 1 })
    b.motion.advance(b.root.position, 1 / 60)
    expect(b.shoulder.quaternion.angleTo(halfway)).toBeGreaterThan(0.1)
    b.motion.setStrike(undefined)
    b.motion.advance(b.root.position, 1 / 60)
    expect(a.shoulder.quaternion.angleTo(b.shoulder.quaternion)).toBeLessThan(0.01)
    expect(a.elbow.quaternion.angleTo(b.elbow.quaternion)).toBeLessThan(0.01)
  })

  it('does not change rigs without a strike socket', () => {
    const root = new THREE.Group(), shoulder = new THREE.Group()
    shoulder.name = 'R_Shoulder'
    root.add(shoulder)
    const motion = new ModelMotion(root)
    motion.setStrike({ position: [1, 2, 3], weight: 1 })
    motion.advance(root.position, 1 / 60)
    expect(shoulder.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-7)
  })
})
