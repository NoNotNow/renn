import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import {
  EXPOSURE_EYE_OFFSET,
  readCameraExposureState,
  stepCameraExposure,
  type ExposureFrameInput,
} from '@/runtime/cameraExposureFrame'
import type { SceneRenderer } from '@/runtime/sceneRenderer'
import type { CameraController } from '@/camera/cameraController'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { SimulationFramePort } from '@/runtime/renderItemRegistryPorts'
import type { WorldSettings } from '@/types/world'

function fakeRenderer(): SceneRenderer {
  return {
    domElement: document.createElement('canvas'),
    info: {
      autoReset: false,
      render: { calls: 0, triangles: 0 },
      memory: { geometries: 0 },
      reset() {},
    },
    shadowMap: { enabled: true, type: 0 },
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    setSize() {},
    setPixelRatio() {},
    getSize: (target) => target,
    setViewport() {},
    setScissor() {},
    setScissorTest() {},
    render() {},
    dispose() {},
  }
}

function fakeRegistry(position: [number, number, number] = [0, 0.95, 4]): SimulationFramePort {
  return {
    getPosition: vi.fn(() => position),
  } as unknown as SimulationFramePort
}

function fakeCameraController(target = 'runner'): CameraController {
  return { getConfig: () => ({ target }) } as unknown as CameraController
}

function fakePhysics(hit: boolean): PhysicsWorld {
  return {
    raycast: vi.fn(() => ({ hit, distance: hit ? 12 : 0, entityId: hit ? 'vault' : '' })),
  } as unknown as PhysicsWorld
}

const CAMERA = new THREE.PerspectiveCamera()

interface Overrides {
  settings?: WorldSettings
  cameraCtrl?: CameraController
}

function frameInput(scene: THREE.Scene, renderer: SceneRenderer, overrides: Overrides = {}) {
  return {
    scene,
    renderer,
    dt: 0.1,
    worldSettings: overrides.settings ?? { gravity: [0, -60, 0] },
    registry: fakeRegistry(),
    physics: fakePhysics(false),
    cameraCtrl: overrides.cameraCtrl ?? fakeCameraController(),
    camera: CAMERA,
  } satisfies ExposureFrameInput
}

function settle(input: ExposureFrameInput, frames = 200): void {
  for (let i = 0; i < frames; i += 1) stepCameraExposure(input)
}

const LIT_ROOM: WorldSettings = {
  gravity: [0, -60, 0],
  ambientLight: [0.13, 0.35, 0.55],
  directionalLight: { direction: [1, 2, 1], color: [1, 0.78, 0.5], intensity: 4.5 },
  exposure: { referenceLuminance: 1.6, adaptSeconds: 0.2, adaptToDarkSeconds: 0.2 },
}

describe('stepCameraExposure', () => {
  it('leaves the renderer untouched when the world has no exposure setting', () => {
    const renderer = fakeRenderer()
    stepCameraExposure(frameInput(new THREE.Scene(), renderer))
    expect(renderer.toneMapping).toBe(THREE.NoToneMapping)
    expect(renderer.toneMappingExposure).toBe(1)
    expect(readCameraExposureState(new THREE.Scene())).toBeNull()
  })

  it('switches the renderer to the linear curve and writes an exposure', () => {
    const renderer = fakeRenderer()
    const scene = new THREE.Scene()
    settle(frameInput(scene, renderer, { settings: LIT_ROOM }))
    expect(renderer.toneMapping).toBe(THREE.LinearToneMapping)
    expect(renderer.toneMappingExposure).toBeGreaterThan(0)
  })

  it('exposes a covered room brighter than open sky at the same light', () => {
    const interior = fakeRenderer()
    const darkScene = new THREE.Scene()
    const covered = frameInput(darkScene, interior, { settings: LIT_ROOM })
    covered.physics = fakePhysics(true)
    settle(covered)

    const exterior = fakeRenderer()
    const brightScene = new THREE.Scene()
    const open = frameInput(brightScene, exterior, { settings: LIT_ROOM })
    open.physics = fakePhysics(false)
    settle(open)

    expect(interior.toneMappingExposure).toBeGreaterThan(exterior.toneMappingExposure)
  })

  it('meters only the base lighting while local lights are disabled', () => {
    const settings: WorldSettings = {
      ...LIT_ROOM,
      exposure: { referenceLuminance: 20, minExposure: 0.01, maxExposure: 10 },
      pointLights: [{ position: [0, 2.45, 4], intensity: 30 }],
      spotLights: [{ position: [0, 3.45, 4], target: [0, 0, 4], intensity: 20 }],
    }
    const limited = { ...frameInput(new THREE.Scene(), fakeRenderer(), { settings }), localLightsEnabled: false }
    const base = frameInput(new THREE.Scene(), fakeRenderer(), { settings: { ...settings, pointLights: [], spotLights: [] } })
    const normal = frameInput(new THREE.Scene(), fakeRenderer(), { settings })
    settle(limited)
    settle(base)
    settle(normal)
    expect(limited.renderer.toneMappingExposure).toBeCloseTo(base.renderer.toneMappingExposure)
    expect(normal.renderer.toneMappingExposure).toBeLessThan(limited.renderer.toneMappingExposure)
  })

  it('probes the sky from the followed body, excluding that body', () => {
    const renderer = fakeRenderer()
    const input = frameInput(new THREE.Scene(), renderer, { settings: LIT_ROOM })
    stepCameraExposure(input)
    const raycast = input.physics!.raycast as unknown as ReturnType<typeof vi.fn>
    expect(raycast).toHaveBeenCalled()
    const [x, y, z, , , , distance, excluded] = raycast.mock.calls[0]!
    expect([x, y, z]).toEqual([0, 0.95 + EXPOSURE_EYE_OFFSET, 4])
    expect(distance).toBeGreaterThan(20)
    expect(excluded).toBe('runner')
  })

  it('reports the exposure and the smoothed sky visibility', () => {
    const renderer = fakeRenderer()
    const input = frameInput(new THREE.Scene(), renderer, { settings: LIT_ROOM })
    input.physics = fakePhysics(true)
    settle(input, 20)
    const state = readCameraExposureState(input.scene)
    expect(state).not.toBeNull()
    expect(state!.skyVisibility).toBeLessThan(0.01)
    expect(state!.exposure).toBeCloseTo(renderer.toneMappingExposure, 6)
  })

  it('keeps the current exposure when the settings object is replaced', () => {
    const renderer = fakeRenderer()
    const scene = new THREE.Scene()
    const waking: WorldSettings = {
      ...LIT_ROOM,
      exposure: { ...LIT_ROOM.exposure, wakeUp: { from: 0.1, seconds: 5 } },
    }
    const input = frameInput(scene, renderer, { settings: waking })
    settle(input, 10)
    const settled = renderer.toneMappingExposure
    expect(settled).toBeGreaterThan(0.1)

    // A live edit (new object identity) must not replay the dark wake-up frame.
    input.worldSettings = { ...LIT_ROOM, exposure: { ...LIT_ROOM.exposure } }
    stepCameraExposure(input)
    expect(renderer.toneMappingExposure).toBeGreaterThanOrEqual(settled * 0.9)
  })

  it('restores the untouched renderer when exposure is switched off', () => {
    const renderer = fakeRenderer()
    const input = frameInput(new THREE.Scene(), renderer, { settings: LIT_ROOM })
    settle(input, 20)
    expect(renderer.toneMapping).toBe(THREE.LinearToneMapping)

    input.worldSettings = { ...LIT_ROOM, exposure: false }
    stepCameraExposure(input)
    expect(renderer.toneMapping).toBe(THREE.NoToneMapping)
    expect(renderer.toneMappingExposure).toBe(1)
  })

  it('uses the camera when no entity is followed', () => {
    const renderer = fakeRenderer()
    CAMERA.position.set(1, 2, 3)
    const input = frameInput(new THREE.Scene(), renderer, {
      settings: LIT_ROOM,
      cameraCtrl: fakeCameraController(''),
    })
    stepCameraExposure(input)
    const raycast = input.physics!.raycast as unknown as ReturnType<typeof vi.fn>
    const [x, y, z] = raycast.mock.calls[0]!
    expect([x, y, z]).toEqual([1, 2, 3])
  })
})
