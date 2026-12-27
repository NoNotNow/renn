import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import { createRocketLaunchRuntime } from '@/runtime/rocketLaunchRuntime'
import type { Entity, RennWorld, Vec3 } from '@/types/world'

/**
 * Drives a real launch through the real pipeline: the shipped split Aurora vehicle, its support
 * collider, Rapier contacts and `RenderItemRegistry` posing, with the actual `RocketPlume`
 * effect attached. This is the closest thing to the game that runs without a GPU.
 */

const FOLDER = 'public/exampleWorlds/self_hunt_rebuild'
const VEHICLE_ID = 'aurora-vehicle-west'
const SUPPORT_ID = 'nocturne_district_00400'
const FIXED_DT = 1 / 60

const modelResolver: DisposableAssetResolver = {
  resolve: () => null,
  loadTexture: async () => null,
  loadVideoTexture: async () => null,
  isVideoAsset: () => false,
  loadModel: async (_id, loader) =>
    loader.parseAsync(new Uint8Array(readFileSync(`${FOLDER}/assets/aurora-vehicle.glb`)).buffer, ''),
  cacheTexture: () => {},
  dispose: () => {},
}

function readWorldEntity(id: string): Entity {
  const world = JSON.parse(readFileSync(`${FOLDER}/world.json`, 'utf8')) as RennWorld
  const entity = world.entities.find((candidate) => candidate.id === id)
  if (!entity) throw new Error(`Missing ${id} in the shipped world`)
  return structuredClone(entity)
}

async function buildLaunchScene() {
  const vehicle = readWorldEntity(VEHICLE_ID)
  const support = readWorldEntity(SUPPORT_ID)
  const supportPosition = support.position ?? [0, 0, 0]
  // The car starts parked on the support so the very first physics step reports contact.
  const car: Entity = {
    id: 'test-car',
    name: 'Test car',
    bodyType: 'dynamic',
    shape: { type: 'box', width: 2, height: 1, depth: 3 },
    position: [supportPosition[0], 2.1, supportPosition[2]],
    mass: 1200,
  }
  const floor: Entity = {
    id: 'floor',
    bodyType: 'static',
    shape: { type: 'box', width: 200, height: 1, depth: 200 },
    position: [supportPosition[0], -0.5, supportPosition[2]],
  }
  const entities = [vehicle, support, car, floor]
  const world: RennWorld = {
    version: '1.0',
    world: { gravity: [0, -9.81, 0] },
    entities,
  }
  const loaded = await Promise.all(
    entities.map(async (entity) => ({
      entity,
      mesh: await buildEntityMesh(
        entity.shape,
        undefined,
        entity.position ?? [0, 0, 0],
        entity.rotation ?? [0, 0, 0],
        entity.scale ?? [1, 1, 1],
        modelResolver,
        entity.model,
        entity.modelPosition,
        entity.modelRotation,
        entity.modelScale,
      ),
    })),
  )
  const physics = await createPhysicsWorld(world, loaded)
  const registry = RenderItemRegistry.create(loaded, physics)
  return { entities, physics, registry, vehicle }
}

describe('rocket launch through the real pipeline', () => {
  it('ignites on contact with the support and lifts the vehicle', async () => {
    await initRapier()
    const { entities, physics, registry, vehicle } = await buildLaunchScene()
    const scene = new THREE.Scene()
    const runtime = createRocketLaunchRuntime({
      scene,
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'test-car',
      getEntities: () => entities,
    })

    try {
      const authored = vehicle.position ?? [0, 0, 0]
      const rest: Vec3 = [authored[0], authored[1], authored[2]]
      const touching = new Set<string>()
      let peakLight = 0

      for (let i = 0; i < 4 * 60; i++) {
        physics.step(FIXED_DT)
        registry.syncFromPhysics(FIXED_DT)
        runtime.update(FIXED_DT)
        for (const id of physics.getTouchingEntityIds(SUPPORT_ID)) touching.add(id)
        for (const child of scene.children) {
          if (child instanceof THREE.PointLight) peakLight = Math.max(peakLight, child.intensity)
        }
      }

      // The car really did touch the support through Rapier, not through a stub.
      expect(touching.has('test-car')).toBe(true)
      expect(runtime.getSiteStates()).toHaveLength(1)
      expect(runtime.getSiteStates()[0].phase).not.toBe('idle')

      const lifted = registry.getPosition(VEHICLE_ID)!
      expect(lifted[1]).toBeGreaterThan(rest[1] + 2)
      expect(lifted[0]).toBeCloseTo(rest[0], 6)
      expect(lifted[2]).toBeCloseTo(rest[2], 6)

      // The plume brought its light and its particle meshes into the scene and lit up.
      expect(peakLight).toBeGreaterThan(0)
      const instanced = scene.children.filter(
        (child) => child instanceof THREE.Mesh && (child.geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry,
      )
      expect(instanced.length).toBeGreaterThanOrEqual(2)
    } finally {
      runtime.dispose()
      registry.clear()
      physics.dispose()
    }
  })

  it('puts the vehicle back on the pad on reset', async () => {
    await initRapier()
    const { entities, physics, registry, vehicle } = await buildLaunchScene()
    const runtime = createRocketLaunchRuntime({
      scene: new THREE.Scene(),
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'test-car',
      getEntities: () => entities,
    })
    const authored = vehicle.position ?? [0, 0, 0]
    const rest: Vec3 = [authored[0], authored[1], authored[2]]
    try {
      for (let i = 0; i < 6 * 60; i++) {
        physics.step(FIXED_DT)
        registry.syncFromPhysics(FIXED_DT)
        runtime.update(FIXED_DT)
      }
      expect(registry.getPosition(VEHICLE_ID)![1]).toBeGreaterThan(rest[1] + 20)

      runtime.reset()
      expect(registry.getPosition(VEHICLE_ID)).toEqual([rest[0], rest[1], rest[2]])
      expect(runtime.getSiteStates()[0].phase).toBe('idle')
    } finally {
      runtime.dispose()
      registry.clear()
      physics.dispose()
    }
  })
})

describe('launch camera through the real pipeline', () => {
  it('cuts to the launch camera, follows the vehicle and hands the view back', async () => {
    await initRapier()
    const { entities, physics, registry, vehicle } = await buildLaunchScene()
    const runtime = createRocketLaunchRuntime({
      scene: new THREE.Scene(),
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'test-car',
      getEntities: () => entities,
    })
    const authored = vehicle.position ?? [0, 0, 0]
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 6000)
    // The player's view, parked where the car starts.
    const playerEye = new THREE.Vector3(authored[0] + 6, 4, authored[2] - 8)
    const direction = new THREE.Vector3()

    try {
      let peakDistanceFromPad = 0
      let uprightAtPeak = 0
      for (let i = 0; i < 5 * 60; i++) {
        physics.step(FIXED_DT)
        registry.syncFromPhysics(FIXED_DT)
        runtime.update(FIXED_DT)
        camera.position.copy(playerEye)
        camera.lookAt(authored[0], 6, authored[2])
        runtime.applyCamera(camera, { cancelPressed: false })
        camera.getWorldDirection(direction)
        const horizontal = Math.hypot(camera.position.x - authored[0], camera.position.z - authored[2])
        if (horizontal > peakDistanceFromPad) {
          peakDistanceFromPad = horizontal
          uprightAtPeak = direction.y
        }
        runtime.beginRender(camera)
        runtime.endRender(camera)
      }

      // The shot sits well outside the parked car and looks up the ascent.
      expect(peakDistanceFromPad).toBeGreaterThan(40)
      expect(uprightAtPeak).toBeGreaterThan(0.2)

      // Once the shot is over the controller owns the camera again, untouched.
      for (let i = 0; i < 12 * 60; i++) {
        physics.step(FIXED_DT)
        registry.syncFromPhysics(FIXED_DT)
        runtime.update(FIXED_DT)
      }
      camera.position.copy(playerEye)
      runtime.applyCamera(camera, { cancelPressed: false })
      expect(camera.position.equals(playerEye)).toBe(true)
      expect(runtime.getCinematicState()).toBeNull()
    } finally {
      runtime.dispose()
      registry.clear()
      physics.dispose()
    }
  })
})
