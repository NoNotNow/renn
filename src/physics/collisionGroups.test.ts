import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { Entity } from '@/types/world'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import { ALL_COLLISION_GROUPS, COLLISION_GROUPS, resolveCollisionGroups } from './collisionGroups'

beforeAll(async () => { await initRapier() })

describe('collision groups', () => {
  it('assigns categories and packs explicit masks', () => {
    expect(resolveCollisionGroups({ id: 'a', bodyType: 'kinematic', characterController: {} }) >>> 16)
      .toBe(COLLISION_GROUPS.character)
    expect(resolveCollisionGroups({ id: 'b', colliderSensor: true }) >>> 16).toBe(COLLISION_GROUPS.trigger)
    expect(resolveCollisionGroups({ id: 'c', collisionGroups: { membership: 6, filter: 9 } }))
      .toBe((6 << 16) | 9)
    expect(resolveCollisionGroups({ id: 'd' }) & 0xffff).toBe(ALL_COLLISION_GROUPS)
  })

  it('respects character filters and passes through trigger sensors', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    const add = (entity: Entity) => world.addEntity(entity, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
    const shape = { type: 'box', width: 1, height: 2, depth: 1 } as const
    const floor: Entity = {
      id: 'floor', bodyType: 'static', position: [0, -0.5, 0],
      shape: { type: 'box', width: 30, height: 1, depth: 30 },
      // Keep support available when the character filters out environment walls.
      collisionGroups: { membership: COLLISION_GROUPS.kinematic },
    }
    try {
      add(floor)
      add({ id: 'trigger', position: [1, 1, 0], shape, colliderSensor: true })
      add({ id: 'wall', position: [3, 1, 0], shape })
      add({ id: 'character', bodyType: 'kinematic', position: [0, 1, 0], shape, characterController: {} })
      for (let i = 0; i < 10; i++) world.step(1 / 60)
      expect(world.isCharacterGrounded('character')).toBe(true)
      world.setNextKinematicPose('character', 5, 1, 0, [0, 0, 0])
      world.step(1 / 60)
      expect(world.getBody('character')!.translation().x).toBeLessThan(2.01)
      expect(world.getBody('character')!.translation().x).toBeGreaterThan(1.9)
    } finally { world.dispose() }

    const filtered = new PhysicsWorld([0, -9.81, 0])
    try {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
      filtered.addEntity(floor, mesh)
      filtered.addEntity({ id: 'wall', position: [3, 1, 0], shape }, mesh)
      filtered.addEntity({
        id: 'character', bodyType: 'kinematic', position: [0, 1, 0], shape,
        characterController: {}, collisionGroups: { filter: ALL_COLLISION_GROUPS ^ COLLISION_GROUPS.environment },
      }, mesh)
      for (let i = 0; i < 10; i++) filtered.step(1 / 60)
      expect(filtered.isCharacterGrounded('character')).toBe(true)
      filtered.setNextKinematicPose('character', 5, 1, 0, [0, 0, 0])
      filtered.step(1 / 60)
      expect(filtered.getBody('character')!.translation().x).toBeCloseTo(5)
    } finally { filtered.dispose() }
  })
})
