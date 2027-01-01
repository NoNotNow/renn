import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { CameraController } from './cameraController'
import { FollowObstacles } from './safeFollow'

function wallScene(): THREE.Scene {
  const scene = new THREE.Scene()
  const wall = new THREE.Mesh(new THREE.BoxGeometry(2, 5, 0.3), new THREE.MeshBasicMaterial())
  wall.position.set(0, 1, 2)
  wall.userData.entityId = 'wall'
  scene.add(wall)
  return scene
}

describe('safe follow camera', () => {
  it('bounds collision queries per frame when an obstacle suddenly blocks the view', () => {
    const scene = new THREE.Scene()
    const wall = new THREE.Mesh(new THREE.BoxGeometry(2, 5, 0.3), new THREE.MeshBasicMaterial())
    wall.userData.entityId = 'wall'
    wall.userData.bodyType = 'dynamic'
    wall.position.set(20, 1, 2)
    scene.add(wall)
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1)
    const controller = new CameraController({
      camera, scene, getEntityPosition: () => new THREE.Vector3(),
      cameraConfig: { control: 'follow', mode: 'thirdPerson', target: 'runner', distance: 4, height: 1, safeFollow: true },
    })
    controller.update(1 / 60)
    wall.position.x = 0
    const sweep = vi.spyOn(FollowObstacles.prototype, 'sweep')
    let maxSweeps = 0
    try {
      for (let i = 0; i < 12; i++) {
        sweep.mockClear()
        controller.update(1 / 60)
        maxSweeps = Math.max(maxSweeps, sweep.mock.calls.length)
      }
      expect(maxSweeps).toBeLessThanOrEqual(100)
    } finally {
      sweep.mockRestore()
    }
  })
  it('locks to the current player position and rotation in an open scene', () => {
    const target = new THREE.Vector3()
    const rotation = new THREE.Quaternion()
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1)
    const controller = new CameraController({
      camera, scene: new THREE.Scene(), getEntityPosition: () => target, getEntityQuaternion: () => rotation,
      cameraConfig: { control: 'follow', mode: 'thirdPerson', target: 'runner', distance: 4, height: 1,
        safeFollow: true, adaptiveFollow: { lookAhead: 0 } },
    })
    controller.update(1 / 60)
    target.set(3, 2, -1)
    rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
    controller.update(1 / 60)
    expect(camera.position.distanceTo(new THREE.Vector3(7, 3, -1))).toBeLessThan(0.001)
    const look = camera.getWorldDirection(new THREE.Vector3())
    const expected = new THREE.Vector3(3, 2.25, -1).sub(camera.position).normalize()
    expect(look.distanceTo(expected)).toBeLessThan(0.001)
  })

  it('sweeps the camera volume past a grazing edge', () => {
    const sweep = new FollowObstacles(wallScene())
    const from = new THREE.Vector3(1.1, 1, 0)
    const to = new THREE.Vector3(1.1, 1, 4)
    expect(sweep.sweep(from, to, 0.15, 'runner')).toBeLessThan(2)
    expect(sweep.sweep(from, to, 0.05, 'runner')).toBeCloseTo(4)
  })

  it('only tests nearby triangles in a detailed obstacle mesh', () => {
    const scene = new THREE.Scene()
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(100, 100, 100, 100), new THREE.MeshBasicMaterial())
    wall.userData.entityId = 'wall'
    scene.add(wall)
    const obstacles = new FollowObstacles(scene)
    const closest = vi.spyOn(THREE.Triangle.prototype, 'closestPointToPoint')
    try {
      expect(obstacles.sweep(new THREE.Vector3(0, 0, -2), new THREE.Vector3(0, 0, 2), 0.15, 'runner')).toBeLessThan(2)
      expect(closest.mock.calls.length).toBeLessThan(1000)
    } finally {
      closest.mockRestore()
    }
  })

  it('keeps a stable view when player rotation presses the camera against a wall', () => {
    const scene = new THREE.Scene()
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 8, 20), new THREE.MeshBasicMaterial())
    wall.position.set(1.5, 1, 2)
    wall.userData.entityId = 'wall'
    scene.add(wall)
    const rotation = new THREE.Quaternion()
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1)
    const controller = new CameraController({
      camera, scene, getEntityPosition: () => new THREE.Vector3(), getEntityQuaternion: () => rotation,
      cameraConfig: { control: 'follow', mode: 'thirdPerson', target: 'runner', distance: 4, height: 1, safeFollow: true },
    })
    controller.update(1 / 60)
    const up = new THREE.Vector3(0, 1, 0)
    for (let i = 0; i < 30; i++) {
      rotation.setFromAxisAngle(up, 0.35 + Math.sin(i * 1.7) * 0.025)
      controller.update(1 / 60)
    }
    const contact = camera.position.clone()
    for (let i = 30; i < 150; i++) {
      rotation.setFromAxisAngle(up, 0.35 + Math.sin(i * 1.7) * 0.025)
      controller.update(1 / 60)
      expect(camera.position.x).toBeLessThan(1.2)
      expect(camera.position.distanceTo(contact)).toBeLessThan(0.03)
      expect(controller.getSafeFollowDiagnostics().visibility).toBe(true)
    }
    rotation.identity()
    for (let i = 0; i < 180; i++) controller.update(1 / 60)
    expect(camera.position.distanceTo(new THREE.Vector3(0, 1, 4))).toBeLessThan(0.05)
  })

  it('jumps to a clear aligned destination when a wall blocks camera travel', () => {
    const scene = new THREE.Scene()
    const wall = new THREE.Mesh(new THREE.BoxGeometry(2, 5, 0.3), new THREE.MeshBasicMaterial())
    wall.userData.entityId = 'wall'
    wall.userData.bodyType = 'dynamic'
    wall.position.set(0, 1, 2)
    scene.add(wall)
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1)
    const controller = new CameraController({
      camera, scene, getEntityPosition: () => new THREE.Vector3(),
      cameraConfig: { control: 'follow', mode: 'thirdPerson', target: 'runner', distance: 4, height: 1, safeFollow: true },
    })
    controller.update(1 / 60)
    const held = camera.position.clone()
    wall.position.set(1.4, 1, 3.4)
    wall.scale.x = 0.25
    for (let i = 0; i < 20; i++) controller.update(1 / 60)
    expect(camera.position.distanceTo(held)).toBeLessThan(0.05)
    wall.position.set(0, 1, 2)
    wall.scale.x = 1
    for (let i = 0; i < 50; i++) controller.update(1 / 60)
    expect(camera.position.distanceTo(new THREE.Vector3(0, 1, 4))).toBeGreaterThan(1)
    wall.position.set(1.4, 1, 3.4)
    wall.scale.x = 0.25
    for (let i = 0; i < 45; i++) controller.update(1 / 60)
    expect(camera.position.distanceTo(new THREE.Vector3(0, 1, 4))).toBeLessThan(0.05)
    expect(controller.getSafeFollowDiagnostics().visibility).toBe(true)
  })

  it('holds through brief clearance changes and aligns after the path stays clear', () => {
    const target = new THREE.Vector3()
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1)
    const scene = wallScene()
    const controller = new CameraController({
      camera, scene, getEntityPosition: () => target,
      cameraConfig: { control: 'follow', mode: 'thirdPerson', target: 'runner', distance: 4, height: 1, safeFollow: true },
    })
    controller.update(1 / 60)
    const pivot = new THREE.Vector3(0, 0.35, 0)
    const sight = pivot.distanceTo(camera.position)
    expect(new FollowObstacles(scene).sweep(pivot, camera.position, 0.15, 'runner')).toBeGreaterThanOrEqual(sight - 0.001)
    expect(controller.getSafeFollowDiagnostics()).toMatchObject({ obstruction: true, visibility: true })
    const offset = camera.position.clone().sub(target)
    target.x = 3
    controller.update(1 / 60)
    expect(camera.position.z).toBeLessThan(3)
    for (let i = 0; i < 15; i++) {
      target.x = i % 2 ? 3.02 : 2.98
      controller.update(1 / 60)
      expect(camera.position.clone().sub(target).distanceTo(offset)).toBeLessThan(0.001)
    }
    target.x = 3
    for (let i = 0; i < 180; i++) controller.update(1 / 60)
    expect(camera.position.distanceTo(new THREE.Vector3(3, 1, 4))).toBeLessThan(0.05)
    expect(controller.getSafeFollowDiagnostics()).toMatchObject({ obstruction: false, visibility: true })
  })

  it('allows explicit orbit and zoom input to change a held view', () => {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1)
    const controller = new CameraController({
      camera, scene: new THREE.Scene(), getEntityPosition: () => new THREE.Vector3(),
      cameraConfig: { control: 'follow', mode: 'thirdPerson', target: 'runner', distance: 4, height: 1, safeFollow: true },
    })
    controller.update(1 / 60)
    controller.setOrbitDelta(300, 0)
    for (let i = 0; i < 180; i++) controller.update(1 / 60)
    expect(camera.position.x).toBeLessThan(-2)
    const distance = camera.position.length()
    controller.zoomByLog(0.4)
    for (let i = 0; i < 180; i++) controller.update(1 / 60)
    expect(camera.position.length()).toBeGreaterThan(distance + 1)
  })

  it('toggles a stable elevated overview only for opted-in cameras', () => {
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1)
    const config = { control: 'follow' as const, mode: 'thirdPerson' as const, target: 'runner', distance: 4, height: 1 }
    const controller = new CameraController({ camera, scene: new THREE.Scene(), cameraConfig: config,
      getEntityPosition: () => new THREE.Vector3() })
    controller.update(1 / 60)
    expect(camera.position.toArray()).toEqual([0, 1, 4])
    expect(controller.toggleSafeFollowOverview()).toBe(false)
    controller.setConfig({ ...config, safeFollow: true })
    controller.update(1 / 60)
    expect(controller.toggleSafeFollowOverview()).toBe(true)
    for (let i = 0; i < 240; i++) controller.update(1 / 60)
    expect(camera.position.y).toBeCloseTo(16, 1)
    expect(controller.getSafeFollowDiagnostics().overview).toBe(true)
    expect(controller.toggleSafeFollowOverview()).toBe(true)
  })

  it('follows around a corner and only jumps across blocked travel paths', () => {
    const target = new THREE.Vector3(-3, 0, 0)
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1)
    const scene = wallScene()
    const obstacles = new FollowObstacles(scene)
    const controller = new CameraController({
      camera, scene, getEntityPosition: () => target,
      cameraConfig: { control: 'follow', mode: 'thirdPerson', target: 'runner', distance: 4, height: 1, safeFollow: true },
    })
    controller.update(1 / 60)
    const previous = camera.position.clone()
    let visible = 0
    for (let i = 0; i < 180; i++) {
      target.x = -3 + i / 30
      controller.update(1 / 60)
      const travel = camera.position.distanceTo(previous)
      if (travel >= 0.35) {
        expect(camera.position.distanceTo(target.clone().add(new THREE.Vector3(0, 1, 4)))).toBeLessThan(0.001)
        expect(obstacles.sweep(previous, camera.position, 0.2, 'runner')).toBeLessThan(travel - 0.001)
        expect(controller.getSafeFollowDiagnostics().visibility).toBe(true)
      }
      if (controller.getSafeFollowDiagnostics().visibility) visible++
      previous.copy(camera.position)
    }
    expect(visible).toBeGreaterThan(165)
  })

  it('holds the overview in world space until the player leaves its range', () => {
    const target = new THREE.Vector3()
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1)
    const controller = new CameraController({
      camera, scene: new THREE.Scene(), getEntityPosition: () => target,
      cameraConfig: { control: 'follow', mode: 'thirdPerson', target: 'runner', distance: 4, height: 1, safeFollow: true },
    })
    controller.update(1 / 60)
    controller.toggleSafeFollowOverview()
    for (let i = 0; i < 180; i++) controller.update(1 / 60)
    const anchor = camera.position.clone()
    target.x = 2
    for (let i = 0; i < 180; i++) controller.update(1 / 60)
    expect(camera.position.distanceTo(anchor)).toBeLessThan(0.01)
    target.x = 40
    for (let i = 0; i < 180; i++) controller.update(1 / 60)
    expect(camera.position.x).toBeGreaterThan(45)
  })

  it('ignores the followed entity’s child meshes and unowned helpers', () => {
    const scene = new THREE.Scene()
    const runner = new THREE.Group()
    runner.userData.entityId = 'runner'
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial())
    mesh.position.z = 2
    runner.add(mesh)
    scene.add(runner)
    const helper = mesh.clone()
    scene.add(helper)
    const sweep = new FollowObstacles(scene)
    expect(sweep.sweep(new THREE.Vector3(), new THREE.Vector3(0, 0, 4), 0.15, 'runner')).toBeCloseTo(4)
  })
})

describe('adaptive camera settings', () => {
  it('detects an authored wall whose source mesh was hidden by instancing before enabling', () => {
    const scene = wallScene()
    const wall = scene.children[0]
    wall.userData.entity = { id: 'wall', visible: true, bodyType: 'static' }
    wall.visible = false
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1)
    const config = { control: 'follow' as const, mode: 'thirdPerson' as const, target: 'runner', distance: 4, height: 1 }
    const controller = new CameraController({ camera, scene, cameraConfig: config, getEntityPosition: () => new THREE.Vector3() })
    controller.update(1 / 60)
    controller.setConfig({ ...config, safeFollow: true })
    controller.update(1 / 60)
    expect(controller.getSafeFollowDiagnostics()).toMatchObject({ obstruction: true, visibility: true })
    controller.toggleSafeFollowOverview()
    controller.setConfig({ ...config, safeFollow: false })
    expect(controller.getSafeFollowDiagnostics().overview).toBe(false)
    controller.setConfig({ ...config, safeFollow: true })
    controller.update(1 / 60)
    expect(controller.getSafeFollowDiagnostics().overview).toBe(false)
  })

  it('uses the configured overview height and clamps unsafe values', () => {
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1)
    const controller = new CameraController({
      camera, scene: new THREE.Scene(), getEntityPosition: () => new THREE.Vector3(),
      cameraConfig: { control: 'follow', mode: 'thirdPerson', target: 'runner', safeFollow: true,
        distance: 4, height: 1, adaptiveFollow: { overviewHeight: 100 } },
    })
    controller.update(1 / 60)
    controller.toggleSafeFollowOverview()
    for (let i = 0; i < 300; i++) controller.update(1 / 60)
    expect(camera.position.y).toBeCloseTo(40, 1)
  })
})
