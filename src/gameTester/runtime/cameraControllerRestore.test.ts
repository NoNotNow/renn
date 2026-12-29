import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, Quaternion, Scene, Vector3 } from 'three'
import { CameraController } from '@/camera/cameraController'
import { AvatarSession } from '@/runtime/avatarSession'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import type { CameraConfig } from '@/types/world'
import { DEFAULT_FREE_FLY_KEYS } from '@/types/camera'
import { captureBrowserSnapshot, restoreBrowserCamera, restoreBrowserSnapshot } from './browserState'
import { captureGameTesterCamera } from './cameraState'

const dt = 1 / 60

function setup(config: CameraConfig, target = new Vector3()) {
  const camera = new PerspectiveCamera(60, 1.5, .1, 1000)
  camera.position.set(1, 2, 3)
  camera.lookAt(0, 0, 0)
  const positions: Record<string, Vector3> = { first: target, second: new Vector3(20, 0, 0) }
  const controller = new CameraController({
    camera, scene: new Scene(), cameraConfig: config,
    getEntityPosition: id => positions[id] ?? null,
    getEntityQuaternion: () => new Quaternion(),
  })
  const handles = {
    cameraCtrlRef: { current: controller },
    registryRef: { current: { getAllPoses: () => new Map(), get: () => undefined } },
    physicsRef: { current: null }, worldRef: { current: { version: '1.0', world: {}, entities: [] } },
    rawKeyboardRef: { current: null }, rawWheelRef: { current: null }, avatarSessionRef: { current: null },
    scriptRunnerRef: { current: null }, timeRef: { current: 0 }, activeDebugForcesRef: { current: [] },
  } as unknown as SceneRuntimeHandleBag
  const capture = () => captureGameTesterCamera(camera, controller.captureAvatarFocusState())
  return { camera, controller, handles, capture, positions }
}

describe('Game Tester camera controller restore', () => {
  it('clears free-fly movement and look inertia before the next update', () => {
    const { camera, controller, handles, capture } = setup({ control: 'free', mode: 'follow', target: '' })
    const saved = capture()
    controller.setFreeFlyInput({ w: true, arrowRight: true, arrowUp: true })
    for (let frame = 0; frame < 60; frame++) controller.update(dt)
    handles.freeFlyKeysRef = { current: { ...DEFAULT_FREE_FLY_KEYS, w: true, arrowRight: true, arrowUp: true } }
    expect(restoreBrowserCamera(handles, camera, saved)).toBe(true)
    expect(handles.freeFlyKeysRef.current).toEqual(DEFAULT_FREE_FLY_KEYS)
    for (let frame = 0; frame < 5; frame++) controller.update(dt)
    expect(camera.position.distanceTo(new Vector3(...saved.position))).toBeLessThan(1e-8)
    expect(camera.quaternion.angleTo(new Quaternion(...saved.quaternion))).toBeLessThan(1e-6)
  })

  it('clears queued edit navigation even for a legacy camera without focus', () => {
    const { camera, controller, handles } = setup({ control: 'free', mode: 'follow', target: '' })
    const saved = captureGameTesterCamera(camera, null)
    controller.setForceFreeFlyNavigation(true)
    controller.setOrbitDelta(100, 30)
    controller.zoomByLog(.5)
    expect(restoreBrowserCamera(handles, camera, saved)).toBe(true)
    controller.update(dt)
    expect(camera.position.distanceTo(new Vector3(...saved.position))).toBeLessThan(1e-8)
    expect(camera.quaternion.angleTo(new Quaternion(...saved.quaternion))).toBeLessThan(1e-6)
  })

  it.each(['active shot', 'blend', 'recent shot'] as const)('discards a stale %s on restore', (state) => {
    const { camera, controller, handles, capture } = setup({ control: 'follow', mode: 'thirdPerson', target: 'first', distance: 5, height: 2 })
    controller.update(dt)
    const saved = capture()
    controller.setVehicleShot(new Vector3(100, 30, 40), new Vector3(100, 0, 0), 1)
    controller.update(dt)
    if (state !== 'active shot') controller.setVehicleShot(new Vector3(), new Vector3(), 0)
    if (state === 'blend') {
      controller.applyAvatarFocusState(controller.captureAvatarFocusState())
      controller.update(dt)
    }
    expect(restoreBrowserCamera(handles, camera, saved)).toBe(true)
    controller.update(dt)
    expect(camera.position.distanceTo(new Vector3(...saved.position))).toBeLessThan(1e-8)
    expect(camera.quaternion.angleTo(new Quaternion(...saved.quaternion))).toBeLessThan(1e-6)

    // A later ordinary focus change must not inherit the previous vehicle shot.
    controller.applyAvatarFocusState({ ...saved.focus!, target: 'second' })
    controller.update(dt)
    expect(camera.position.x).toBeCloseTo(20, 8)
  })

  it('seeds follow lag from the restored target instead of the previous scene target', () => {
    const config: CameraConfig = {
      control: 'follow', mode: 'thirdPerson', target: 'first', distance: 5, height: 2,
      cameraTargetLag: 800, cameraPositionLag: 0,
    }
    const source = setup(config, new Vector3(100, 0, 0))
    for (let frame = 0; frame < 4000; frame++) source.controller.update(dt)
    const saved = source.capture()
    const dest = setup(config)
    dest.controller.update(dt)
    dest.positions.first!.set(100, 0, 0)
    expect(restoreBrowserCamera(dest.handles, dest.camera, saved)).toBe(true)
    dest.controller.update(dt)
    expect(dest.camera.position.distanceTo(new Vector3(...saved.position))).toBeLessThan(1e-6)
    expect(dest.camera.quaternion.angleTo(new Quaternion(...saved.quaternion))).toBeLessThan(1e-6)
  })

  it('continues a moving target with both target and position lag after a full snapshot restore', () => {
    const config: CameraConfig = {
      control: 'follow', mode: 'thirdPerson', target: 'first', distance: 5, height: 2,
      cameraTargetLag: 1400, cameraPositionLag: 900,
    }
    const source = setup(config)
    const dest = setup(config, new Vector3(-100, 0, 0))
    for (let frame = 0; frame < 60; frame++) dest.controller.update(dt)
    const move = (target: Vector3, frame: number) => target.set(frame * .75, Math.sin(frame / 10), frame * .2)
    for (let frame = 0; frame < 80; frame++) {
      move(source.positions.first!, frame)
      source.controller.update(dt)
    }
    const snapshot = structuredClone(captureBrowserSnapshot(source.handles, source.camera)!)
    expect(snapshot.camera?.smoothedFollowTarget).toBeDefined()
    dest.positions.first!.copy(source.positions.first!)
    expect(restoreBrowserSnapshot(dest.handles, dest.camera, snapshot).ok).toBe(true)
    for (let frame = 80; frame < 100; frame++) {
      move(source.positions.first!, frame)
      move(dest.positions.first!, frame)
      source.controller.update(dt)
      dest.controller.update(dt)
      expect(dest.camera.position.distanceTo(source.camera.position)).toBeLessThan(1e-8)
      expect(dest.camera.quaternion.angleTo(source.camera.quaternion)).toBeLessThan(1e-6)
    }
  })

  it('preserves the vehicle transition blend during ordinary avatar switching', () => {
    const config: CameraConfig = { control: 'follow', mode: 'thirdPerson', target: 'first', distance: 5, height: 2 }
    const { camera, controller } = setup(config)
    const session = new AvatarSession({
      entities: [{ id: 'first', avatar: {} }, { id: 'second', avatar: {} }],
      worldCamera: config, getCameraController: () => controller, controlledEntityIdRef: { current: null },
    })
    controller.update(dt)
    const shot = new Vector3(100, 30, 40)
    controller.setVehicleShot(shot, new Vector3(100, 0, 0), 1)
    controller.update(dt)
    controller.setVehicleShot(new Vector3(), new Vector3(), 0)
    expect(session.setCurrentAvatar('second')).toBe(true)
    controller.update(dt)
    expect(camera.position.distanceTo(shot)).toBeLessThan(2)
    for (let frame = 0; frame < 45; frame++) controller.update(dt)
    expect(camera.position.x).toBeCloseTo(20, 8)
  })
})
