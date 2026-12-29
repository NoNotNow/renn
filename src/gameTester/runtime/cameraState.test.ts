import { describe, expect, it, vi } from 'vitest'
import { Euler, Group, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import { restoreBrowserCamera } from './browserState'
import { applyGameTesterCamera, captureGameTesterCamera } from './cameraState'
import type { GameTesterCameraSnapshot } from '../snapshot'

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

  it('rejects invalid cameras and restores focus through the tester-specific path', () => {
    const camera = new PerspectiveCamera()
    camera.position.set(2, 3, 4)
    const focus = { control: 'follow' as const, mode: 'thirdPerson' as const, target: 'actor', orbitYaw: 0, orbitPitch: 0, orbitDistance: 4 }
    const saved = captureGameTesterCamera(camera, focus)
    const restoreGameTesterCameraFocus = vi.fn()
    const handles = { cameraCtrlRef: { current: { restoreGameTesterCameraFocus } } } as unknown as SceneRuntimeHandleBag
    expect(restoreBrowserCamera(handles, camera, saved)).toBe(true)
    expect(camera.position.toArray()).toEqual([2, 3, 4])
    expect(restoreGameTesterCameraFocus).toHaveBeenCalledWith(focus, undefined)
    expect(restoreBrowserCamera(handles, camera, { ...saved, fov: NaN })).toBe(false)
  })
})

describe('camera snapshot validation', () => {
  const valid: GameTesterCameraSnapshot = {
    position: [1, 2, 3], quaternion: [0, 0, 0, 1], up: [0, 1, 0], fov: 60, aspect: 1.5, focus: null,
    projection: { type: 'perspective', near: .2, far: 1000, zoom: 2 },
  }

  it.each([
    ['short position', { position: [1, 2] }],
    ['long quaternion', { quaternion: [0, 0, 0, 1, 2] }],
    ['short up', { up: [0, 1] }],
    ['zero quaternion', { quaternion: [0, 0, 0, 0] }],
    ['zero up', { up: [0, 0, 0] }],
    ['non-finite position', { position: [0, Infinity, 0] }],
    ['invalid fov', { fov: 180 }],
    ['invalid aspect', { aspect: 0 }],
    ['invalid projection type', { projection: { type: 'orthographic', near: .2, far: 1000, zoom: 1 } }],
    ['null projection', { projection: null }],
    ['invalid near', { projection: { type: 'perspective', near: 0, far: 1000, zoom: 1 } }],
    ['reversed planes', { projection: { type: 'perspective', near: 5, far: 4, zoom: 1 } }],
    ['invalid zoom', { projection: { type: 'perspective', near: .2, far: 1000, zoom: NaN } }],
    ['overflowing quaternion', { quaternion: [1e300, 0, 0, 1] }],
    ['invalid focus', { focus: { control: 'follow', mode: 'thirdPerson', target: 'actor', orbitYaw: 0, orbitPitch: 0 } }],
    ['invalid angles', { angles: { degrees: [0, 0], order: 'YXZ', space: 'world' } }],
    ['invalid viewport', { viewport: { width: 1280, height: 720, pixelRatio: 0 } }],
    ['malformed follow smoothing', { smoothedFollowTarget: [0, 1] }],
    ['non-finite follow smoothing', { smoothedFollowTarget: [0, NaN, 0] }],
  ])('rejects %s without changing the camera or focus', (_label, patch) => {
    const camera = new PerspectiveCamera(45, 2, .5, 500)
    camera.position.set(7, 8, 9)
    const focus = { control: 'follow' as const, mode: 'thirdPerson' as const, target: 'actor', orbitYaw: 0, orbitPitch: 0, orbitDistance: 4 }
    const applyAvatarFocusState = vi.fn()
    const handles = { cameraCtrlRef: { current: { restoreGameTesterCameraFocus: applyAvatarFocusState } } } as unknown as SceneRuntimeHandleBag
    const saved = { ...valid, focus, ...patch } as unknown as GameTesterCameraSnapshot
    const before = captureGameTesterCamera(camera, null)
    expect(restoreBrowserCamera(handles, camera, saved)).toBe(false)
    expect(captureGameTesterCamera(camera, null)).toEqual(before)
    expect(applyAvatarFocusState).not.toHaveBeenCalled()
  })

  it('restores a projected view and accepts an older snapshot without projection', () => {
    const camera = new PerspectiveCamera(45, 2, .5, 500)
    expect(applyGameTesterCamera(camera, valid)).toBe(true)
    expect([camera.near, camera.far, camera.zoom]).toEqual([.2, 1000, 2])
    const { projection: _projection, ...legacy } = valid
    expect(applyGameTesterCamera(camera, legacy)).toBe(true)
    expect([camera.near, camera.far, camera.zoom]).toEqual([.2, 1000, 2])
  })
})
