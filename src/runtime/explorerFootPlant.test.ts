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
    plant.apply(0, 1, ground)
    const anchor = sole(root, 'L')
    plant.reset()
    root.position.z += 0.04
    plant.apply(0.03, 1, ground)
    expect(sole(root, 'L').distanceTo(anchor)).toBeLessThan(1e-6)
    plant.reset()
    expect(root.getObjectByName('Explorer_L_Thigh')!.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6)
  })

  it('aligns the sole to a sloped support and keeps its orientation fixed', () => {
    const root = rig()
    const plant = ExplorerFootPlant.create(root)!
    const normal = new THREE.Vector3(0, 1, -0.15).normalize()
    plant.apply(0, 1, p => ({ point: new THREE.Vector3(p.x, 0, p.z), normal }))
    const foot = root.getObjectByName('Explorer_L_Foot')!
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(foot.getWorldQuaternion(new THREE.Quaternion()))
    expect(up.distanceTo(normal)).toBeLessThan(1e-6)
    const rotation = foot.getWorldQuaternion(new THREE.Quaternion())
    plant.reset()
    root.rotation.y = 0.03
    plant.apply(0.02, 1, ground)
    expect(foot.getWorldQuaternion(new THREE.Quaternion()).angleTo(rotation)).toBeLessThan(1e-6)
  })

  it('releases the opposite foot during swing and clears anchors on reset', () => {
    const root = rig()
    const plant = ExplorerFootPlant.create(root)!
    let queries = 0
    const query = (p: THREE.Vector3) => { queries++; return ground(p) }
    plant.apply(0, 1, query)
    expect(queries).toBe(1)
    plant.clear()
    root.position.z = 2
    plant.apply(0.5, 1, query)
    expect(queries).toBe(2)
    expect(sole(root, 'R').z).toBeCloseTo(2.042, 5)
  })
})
