import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import type { Entity } from '@/types/world'
import {
  createRocketLaunchRuntime,
  discoverRocketLaunchSites,
  type RocketLaunchPhysicsPort,
  type RocketLaunchRegistryPort,
} from '@/runtime/rocketLaunchRuntime'

const VEHICLE_HEIGHT_M = 65

function vehicle(id: string, x: number, z: number): Entity {
  return {
    id,
    name: id,
    bodyType: 'static',
    colliderEnabled: false,
    shape: { type: 'box', width: 0.01, height: 0.01, depth: 0.01 },
    position: [x, VEHICLE_HEIGHT_M / 2, z],
    model: 'aurora-vehicle',
    modelScale: [VEHICLE_HEIGHT_M, VEHICLE_HEIGHT_M, VEHICLE_HEIGHT_M],
  }
}

function support(id: string, x: number, z: number): Entity {
  return {
    id,
    name: 'Rocket support',
    bodyType: 'static',
    shape: { type: 'box', width: 4.8, height: 0.8, depth: 4.8 },
    position: [x, 1.2, z],
  }
}

function makeRegistry(entities: readonly Entity[]) {
  const positions = new Map<string, [number, number, number]>()
  for (const entity of entities) {
    if (entity.position) positions.set(entity.id, [entity.position[0], entity.position[1], entity.position[2]])
  }
  const registry: RocketLaunchRegistryPort & { positions: typeof positions } = {
    positions,
    getPosition: (id) => positions.get(id) ?? null,
    setPositionXYZ: (id, x, y, z) => {
      positions.set(id, [x, y, z])
    },
    getWorldSize: (id) => (id.includes('vehicle') ? VEHICLE_HEIGHT_M : 5),
  }
  return registry
}

function makePhysics(touching: Record<string, string[]>) {
  const calls: string[] = []
  const physics: RocketLaunchPhysicsPort = {
    getTouchingEntityIds: (id) => {
      calls.push(id)
      return touching[id] ?? []
    },
  }
  return { physics, calls }
}

function makePlumes() {
  const created: { vehicleId: string; updates: number; resets: number; disposed: boolean }[] = []
  return {
    created,
    createPlume: ({ vehicleId }: { vehicleId: string }) => {
      const record = { vehicleId, updates: 0, resets: 0, disposed: false }
      created.push(record)
      return {
        update: () => {
          record.updates += 1
        },
        reset: () => {
          record.resets += 1
        },
        dispose: () => {
          record.disposed = true
        },
      }
    },
  }
}

const entities: Entity[] = [
  vehicle('aurora-vehicle-west', 20, 411),
  support('support-west', 20, 411),
  vehicle('aurora-vehicle-east', 70, 411),
  support('support-east', 70, 411),
  vehicle('aurora-vehicle-orphan', 300, 411),
]

describe('discoverRocketLaunchSites', () => {
  it('pairs each vehicle with the support collider it stands on', () => {
    const sites = discoverRocketLaunchSites(entities)
    expect(sites).toEqual([
      { vehicleId: 'aurora-vehicle-west', supportId: 'support-west' },
      { vehicleId: 'aurora-vehicle-east', supportId: 'support-east' },
    ])
  })

  it('ignores vehicles without a model and supports out of pairing range', () => {
    const orphan = discoverRocketLaunchSites([
      { ...vehicle('aurora-vehicle-a', 0, 0), model: undefined },
    ])
    expect(orphan).toEqual([])
    const far = discoverRocketLaunchSites([vehicle('aurora-vehicle-b', 500, 500), support('s', 0, 0)])
    expect(far).toEqual([])
  })

  it('never binds one support to two vehicles', () => {
    const sites = discoverRocketLaunchSites([
      vehicle('aurora-vehicle-one', 0, 0),
      vehicle('aurora-vehicle-two', 1, 0),
      support('support', 0, 0),
    ])
    expect(sites).toHaveLength(1)
    expect(new Set(sites.map((site) => site.supportId)).size).toBe(1)
  })
})

describe('rocket launch runtime', () => {
  it('does nothing before the player touches a support', () => {
    const registry = makeRegistry(entities)
    const { physics, calls } = makePhysics({})
    const plumes = makePlumes()
    const runtime = createRocketLaunchRuntime({
      scene: new THREE.Scene(),
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'car',
      getEntities: () => entities,
      createPlume: plumes.createPlume,
    })

    runtime.update(1 / 60)
    expect(calls).toContain('support-west')
    expect(registry.positions.get('aurora-vehicle-west')).toEqual([20, VEHICLE_HEIGHT_M / 2, 411])
    expect(plumes.created).toHaveLength(0)
    runtime.dispose()
  })

  it('lifts the touched vehicle and only the touched vehicle', () => {
    const registry = makeRegistry(entities)
    const { physics } = makePhysics({ 'support-west': ['car'] })
    const plumes = makePlumes()
    const runtime = createRocketLaunchRuntime({
      scene: new THREE.Scene(),
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'car',
      getEntities: () => entities,
      createPlume: plumes.createPlume,
    })

    for (let i = 0; i < 60; i++) runtime.update(1 / 60)
    const west = registry.positions.get('aurora-vehicle-west')!
    expect(west[1]).toBe(VEHICLE_HEIGHT_M / 2)
    expect(west[0]).toBe(20)

    // Ignition + spool-up takes 1.5 s; by 3 s the vehicle has cleared the pad.
    for (let i = 0; i < 120; i++) runtime.update(1 / 60)
    const lifted = registry.positions.get('aurora-vehicle-west')!
    expect(lifted[1]).toBeGreaterThan(VEHICLE_HEIGHT_M / 2 + 0.5)
    expect(registry.positions.get('aurora-vehicle-east')).toEqual([70, VEHICLE_HEIGHT_M / 2, 411])
    expect(plumes.created.map((plume) => plume.vehicleId)).toEqual(['aurora-vehicle-west'])
    expect(runtime.getSiteStates().map((site) => site.phase)).toEqual(['liftoff', 'idle'])
  })

  it('ignores a non-player body touching the support', () => {
    const registry = makeRegistry(entities)
    const { physics } = makePhysics({ 'support-west': ['guard'] })
    const runtime = createRocketLaunchRuntime({
      scene: new THREE.Scene(),
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'car',
      getEntities: () => entities,
    })
    for (let i = 0; i < 200; i++) runtime.update(1 / 60)
    expect(runtime.getSiteStates()[0].phase).toBe('idle')
    runtime.dispose()
  })

  it('launches once even while the car keeps touching the support', () => {
    const registry = makeRegistry(entities)
    const { physics } = makePhysics({ 'support-west': ['car'] })
    const runtime = createRocketLaunchRuntime({
      scene: new THREE.Scene(),
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'car',
      getEntities: () => entities,
      createPlume: makePlumes().createPlume,
    })
    const heights: number[] = []
    for (let i = 0; i < 240; i++) {
      runtime.update(1 / 60)
      heights.push(registry.positions.get('aurora-vehicle-west')![1])
    }
    for (let i = 1; i < heights.length; i++) {
      expect(heights[i]).toBeGreaterThanOrEqual(heights[i - 1])
    }
    expect(runtime.getSiteStates()[0].phase).toBe('ascent')
  })

  it('restores the resting pose and recycled particles on reset', () => {
    const registry = makeRegistry(entities)
    const { physics } = makePhysics({ 'support-west': ['car'] })
    const plumes = makePlumes()
    const runtime = createRocketLaunchRuntime({
      scene: new THREE.Scene(),
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'car',
      getEntities: () => entities,
      createPlume: plumes.createPlume,
    })
    for (let i = 0; i < 400; i++) runtime.update(1 / 60)
    runtime.reset()
    expect(registry.positions.get('aurora-vehicle-west')).toEqual([20, VEHICLE_HEIGHT_M / 2, 411])
    expect(runtime.getSiteStates()[0].phase).toBe('idle')
    expect(plumes.created[0].resets).toBe(1)
    runtime.dispose()
  })

  it('shakes the camera during the launch and restores it exactly', () => {
    const registry = makeRegistry(entities)
    const { physics } = makePhysics({ 'support-west': ['car'] })
    const runtime = createRocketLaunchRuntime({
      scene: new THREE.Scene(),
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'car',
      getEntities: () => entities,
      createPlume: makePlumes().createPlume,
    })
    for (let i = 0; i < 30; i++) runtime.update(1 / 60)

    const camera = new THREE.PerspectiveCamera()
    camera.position.set(20, 6, 400)
    const before = camera.position.clone()

    runtime.beginRender(camera)
    expect(camera.position.distanceTo(before)).toBeGreaterThan(0)
    runtime.endRender(camera)
    expect(camera.position.equals(before)).toBe(true)
    runtime.dispose()
  })

  it('does not shake a camera that is nowhere near the launch', () => {
    const registry = makeRegistry(entities)
    const { physics } = makePhysics({ 'support-west': ['car'] })
    const runtime = createRocketLaunchRuntime({
      scene: new THREE.Scene(),
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'car',
      getEntities: () => entities,
      createPlume: makePlumes().createPlume,
    })
    for (let i = 0; i < 30; i++) runtime.update(1 / 60)

    const camera = new THREE.PerspectiveCamera()
    camera.position.set(-2000, 500, -2000)
    const before = camera.position.clone()
    runtime.beginRender(camera)
    runtime.endRender(camera)
    expect(camera.position.equals(before)).toBe(true)
    runtime.dispose()
  })

  it('disposes plumes and becomes inert', () => {
    const registry = makeRegistry(entities)
    const { physics } = makePhysics({ 'support-west': ['car'] })
    const plumes = makePlumes()
    const runtime = createRocketLaunchRuntime({
      scene: new THREE.Scene(),
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'car',
      getEntities: () => entities,
      createPlume: plumes.createPlume,
    })
    for (let i = 0; i < 120; i++) runtime.update(1 / 60)
    runtime.dispose()
    expect(plumes.created[0].disposed).toBe(true)
    expect(() => runtime.update(1 / 60)).not.toThrow()
    expect(() => runtime.beginRender(new THREE.PerspectiveCamera())).not.toThrow()
  })
})

describe('rocket launch cinematic camera', () => {
  function makeRuntime(overrides: Partial<Parameters<typeof createRocketLaunchRuntime>[0]> = {}) {
    const registry = makeRegistry(entities)
    const { physics } = makePhysics({ 'support-west': ['car'] })
    const plumes = makePlumes()
    const runtime = createRocketLaunchRuntime({
      scene: new THREE.Scene(),
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'car',
      getEntities: () => entities,
      createPlume: plumes.createPlume,
      ...overrides,
    })
    return { runtime, registry, plumes }
  }

  function gameCamera() {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 4000)
    camera.position.set(24, 3, 402)
    camera.lookAt(20, 6, 411)
    camera.updateMatrixWorld(true)
    return camera
  }

  function forward(camera: THREE.PerspectiveCamera) {
    const direction = new THREE.Vector3()
    camera.getWorldDirection(direction)
    return direction
  }

  it('takes the camera and points it at the climbing vehicle', () => {
    const { runtime } = makeRuntime()
    const camera = gameCamera()
    const before = camera.position.clone()

    for (let i = 0; i < 30; i++) runtime.update(1 / 60)
    runtime.applyCamera(camera, { cancelPressed: false })
    const state = runtime.getCinematicState()
    expect(state?.vehicleId).toBe('aurora-vehicle-west')
    expect(state!.weight).toBeGreaterThan(0)

    // The shot is taken from further out than the parked game camera.
    expect(camera.position.distanceTo(before)).toBeGreaterThan(10)
    // And it looks up at the rocket, which is still standing on the pad.
    const uprightAtIgnition = forward(camera).y
    expect(uprightAtIgnition).toBeGreaterThan(0.2)

    for (let i = 0; i < 180; i++) runtime.update(1 / 60)
    runtime.applyCamera(camera, { cancelPressed: false })
    const climbed = camera.position.clone()
    // The higher the vehicle goes, the more the shot tilts up to keep it framed.
    expect(forward(camera).y).toBeGreaterThan(uprightAtIgnition)
    // The camera rises with the vehicle instead of staying on the deck.
    expect(climbed.y).toBeGreaterThan(before.y)
    runtime.dispose()
  })

  it('gives the controller its exact pose back after every frame', () => {
    const { runtime } = makeRuntime()
    const camera = gameCamera()
    const originalPosition = camera.position.clone()
    const originalQuaternion = camera.quaternion.clone()

    // Past the entry ramp, the takeover is at full strength rather than blending in.
    for (let i = 0; i < 60; i++) runtime.update(1 / 60)
    for (let i = 0; i < 60; i++) {
      runtime.update(1 / 60)
      camera.position.copy(originalPosition)
      camera.quaternion.copy(originalQuaternion)
      runtime.applyCamera(camera, { cancelPressed: false })
      expect(camera.position.equals(originalPosition)).toBe(false)
      runtime.beginRender(camera)
      runtime.endRender(camera)
      expect(camera.position.equals(originalPosition)).toBe(true)
      expect(camera.quaternion.equals(originalQuaternion)).toBe(true)
    }
    runtime.dispose()
  })

  it('hands the camera back when the player asks to drive', () => {
    const { runtime } = makeRuntime()
    const camera = gameCamera()
    for (let i = 0; i < 120; i++) runtime.update(1 / 60)

    runtime.applyCamera(camera, { cancelPressed: true })
    expect(camera.position.equals(gameCamera().position)).toBe(false)

    // Ease out over the exit window, then the game camera owns the view again.
    for (let i = 0; i < 120; i++) runtime.update(1 / 60)
    const pose = camera.position.clone()
    runtime.applyCamera(camera, { cancelPressed: false })
    expect(camera.position.equals(pose)).toBe(true)
    expect(runtime.getCinematicState()).toBeNull()
    runtime.dispose()
  })

  it('never takes the camera when the launch happens far away', () => {
    const { runtime } = makeRuntime()
    const camera = gameCamera()
    camera.position.set(4000, 300, -4000)
    for (let i = 0; i < 30; i++) runtime.update(1 / 60)

    const pose = camera.position.clone()
    runtime.applyCamera(camera, { cancelPressed: false })
    runtime.applyCamera(camera, { cancelPressed: false })
    expect(camera.position.equals(pose)).toBe(true)
    expect(runtime.getCinematicState()).toBeNull()
    runtime.dispose()
  })

  it('releases the camera at the end of the shot and resets with the world', () => {
    const { runtime } = makeRuntime()
    const camera = gameCamera()
    for (let i = 0; i < 60 * 13; i++) runtime.update(1 / 60)
    runtime.applyCamera(camera, { cancelPressed: false })
    expect(runtime.getCinematicState()).toBeNull()

    runtime.reset()
    expect(runtime.getSiteStates()[0].phase).toBe('idle')
    expect(runtime.getCinematicState()).toBeNull()
    runtime.dispose()
  })
})

describe('launch camera independence from the car', () => {
  function makeRuntime() {
    const registry = makeRegistry(entities)
    const { physics } = makePhysics({ 'support-west': ['car'] })
    return createRocketLaunchRuntime({
      scene: new THREE.Scene(),
      getRegistry: () => registry,
      getPhysics: () => physics,
      getPlayerId: () => 'car',
      getEntities: () => entities,
      createPlume: makePlumes().createPlume,
    })
  }

  function cameraAt(x: number, z: number) {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 4000)
    camera.position.set(x, 3, z)
    camera.lookAt(20, 6, 411)
    return camera
  }

  it('does not inherit car movement while easing into the shot', () => {
    const runtime = makeRuntime()
    for (let i = 0; i < 10; i++) runtime.update(1 / 60)

    const parked = cameraAt(24, 402)
    runtime.applyCamera(parked, { cancelPressed: false })
    const first = parked.position.clone()
    const firstQuaternion = parked.quaternion.clone()

    // Same instant, same weight, but the car has moved 25 m: the pose must not budge.
    const moving = cameraAt(49, 380)
    runtime.applyCamera(moving, { cancelPressed: false })
    expect(moving.position.distanceTo(first)).toBeLessThan(1e-6)
    expect(moving.quaternion.angleTo(firstQuaternion)).toBeLessThan(1e-6)
    runtime.dispose()
  })

  it('ignores a drive key that was already held when the rocket was hit', () => {
    const runtime = makeRuntime()
    const camera = cameraAt(24, 402)
    for (let i = 0; i < 60 * 4; i++) {
      runtime.update(1 / 60)
      runtime.applyCamera(camera, { cancelPressed: true })
      runtime.beginRender(camera)
      runtime.endRender(camera)
    }
    const state = runtime.getCinematicState()
    expect(state).not.toBeNull()
    expect(state!.released).toBe(false)
    expect(state!.time).toBeGreaterThan(3)
    runtime.dispose()
  })

  it('hands the camera back on a fresh press after the grace period', () => {
    const runtime = makeRuntime()
    const camera = cameraAt(24, 402)
    for (let i = 0; i < 60 * 2; i++) {
      runtime.update(1 / 60)
      runtime.applyCamera(camera, { cancelPressed: true })
    }
    expect(runtime.getCinematicState()).not.toBeNull()

    // Release and press again: that is a request, not the launch itself.
    runtime.update(1 / 60)
    runtime.applyCamera(camera, { cancelPressed: false })
    runtime.update(1 / 60)
    runtime.applyCamera(camera, { cancelPressed: true })
    for (let i = 0; i < 120; i++) runtime.update(1 / 60)
    expect(runtime.getCinematicState()).toBeNull()
    runtime.dispose()
  })
})
