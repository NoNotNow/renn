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

  it('maintains the contact offset through pickup and socket movement', () => {
    const world = new PhysicsWorld([0, 0, 0])
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    try {
      world.addEntity({ id: 'owner', bodyType: 'kinematic', position: [0, 0, 0], shape: { type: 'box', width: 1, height: 1, depth: 1 } }, mesh.clone())
      world.addEntity({ id: 'target', bodyType: 'dynamic', position: [3, 0, 0], rotation: [0, Math.PI / 2, 0], shape: { type: 'box', width: 1, height: 1, depth: 2 } }, mesh.clone())
      const request = { targetId: 'target', localPoint: new THREE.Vector3(2.5, 0, 0), reach: 0.6, preserveContact: true }
      world.updateGrab('owner', { ...request, localPoint: new THREE.Vector3(1, 0, 0) })
      expect(world.getGrabbedEntityId('owner')).toBeUndefined()
      world.updateGrab('owner', request)
      expect(world.getGrabbedEntityId('owner')).toBe('target')
      for (let i = 0; i < 10; i++) world.step(1 / 60)
      expect(world.getBody('target')!.translation().x).toBeCloseTo(3, 2)

      request.localPoint.y = 2
      world.updateGrab('owner', request)
      for (let i = 0; i < 30; i++) world.step(1 / 60)
      const position = world.getBody('target')!.translation()
      expect(position.x).toBeCloseTo(3, 1)
      expect(position.y).toBeCloseTo(2, 1)
    } finally { world.dispose() }
  })
})
