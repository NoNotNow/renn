import { readFileSync } from 'node:fs'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { ExplorerFootPlant } from './explorerFootPlant'

function rig() {
  const root = new THREE.Group()
  root.userData.characterRig = { explorerGait: true }
  for (const [side, x] of [['L', 0.13], ['R', -0.13]] as const) {
    const thigh = new THREE.Bone()
    thigh.name = `Explorer_${side}_Thigh`
    thigh.position.set(x, 0.8, 0)
    const shin = new THREE.Bone()
    shin.name = `Explorer_${side}_Shin`
    shin.position.set(0, -0.35, 0.12)
    const foot = new THREE.Bone()
    foot.name = `Explorer_${side}_Foot`
    foot.position.set(0, -0.32, -0.12)
    root.add(thigh)
    thigh.add(shin)
    shin.add(foot)
  }
  return root
}

const sole = (root: THREE.Object3D, side: string) => {
  const foot = root.getObjectByName(`Explorer_${side}_Foot`)!
  foot.updateWorldMatrix(true, false)
  return new THREE.Vector3(0, -0.13, 0.042).applyMatrix4(foot.matrixWorld)
}
const ground = (p: THREE.Vector3) => ({
  point: new THREE.Vector3(p.x, 0, p.z),
  normal: new THREE.Vector3(0, 1, 0),
})

describe('explorer foot planting', () => {
  it('only enables planting for tagged rigs', () => {
    const root = rig()
    delete root.userData.characterRig
    expect(ExplorerFootPlant.create(root)).toBeNull()
  })

  it('keeps the stance sole fixed as the root advances and restores the pose', () => {
    const root = rig()
    const plant = ExplorerFootPlant.create(root)!
    plant.advanceAndApply(0, 1, ground, 1 / 60)
    const anchor = sole(root, 'L')
    plant.reset()
    root.position.z += 0.04
    plant.advanceAndApply(0.03, 1, ground, 1 / 60)
    expect(sole(root, 'L').distanceTo(anchor)).toBeLessThan(1e-6)
    plant.reset()
    expect(root.getObjectByName('Explorer_L_Thigh')!.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6)
  })

  it('aligns the sole to a sloped support and keeps its orientation fixed', () => {
    const root = rig()
    const plant = ExplorerFootPlant.create(root)!
    const normal = new THREE.Vector3(0, 1, -0.15).normalize()
    const slope = (p: THREE.Vector3) => ({ point: new THREE.Vector3(p.x, 0, p.z), normal })
    plant.advanceAndApply(0, 1, slope, 1 / 60)
    const foot = root.getObjectByName('Explorer_L_Foot')!
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(foot.getWorldQuaternion(new THREE.Quaternion()))
    expect(up.distanceTo(normal)).toBeLessThan(1e-6)
    const rotation = foot.getWorldQuaternion(new THREE.Quaternion())
    plant.reset()
    root.rotation.y = 0.03
    plant.advanceAndApply(0.02, 1, ground, 1 / 60)
    expect(foot.getWorldQuaternion(new THREE.Quaternion()).angleTo(rotation)).toBeLessThan(1e-6)
  })

  it('keeps the sole on its tread and clears the higher riser with the toe', () => {
    const root = rig()
    const plant = ExplorerFootPlant.create(root)!
    const stairs = (p: THREE.Vector3) => ({
      point: new THREE.Vector3(p.x, p.z >= 0.07 ? 0.12 : 0, p.z),
      normal: new THREE.Vector3(0, 1, 0),
    })
    plant.advanceAndApply(0, 1, stairs, 1 / 60, { crouch: 0, airborne: false, traversal: true })
    const contact = sole(root, 'L')
    expect(contact.y).toBeCloseTo(0, 5)
    expect(contact.z + 0.046).toBeLessThan(0.07)
    plant.reset()
  })

  it.each([0.25, 0.5])('plants the exported explorer on %s m stair treads', async rise => {
    const bytes = readFileSync('public/global/characters/explorer-source.glb')
    const buffer = new ArrayBuffer(bytes.length)
    new Uint8Array(buffer).set(bytes)
    const gltf = await new GLTFLoader().parseAsync(buffer, '')
    const root = new THREE.Group()
    root.add(gltf.scene)
    registerCharacterClips(root, gltf.scene, gltf.animations)
    const animation = CharacterAnimation.create(root)!
    const tread = (z: number) => Math.max(0, Math.ceil(z / 0.5) * rise)
    const query = (p: THREE.Vector3) => ({
      point: new THREE.Vector3(p.x, tread(p.z), p.z), normal: new THREE.Vector3(0, 1, 0),
    })
    const errors: number[] = []
    let contacts = 0, frames = 0
    try {
      for (let frame = 0; frame < 240; frame++) {
        const z = -0.8 + frame / 120
        root.position.set(0, tread(z), z)
        animation.advance(root.position, 1 / 60, query,
          { grounded: true, airborne: false, verticalVelocity: 0, crouch: 0, traversal: true })
        if (frame < 20) continue
        const feet = ['L', 'R'].map(side => sole(gltf.scene, side))
        const error = Math.min(...feet.map(p => Math.abs(p.y - tread(p.z))))
        errors.push(error)
        if (error < 0.01) contacts++
        frames++
      }
      errors.sort((a, b) => a - b)
      expect(contacts / frames).toBeGreaterThan(0.85)
      // A missed swing can briefly be high, but the planted contacts must not
      // leave the stair for a visible fraction of the traversal.
      expect(errors[Math.floor(errors.length * 0.9)]).toBeLessThan(0.04)
    } finally { animation.dispose() }
  })

  it('keeps a planted sole in the moving support frame', () => {
    const root = rig()
    const plant = ExplorerFootPlant.create(root)!
    const position = new THREE.Vector3()
    const rotation = new THREE.Quaternion()
    const support = () => ({ position: position.clone(), rotation: rotation.clone() })
    const query = (p: THREE.Vector3) => ({ ...ground(p), support })
    plant.advanceAndApply(0, 1, query, 1 / 60)
    const local = sole(root, 'L')
    plant.reset()
    position.x = 0.035
    rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.02)
    root.position.copy(position)
    root.quaternion.copy(rotation)
    plant.advanceAndApply(0, 1, query, 1 / 60)
    const expected = local.applyQuaternion(rotation).add(position)
    expect(sole(root, 'L').distanceTo(expected)).toBeLessThan(1e-6)
  })

  it('releases the opposite foot during swing and clears anchors on reset', () => {
    const root = rig()
    const plant = ExplorerFootPlant.create(root)!
    let queries = 0
    const query = (p: THREE.Vector3) => { queries++; return ground(p) }
    plant.advanceAndApply(0, 1, query, 1 / 60)
    expect(queries).toBe(1)
    plant.clear()
    root.position.z = 2
    plant.advanceAndApply(0.5, 1, query, 1 / 60)
    expect(queries).toBe(2)
    expect(sole(root, 'R').z).toBeCloseTo(2.042, 5)
  })

  it.each(['sideways', 'pivot'] as const)('steps and replants during %s even with no walk weight', mode => {
    const root = rig()
    const plant = ExplorerFootPlant.create(root)!
    plant.advanceAndApply(0, 0, ground, 1 / 60)
    const initial = [sole(root, 'L'), sole(root, 'R')]
    let highest = 0
    for (let frame = 1; frame <= 90; frame++) {
      plant.reset()
      if (mode === 'sideways') root.position.x = frame / 120
      else root.rotation.y = frame / 45
      plant.advanceAndApply(0, 0, ground, 1 / 60)
      highest = Math.max(highest, sole(root, 'L').y, sole(root, 'R').y)
    }
    expect(highest).toBeGreaterThan(mode === 'sideways' ? 0.03 : 0.06)
    expect(Math.max(sole(root, 'L').distanceTo(initial[0]), sole(root, 'R').distanceTo(initial[1]))).toBeGreaterThan(0.1)
  })

  it.each([-1, 1])('turns on a planted forefoot for a small in-place turn (%s)', direction => {
    const root = rig()
    const plant = ExplorerFootPlant.create(root)!
    const foot = root.getObjectByName(`Explorer_${direction > 0 ? 'L' : 'R'}_Foot`)!
    const toe = () => {
      foot.updateWorldMatrix(true, false)
      return new THREE.Vector3(0, -0.13, 0.088).applyMatrix4(foot.matrixWorld)
    }
    plant.advanceAndApply(0, 0, ground, 1 / 60)
    const initial = toe()
    for (let frame = 1; frame <= 8; frame++) {
      plant.reset()
      root.rotation.y = direction * frame * 0.025
      plant.advanceAndApply(0, 0, ground, 1 / 60)
    }
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(foot.getWorldQuaternion(new THREE.Quaternion()))
    const heel = new THREE.Vector3(0, -0.13, -0.078).applyMatrix4(foot.matrixWorld)
    expect(toe().distanceTo(initial)).toBeLessThan(0.005)
    expect(Math.atan2(forward.x, forward.z) * direction).toBeGreaterThan(0.12)
    expect(heel.y).toBeGreaterThan(toe().y + 0.025)
  })

  it('drops the pivot contact after a teleport', () => {
    const root = rig()
    const plant = ExplorerFootPlant.create(root)!
    plant.advanceAndApply(0, 0, ground, 1 / 60)
    plant.reset()
    root.rotation.y = 0.1
    plant.advanceAndApply(0, 0, ground, 1 / 60)
    plant.reset()
    root.position.x = 5
    plant.advanceAndApply(0, 0, ground, 1 / 60)
    expect(sole(root, 'L').x).toBeGreaterThan(4)
  })

  it('reverses a short turn without releasing the forefoot', () => {
    const root = rig()
    const plant = ExplorerFootPlant.create(root)!
    const foot = root.getObjectByName('Explorer_L_Foot')!
    const toe = () => {
      foot.updateWorldMatrix(true, false)
      return new THREE.Vector3(0, -0.13, 0.088).applyMatrix4(foot.matrixWorld)
    }
    plant.advanceAndApply(0, 0, ground, 1 / 60)
    const contact = toe()
    for (let frame = 1; frame <= 16; frame++) {
      plant.reset()
      root.rotation.y = Math.min(frame, 16 - frame) * 0.025
      plant.advanceAndApply(0, 0, ground, 1 / 60)
      expect(toe().distanceTo(contact)).toBeLessThan(0.005)
    }
  })

  it('reprojects stance contacts at interpolated root positions', () => {
    const root = rig()
    const plant = ExplorerFootPlant.create(root)!
    plant.advanceAndApply(0, 1, ground, 1 / 60)
    const anchor = sole(root, 'L')
    for (let i = 0; i < 10; i++) {
      root.position.z = i * 0.003
      plant.reproject(0, 1)
      expect(sole(root, 'L').distanceTo(anchor)).toBeLessThan(1e-6)
    }
  })

  it('keeps authoritative pose history independent of render reprojections', () => {
    const root = rig()
    const controlRoot = rig()
    const plant = ExplorerFootPlant.create(root)!
    const control = ExplorerFootPlant.create(controlRoot)!
    plant.advanceAndApply(0, 0, ground, 1 / 60)
    control.advanceAndApply(0, 0, ground, 1 / 60)

    // Display poses move the unplanted feet without recording contact history.
    root.position.x = 0.03
    plant.reproject(0, 0)
    expect(sole(root, 'L').distanceTo(sole(controlRoot, 'L'))).toBeGreaterThan(0.02)

    // A turn captures the last authoritative pose as its pivot contact.
    root.position.copy(controlRoot.position)
    plant.reset()
    control.reset()
    root.rotation.y = controlRoot.rotation.y = 0.025
    plant.advanceAndApply(0, 0, ground, 1 / 60)
    control.advanceAndApply(0, 0, ground, 1 / 60)
    for (const side of ['L', 'R']) {
      expect(sole(root, side).distanceTo(sole(controlRoot, side))).toBeLessThan(1e-6)
    }
  })
})
