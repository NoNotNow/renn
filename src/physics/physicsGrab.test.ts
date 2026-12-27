import { describe, expect, it, beforeAll } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity } from '@/types/world'

beforeAll(async () => { await initRapier() })

describe('physical socket grabs', () => {
  it('only grabs a nearby dynamic body, follows the socket, and releases', () => {
    const world = new PhysicsWorld([0, 0, 0])
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    const owner: Entity = { id: 'owner', bodyType: 'kinematic', position: [0, 0, 0], shape: { type: 'box', width: 1, height: 1, depth: 1 } }
    const target: Entity = { id: 'target', bodyType: 'dynamic', position: [2.5, 0, 0], shape: { type: 'box', width: 1, height: 1, depth: 1 } }
    try {
      world.addEntity(owner, mesh.clone())
      world.addEntity(target, mesh.clone())
      world.updateGrab('owner', { targetId: 'target', localPoint: new THREE.Vector3(10, 0, 0), reach: 1 })
      expect(world.getGrabbedEntityId('owner')).toBeUndefined()
      world.updateGrab('owner', { targetId: 'target', localPoint: new THREE.Vector3(2, 0, 0), reach: 1 })
      expect(world.getGrabbedEntityId('owner')).toBe('target')
      for (let i = 0; i < 60; i++) {
        world.setNextKinematicPose('owner', i / 60, 0, 0, [0, 0, 0])
        world.step(1 / 60)
      }
      expect(world.getBody('target')!.translation().x).toBeCloseTo(2 + 59 / 60, 1)
      world.updateGrab('owner')
      expect(world.getGrabbedEntityId('owner')).toBeUndefined()
    } finally { world.dispose() }
  })

  it('releases the joint when either body is removed', () => {
    const world = new PhysicsWorld([0, 0, 0])
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    try {
      world.addEntity({ id: 'a', bodyType: 'kinematic', position: [0, 0, 0], shape: { type: 'box', width: 1, height: 1, depth: 1 } }, mesh.clone())
      world.addEntity({ id: 'b', bodyType: 'dynamic', position: [2, 0, 0], shape: { type: 'box', width: 1, height: 1, depth: 1 } }, mesh.clone())
      world.updateGrab('a', { targetId: 'b', localPoint: new THREE.Vector3(2, 0, 0), reach: 1 })
      world.removeEntity('b')
      expect(world.getGrabbedEntityId('a')).toBeUndefined()
      world.step(1 / 60)
    } finally { world.dispose() }
  })
})
