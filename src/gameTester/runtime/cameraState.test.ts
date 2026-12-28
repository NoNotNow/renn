import { describe, expect, it, vi } from 'vitest'
import { Euler, Group, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import { restoreBrowserCamera } from './browserState'
import { applyGameTesterCamera, captureGameTesterCamera } from './cameraState'

describe('game tester camera', () => {
  it('captures world pose, readable angles, lens and viewport and restores them under a parent', () => {
    const parent = new Group()
    parent.position.set(4, 2, -3)
    parent.rotation.y = .7
    const camera = new PerspectiveCamera(65, 16 / 9, .2, 2000)
    parent.add(camera)
    camera.position.set(1, 2, 3)
    camera.rotation.set(.3, -.5, .2, 'YXZ')
    camera.zoom = 1.4
    const saved = captureGameTesterCamera(camera, null, { width: 1280, height: 720, pixelRatio: 2 })
    expect(saved.angles?.order).toBe('YXZ')
    const reconstructed = new Quaternion().setFromEuler(new Euler(...saved.angles!.degrees.map(v => v * Math.PI / 180) as [number, number, number], saved.angles!.order))
    expect(reconstructed.angleTo(new Quaternion(...saved.quaternion))).toBeLessThan(1e-6)
    camera.position.set(0, 0, 0); camera.rotation.set(0, 0, 0); camera.fov = 40; camera.zoom = 1
    expect(applyGameTesterCamera(camera, saved)).toBe(true)
    expect(camera.getWorldPosition(new Vector3()).distanceTo(new Vector3(...saved.position))).toBeLessThan(1e-6)
    expect(camera.getWorldQuaternion(new Quaternion()).angleTo(new Quaternion(...saved.quaternion))).toBeLessThan(1e-6)
    expect([camera.fov, camera.near, camera.far, camera.zoom, camera.aspect]).toEqual([65, .2, 2000, 1.4, 16 / 9])
    expect(saved.viewport).toEqual({ width: 1280, height: 720, pixelRatio: 2 })
  })

  it('rejects invalid cameras and reapplies world pose after a focus preset', () => {
    const camera = new PerspectiveCamera()
    camera.position.set(2, 3, 4)
    const focus = { control: 'follow' as const, mode: 'thirdPerson' as const, target: 'actor', orbitYaw: 0, orbitPitch: 0, orbitDistance: 4 }
    const saved = captureGameTesterCamera(camera, focus)
    const applyAvatarFocusState = vi.fn(() => camera.position.set(99, 99, 99))
    const handles = { cameraCtrlRef: { current: { applyAvatarFocusState } } } as unknown as SceneRuntimeHandleBag
    expect(restoreBrowserCamera(handles, camera, saved)).toBe(true)
    expect(camera.position.toArray()).toEqual([2, 3, 4])
    expect(applyAvatarFocusState).toHaveBeenCalledWith(focus)
    expect(restoreBrowserCamera(handles, camera, { ...saved, fov: NaN })).toBe(false)
  })
})
