import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { CameraConfig, CameraMode } from '@/types/world'
import { CameraController } from './cameraController'

function view(config: CameraConfig) {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1)
  const controller = new CameraController({
    camera, scene: new THREE.Scene(), cameraConfig: config,
    getEntityPosition: () => new THREE.Vector3(2, 1, 3),
  })
  controller.update(1 / 60)
  return { camera, controller }
}

describe('follow target offset', () => {
  const modes: CameraMode[] = ['follow', 'thirdPerson', 'tracking', 'fluid']
  for (const mode of modes) {
    it(`aims at the world-space offset in ${mode} without moving the camera`, () => {
      const config: CameraConfig = { control: 'follow', mode, target: 'player', distance: 4, height: 1 }
      const baseline = view(config).camera
      const shifted = view({ ...config, followTargetOffset: [1, 2, -1] }).camera
      const expected = new THREE.Vector3(3, 3, 2).sub(shifted.position).normalize()
      expect(shifted.position.distanceTo(baseline.position)).toBeLessThan(1e-8)
      expect(shifted.getWorldDirection(new THREE.Vector3()).distanceTo(expected)).toBeLessThan(1e-8)
    })
  }
  it('offsets adaptive focus without shifting the collision pivot', () => {
    const config: CameraConfig = { control: 'follow', mode: 'thirdPerson', target: 'player',
      distance: 4, height: 1, safeFollow: true }
    const baseline = view(config).camera
    const shifted = view({ ...config, followTargetOffset: [1, 2, -1] }).camera
    expect(shifted.position.distanceTo(baseline.position)).toBeLessThan(1e-8)
    expect(shifted.getWorldDirection(new THREE.Vector3()).distanceTo(
      new THREE.Vector3(3, 3.25, 2).sub(shifted.position).normalize(),
    )).toBeLessThan(1e-8)
  })
  it('offsets first-person aim without moving the eye', () => {
    const config: CameraConfig = { control: 'follow', mode: 'firstPerson', target: 'player' }
    const baseline = view(config).camera
    const shifted = view({ ...config, followTargetOffset: [2, 0, 0] }).camera
    const expected = baseline.getWorldDirection(new THREE.Vector3()).multiplyScalar(10).add(new THREE.Vector3(2, 0, 0)).normalize()
    expect(shifted.position.distanceTo(baseline.position)).toBeLessThan(1e-8)
    expect(shifted.getWorldDirection(new THREE.Vector3()).distanceTo(expected)).toBeLessThan(1e-8)
  })
  it('leaves free camera unchanged', () => {
    const config: CameraConfig = { control: 'free', mode: 'thirdPerson', target: 'player' }
    const baseline = view(config).camera
    const shifted = view({ ...config, followTargetOffset: [2, 3, 4] }).camera
    expect(shifted.position.toArray()).toEqual(baseline.position.toArray())
    expect(shifted.quaternion.toArray()).toEqual(baseline.quaternion.toArray())
  })
})
