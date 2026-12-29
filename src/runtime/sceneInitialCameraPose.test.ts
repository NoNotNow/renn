import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, Quaternion, Vector3 } from 'three'
import type { CameraConfig } from '@/types/world'
import { applyInitialSceneCameraPose } from './sceneInitialCameraPose'

const halfSqrt = Math.SQRT1_2
const config: CameraConfig = {
  control: 'free', mode: 'follow', target: '',
  editorFreePose: { position: [4, 5, 6], quaternion: [0, halfSqrt, 0, halfSqrt] },
  defaultPosition: [7, 8, 9], defaultRotation: [Math.PI / 2, 0, 0],
}
const saved = () => ({
  position: new Vector3(1, 2, 3),
  quaternion: new Quaternion(0, 0, halfSqrt, halfSqrt),
  up: new Vector3(1, 0, 0),
})

describe('initial scene camera pose', () => {
  it('prefers the saved session pose for free placement and copies its values', () => {
    const cam = new PerspectiveCamera()
    const pose = saved()
    applyInitialSceneCameraPose(cam, config, false, pose)
    expect(cam.position.toArray()).toEqual([1, 2, 3])
    expect(cam.quaternion.toArray()).toEqual([0, 0, halfSqrt, halfSqrt])
    expect(cam.up.toArray()).toEqual([1, 0, 0])
    cam.position.set(99, 99, 99)
    cam.quaternion.identity()
    cam.up.set(0, 1, 0)
    expect(pose.position.toArray()).toEqual([1, 2, 3])
    expect(pose.quaternion.toArray()).toEqual([0, 0, halfSqrt, halfSqrt])
    expect(pose.up.toArray()).toEqual([1, 0, 0])
  })

  it('uses the editor pose when no session pose exists and leaves the config untouched', () => {
    const cam = new PerspectiveCamera()
    const before = structuredClone(config)
    cam.up.set(1, 0, 0)
    applyInitialSceneCameraPose(cam, config, false, null)
    expect(cam.position.toArray()).toEqual([4, 5, 6])
    expect(cam.quaternion.toArray()).toEqual([0, halfSqrt, 0, halfSqrt])
    expect(cam.up.toArray()).toEqual([0, 1, 0])
    cam.position.set(0, 0, 0)
    cam.quaternion.identity()
    expect(config).toEqual(before)
  })

  it('uses configured defaults in follow mode, with edit navigation restoring free placement', () => {
    const cam = new PerspectiveCamera()
    const follow: CameraConfig = { ...config, control: 'follow' }
    const pose = saved()
    applyInitialSceneCameraPose(cam, follow, false, pose)
    expect(cam.position.toArray()).toEqual([7, 8, 9])
    expect(cam.quaternion.x).toBeCloseTo(halfSqrt)
    expect(cam.quaternion.w).toBeCloseTo(halfSqrt)
    expect(cam.up.toArray()).toEqual([0, 1, 0])
    applyInitialSceneCameraPose(cam, follow, true, pose)
    expect(cam.position.toArray()).toEqual([1, 2, 3])
    applyInitialSceneCameraPose(cam, follow, true, null)
    expect(cam.position.toArray()).toEqual([4, 5, 6])
  })

  it('uses the default rotation when no rotation is configured', () => {
    const cam = new PerspectiveCamera()
    applyInitialSceneCameraPose(cam, { mode: 'follow', target: '', defaultPosition: [2, 3, 4] }, false, null)
    expect(cam.position.toArray()).toEqual([2, 3, 4])
    expect(cam.quaternion.toArray()).toEqual([0, 0, 0, 1])
  })

  it('falls back to looking at the origin when no placement is configured', () => {
    const cam = new PerspectiveCamera()
    applyInitialSceneCameraPose(cam, undefined, false, null)
    expect(cam.position.toArray()).toEqual([0, 5, 10])
    const direction = cam.getWorldDirection(new Vector3())
    expect(direction.distanceTo(new Vector3(0, -5, -10).normalize())).toBeLessThan(1e-10)
  })
})
