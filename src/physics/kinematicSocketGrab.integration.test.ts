import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { Entity } from '@/types/world'
import { initRapier, PhysicsWorld } from './rapierPhysics'

beforeAll(async () => { await initRapier() })

describe('socket grabs of kinematic characters', () => {
  it('requires explicit permission and never grabs a static body', () => {
    const world = new PhysicsWorld([0, 0, 0])
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    const shape = { type: 'box' as const, width: 1, height: 1, depth: 1 }
    try {
      world.addEntity({ id: 'owner', bodyType: 'kinematic', position: [0, 0, 0], shape }, mesh.clone())
      world.addEntity({ id: 'character', bodyType: 'kinematic', position: [2, 0, 0], shape }, mesh.clone())
      world.addEntity({ id: 'wall', bodyType: 'static', position: [3, 0, 0], shape }, mesh.clone())
      const request = { targetId: 'character', localPoint: new THREE.Vector3(2, 0, 0), reach: 1 }
      world.updateGrab('owner', request)
      expect(world.getGrabbedEntityId('owner')).toBeUndefined()
      world.updateGrab('owner', { ...request, targetId: 'wall', allowKinematic: true })
      expect(world.getGrabbedEntityId('owner')).toBeUndefined()
      world.updateGrab('owner', { ...request, allowKinematic: true })
      expect(world.getGrabbedEntityId('owner')).toBe('character')
      expect(world.getBody('character')!.isDynamic()).toBe(true)
    } finally { world.dispose(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose() }
  })

  it('moves a grabbed character and restores its controller with release momentum', () => {
    const world = new PhysicsWorld([0, 0, 0])
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    const shape = { type: 'box' as const, width: 1, height: 1, depth: 1 }
    const character: Entity = {
      id: 'character', bodyType: 'kinematic', position: [2, 0, 0], shape,
      characterController: { verticalMotion: { jumpSpeed: 5 } },
    }
    try {
      world.addEntity({ id: 'owner', bodyType: 'kinematic', position: [0, 0, 0], shape }, mesh.clone())
      world.addEntity(character, mesh.clone())
      world.configureCharacter(character.id, character)
      const request = {
        targetId: character.id, localPoint: new THREE.Vector3(2, 0, 0),
        reach: 1, preserveContact: true, allowKinematic: true,
      }
      world.updateGrab('owner', request)
      expect(world.getGrabbedEntityId('owner')).toBe(character.id)
      for (let frame = 0; frame < 60; frame++) {
        request.localPoint.y = (frame + 1) / 30
        world.updateGrab('owner', request)
        world.step(1 / 60)
      }
      expect(world.getBody(character.id)!.translation().y).toBeGreaterThan(1.7)
      const releaseY = world.getBody(character.id)!.translation().y
      world.updateGrab('owner')
      expect(world.getBody(character.id)!.isKinematic()).toBe(true)
      expect(world.getGrabbedEntityId('owner')).toBeUndefined()
      const motion = world.captureCharacterControllerMotion(character.id)!
      expect(motion.grounded).toBe(false)
      expect(motion.velocity[1]).toBeGreaterThan(0.5)
      world.step(1 / 60)
      expect(world.getBody(character.id)!.translation().y).toBeGreaterThan(releaseY)
    } finally { world.dispose(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose() }
  })

  it('restores a character on an explicit throw and when the owner is removed', () => {
    const world = new PhysicsWorld([0, 0, 0])
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    const shape = { type: 'box' as const, width: 1, height: 1, depth: 1 }
    const character: Entity = {
      id: 'character', bodyType: 'kinematic', position: [2, 0, 0], shape,
      characterController: { verticalMotion: { jumpSpeed: 5 } },
    }
    try {
      world.addEntity({ id: 'owner', bodyType: 'kinematic', position: [0, 0, 0], shape }, mesh.clone())
      world.addEntity(character, mesh.clone())
      const request = { targetId: character.id, localPoint: new THREE.Vector3(2, 0, 0), reach: 1, allowKinematic: true }
      world.updateGrab('owner', request)
      world.throwGrab('owner', character.id, [4, 3, 0])
      expect(world.getBody(character.id)!.isKinematic()).toBe(true)
      expect(world.captureCharacterControllerMotion(character.id)!.velocity).toEqual([4, 3, 0])
      world.step(1 / 60)
      world.updateGrab('owner', request)
      expect(world.getGrabbedEntityId('owner')).toBe(character.id)
      world.removeEntity('owner')
      expect(world.getBody(character.id)!.isKinematic()).toBe(true)
      expect(world.getGrabbedEntityId('owner')).toBeUndefined()
    } finally { world.dispose(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose() }
  })
})
