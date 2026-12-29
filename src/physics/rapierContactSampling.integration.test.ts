import { beforeAll, describe, expect, it } from 'vitest'
import { BoxGeometry, Mesh, MeshBasicMaterial } from 'three'
import type { Entity } from '@/types/world'
import { initRapier, PhysicsWorld } from './rapierPhysics'

const DT = 1 / 60
const shape = { type: 'box' as const, width: 1, height: 1, depth: 1 }
beforeAll(initRapier)

function fixture(gravity: [number, number, number] = [0, -9.81, 0]) {
  const world = new PhysicsWorld(gravity)
  const geometry = new BoxGeometry()
  const material = new MeshBasicMaterial()
  return {
    world,
    add(entity: Entity) { world.addEntity(entity, new Mesh(geometry, material)) },
    dispose() { world.dispose(); geometry.dispose(); material.dispose() },
  }
}

function expectSameVelocity(world: PhysicsWorld, id: string) {
  const cached = world.getCachedTouching(id)?.supportVelocity
  const direct = world.getAverageSupportVelocity(id)
  expect(cached).toBeDefined()
  expect(direct).toBeDefined()
  cached!.forEach((value, i) => expect(value).toBeCloseTo(direct![i]!, 5))
}

describe('Rapier contact sampling', () => {
  it('samples translation and rotation at the contact points of a moving platform', () => {
    const f = fixture()
    try {
      f.add({ id: 'platform', bodyType: 'kinematic',
        shape: { type: 'box', width: 20, height: 1, depth: 20 }, position: [0, -0.5, 0] })
      f.add({ id: 'actor', bodyType: 'dynamic', shape, position: [2, 0.51, 0] })
      f.world.setTouchingCacheEntityIds(['actor'])
      for (let i = 1; i <= 12; i++) {
        f.world.setNextKinematicPose('platform', 3 * i * DT, -0.5, i * DT, [0, 2 * i * DT, 0])
        f.world.step(DT)
      }
      const contact = f.world.getCachedTouching('actor')!
      expect(contact).toMatchObject({ touching: true, supported: true, touchingSide: false })
      expectSameVelocity(f.world, 'actor')
      const p = f.world.getBody('actor')!.translation()
      const platform = f.world.getBody('platform')!.translation()
      const velocity = contact.groundVelocity!
      // v at a point is the platform's translation plus angular velocity cross its offset.
      expect(velocity[0]).toBeCloseTo(3 + 2 * (p.z - platform.z), 0)
      expect(velocity[1]).toBeCloseTo(0, 4)
      expect(velocity[2]).toBeCloseTo(1 - 2 * (p.x - platform.x), 0)
    } finally { f.dispose() }
  })

  it.each([false, true])('separates wall and sloped floor support with reversed insertion %s', (reversed) => {
    const f = fixture([-1, -9.81, 0])
    try {
      const entities: Entity[] = [
        { id: 'floor', bodyType: 'kinematic',
          shape: { type: 'box', width: 20, height: 1, depth: 20 }, position: [0, -0.5, 0], rotation: [0, 0, 0.2] },
        { id: 'wall', bodyType: 'kinematic',
          shape: { type: 'box', width: 1, height: 10, depth: 20 }, position: [-0.99, 0, 0] },
        { id: 'actor', bodyType: 'dynamic', shape, position: [0, 0.52, 0] },
      ]
      for (const entity of reversed ? entities.reverse() : entities) f.add(entity)
      f.world.setTouchingCacheEntityIds(['actor'])
      for (let i = 1; i <= 15; i++) {
        f.world.setNextKinematicPose('floor', 0, -0.5, i * DT * 2, [0, 0, 0.2])
        f.world.setNextKinematicPose('wall', -0.99, 0, i * DT * -3, [0, 0, 0])
        f.world.step(DT)
      }
      const contact = f.world.getCachedTouching('actor')!
      expect(contact).toMatchObject({ touching: true, touchingSide: true, supported: true })
      expectSameVelocity(f.world, 'actor')
      expect(contact.groundVelocity?.[2]).toBeCloseTo(2, 2)
      // The all-contact average includes the wall, while ground velocity excludes it.
      expect(contact.supportVelocity![2]).toBeGreaterThan(-3)
      expect(contact.supportVelocity![2]).toBeLessThan(2)
    } finally { f.dispose() }
  })

  it('returns no direct samples for missing colliders or separated bodies', () => {
    const f = fixture()
    try {
      f.add({ id: 'actor', bodyType: 'dynamic', shape, position: [0, 10, 0] })
      f.world.setTouchingCacheEntityIds(['actor', 'missing'])
      f.world.step(DT)
      expect(f.world.getCachedTouching('actor')).toMatchObject({
        touching: false, touchingSide: false, supported: false,
        supportVelocity: undefined, groundVelocity: undefined,
      })
      expect(f.world.getAverageSupportVelocity('actor')).toBeUndefined()
      expect(f.world.getAverageSupportVelocity('missing')).toBeUndefined()
      f.world.removeEntity('actor')
      f.world.step(DT)
      expect(f.world.getCachedTouching('actor')).toBeUndefined()
      expect(f.world.getAverageSupportVelocity('actor')).toBeUndefined()
    } finally { f.dispose() }
  })
})
