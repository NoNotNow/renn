import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { createPhysicsWorld, initRapier, type PhysicsWorld } from '@/physics/rapierPhysics'
import type { SimulationFramePort } from '@/runtime/renderItemRegistryPorts'
import { readCameraExposureState, stepCameraExposure } from '@/runtime/cameraExposureFrame'
import type { SceneRenderer } from '@/runtime/sceneRenderer'
import type { CameraController } from '@/camera/cameraController'
import type { Entity, RennWorld, Vec3 } from '@/types/world'

// Exposure against the shipped `sky_steps` world: the real colliders decide whether the sky is
// open above the player, and the real light list decides what the meter reads. These are the two
// places the eye-adaptation numbers can silently rot (generator lighting block / church geometry),
// so they are asserted on the document poses a player actually stands on.
//
// Datums: nave floor 0 (vault soffit 25.2) · west close plaza -0.01 (open sky) · nave spawn
// `[0, 0.95, 4]` (body centre, i.e. the eye sits at 2.45).
const WORLD = 'public/exampleWorlds/sky_steps/world.json'
const NAVE_SPAWN: Vec3 = [0, 0.95, 4]
/** Open sky just outside the west portal, away from the portal lamp pool. */
const WEST_PORCH: Vec3 = [0, 0.95, 26]

function loadWorld(): RennWorld {
  return JSON.parse(readFileSync(WORLD, 'utf8')) as RennWorld
}

function fakeRenderer(): SceneRenderer {
  return {
    domElement: document.createElement('canvas'),
    info: { autoReset: false, render: { calls: 0, triangles: 0 }, memory: { geometries: 0 }, reset() {} },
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

let world: RennWorld
let physics: PhysicsWorld

beforeAll(async () => {
  await initRapier()
  world = loadWorld()
  const loaded = world.entities.map((entity: Entity) => ({
    entity,
    mesh: new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()),
  }))
  physics = await createPhysicsWorld(world, loaded)
  // Rapier only answers scene queries for bodies the broad phase has seen: the runtime steps
  // physics before every `beforeWebGlRender`, so the test does the same once before probing.
  physics.step(1 / 60)
})

interface Player {
  position: Vec3
  scene: THREE.Scene
  renderer: SceneRenderer
}

function player(position: Vec3): Player {
  return { position: [...position] as Vec3, scene: new THREE.Scene(), renderer: fakeRenderer() }
}

function pump(target: Player, seconds: number, dt = 0.1): void {
  const registry = {
    getPosition: () => target.position,
  } as unknown as SimulationFramePort
  const cameraCtrl = { getConfig: () => ({ target: 'runner' }) } as unknown as CameraController
  const frames = Math.round(seconds / dt)
  for (let i = 0; i < frames; i += 1) {
    stepCameraExposure({
      scene: target.scene,
      renderer: target.renderer,
      dt,
      worldSettings: world.world,
      registry,
      physics,
      cameraCtrl,
      camera: null,
    })
  }
}

describe('sky_steps camera exposure', () => {
  it('uses warm neutral fill in the nave while retaining warm sunlight', () => {
    const ambient = world.world.ambientLight!
    const sun = world.world.directionalLight!.color!
    // The shaded nave should retain the warm limestone palette of the sunlit close.
    expect(ambient[0]).toBeGreaterThan(ambient[2] * 1.15)
    expect(ambient[1]).toBeGreaterThan(ambient[2])
    expect(sun[0]).toBeGreaterThan(sun[2])
  })

  it('ships an exposure block with a wake-up', () => {
    expect(world.world.exposure).toMatchObject({
      referenceLuminance: 4.2,
      minExposure: 0.62,
      maxExposure: 2.6,
      toneMapping: 'aces',
    })
    const exposure = world.world.exposure as { wakeUp?: { seconds: number } }
    expect(exposure.wakeUp?.seconds).toBeGreaterThan(1)
  })

  it('opens the exposure from the wake-up frame instead of cutting to the room', () => {
    const inside = player(NAVE_SPAWN)
    pump(inside, 0.2)
    const early = inside.renderer.toneMappingExposure
    pump(inside, 6)
    const settled = inside.renderer.toneMappingExposure
    expect(settled).toBeGreaterThan(2)
    expect(early).toBeLessThan(settled * 0.25)
  })

  // Measured on this document (dt 0.1, settled): nave 2.600 (max clamp), west porch 1.000,
  // west close 0.620 (the four close lamps read 40-51 luminance), flank deck 0.814.
  it('lifts the nave to the top of the range and sits lower outside', () => {
    const inside = player(NAVE_SPAWN)
    pump(inside, 8)
    const outside = player(WEST_PORCH)
    pump(outside, 8)
    expect(inside.renderer.toneMappingExposure).toBeCloseTo(2.6, 2)
    expect(readCameraExposureState(inside.scene)!.skyVisibility).toBeCloseTo(0, 2)
    expect(readCameraExposureState(outside.scene)!.skyVisibility).toBeCloseTo(1, 2)
    expect(outside.renderer.toneMappingExposure).toBeLessThan(inside.renderer.toneMappingExposure * 0.85)
    expect(outside.renderer.toneMappingExposure).toBeGreaterThan(0.62)
  })

  it('re-exposes when the player steps out of the nave and back in', () => {
    const walker = player(NAVE_SPAWN)
    pump(walker, 8)
    const indoors = walker.renderer.toneMappingExposure

    // Out through the west portal: no vault above, so the sun reaches the meter. The sky probe is
    // low-passed (tau 0.25 s) before the meter sees it, so a step out reads as ~2-3 s of easing
    // rather than a cut - hence the 4 s window before the settled value is asserted.
    walker.position = [...WEST_PORCH] as Vec3
    pump(walker, 4)
    const outdoors = walker.renderer.toneMappingExposure
    expect(outdoors).toBeLessThan(indoors * 0.8)

    // And back inside: darker room, so the exposure has to climb again.
    walker.position = [...NAVE_SPAWN] as Vec3
    pump(walker, 4)
    expect(walker.renderer.toneMappingExposure).toBeGreaterThan(outdoors * 1.2)
  })
})
