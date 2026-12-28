import { beforeAll, expect, it } from 'vitest'
import { initRapier, createPhysicsWorld } from '@/physics/rapierPhysics'
import { loadWorld } from '@/loader/loadWorld'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { RennWorld } from '@/types/world'
import { captureSnapshotEntities, restoreSnapshotEntities } from './entityState'

beforeAll(async () => { await initRapier() })

it('restores a moving body into a freshly initialized world including rotation and sensor/transition lock', async () => {
  const world: RennWorld = { version: '1.0', world: { gravity: [0, 0, 0] }, entities: [
    { id: 'car', bodyType: 'dynamic', mass: 2, shape: { type: 'box', width: 1, height: 1, depth: 2 }, position: [1, 2, 3] },
    { id: 'static', bodyType: 'static', shape: { type: 'box', width: 1, height: 1, depth: 1 }, position: [0, -2, 0] },
  ] }
  const load = async () => {
    const { entities } = await loadWorld(world)
    const physics = await createPhysicsWorld(world, entities)
    const registry = RenderItemRegistry.create(entities, physics)
    return { physics, registry }
  }
  const original = await load()
  const restored = await load()
  try {
    original.registry.setPosition('car', [5, 6, 7])
    original.registry.setRotation('car', [.2, 1, -.4])
    original.physics.setLinearVelocity('car', 4, 0, -8)
    original.physics.setAngularVelocity('car', 0, 2, .5)
    original.physics.setColliderSensor('car', true)
    original.registry.get('car')!.vehicleTransitionLocked = true
    const snapshot = captureSnapshotEntities(original.registry, original.physics)
    expect(restoreSnapshotEntities(restored.registry, restored.physics, snapshot)).toEqual([])
    const car = captureSnapshotEntities(restored.registry, restored.physics).find(item => item.id === 'car')!
    expect(car.position).toEqual([5, 6, 7])
    expect(car.linearVelocity).toEqual([4, 0, -8])
    expect(car.angularVelocity).toEqual([0, 2, .5])
    expect(car.colliderSensor).toBe(true)
    expect(car.vehicleTransitionLocked).toBe(true)
  } finally {
    for (const runtime of [original, restored]) { runtime.registry.clear(); runtime.physics.dispose() }
  }
})


it('restores Rapier-computed velocity of a position-based kinematic body without stepping', async () => {
  const world: RennWorld = { version: '1.0', world: { gravity: [0, 0, 0] }, entities: [
    { id: 'explorer', bodyType: 'kinematic', shape: { type: 'capsule', radius: .28, height: 1.85 }, position: [0, 1, 0] },
  ] }
  const originalLoaded = await loadWorld(structuredClone(world))
  const restoredLoaded = await loadWorld(structuredClone(world))
  const originalPhysics = await createPhysicsWorld(world, originalLoaded.entities)
  const restoredPhysics = await createPhysicsWorld(world, restoredLoaded.entities)
  const originalRegistry = RenderItemRegistry.create(originalLoaded.entities, originalPhysics)
  const restoredRegistry = RenderItemRegistry.create(restoredLoaded.entities, restoredPhysics)
  try {
    originalPhysics.setNextKinematicPose('explorer', .3, 1, 0, [0, .1, 0])
    originalPhysics.step(1 / 60)
    const [entity] = captureSnapshotEntities(originalRegistry, originalPhysics)
    expect(Math.abs(entity!.linearVelocity![0])).toBeGreaterThan(1)
    const body = restoredPhysics.getBody('explorer')!
    const originalType = body.bodyType()
    expect(restoreSnapshotEntities(restoredRegistry, restoredPhysics, [entity!])).toEqual([])
    expect(body.bodyType()).toBe(originalType)
    expect(body.linvel().x).toBeCloseTo(entity!.linearVelocity![0], 4)
    expect(body.angvel().y).toBeCloseTo(entity!.angularVelocity![1], 4)
  } finally {
    originalRegistry.clear(); restoredRegistry.clear(); originalPhysics.dispose(); restoredPhysics.dispose()
  }
})

it('restores the sleeping state of dynamic bodies', async () => {
  const world: RennWorld = { version: '1.0', world: { gravity: [0, 0, 0] }, entities: [
    { id: 'body', bodyType: 'dynamic', mass: 1, shape: { type: 'box', width: 1, height: 1, depth: 1 }, position: [0, 0, 0] },
  ] }
  const loaded = await loadWorld(world)
  const physics = await createPhysicsWorld(world, loaded.entities)
  const registry = RenderItemRegistry.create(loaded.entities, physics)
  try {
    const body = physics.getBody('body')!
    body.sleep()
    const saved = captureSnapshotEntities(registry, physics)
    expect(saved[0]?.sleeping).toBe(true)
    body.wakeUp()
    expect(restoreSnapshotEntities(registry, physics, saved)).toEqual([])
    expect(body.isSleeping()).toBe(true)
  } finally { registry.clear(); physics.dispose() }
})
