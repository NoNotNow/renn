import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity } from '@/types/world'

describe('static compound boxes', () => {
  it('preserves separate surfaces and maps every hit to the parent', async () => {
    await initRapier()
    const world = new PhysicsWorld()
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    const entity: Entity = {
      id: 'shell', bodyType: 'static', position: [10, 0, 0], rotation: [0, Math.PI / 2, 0],
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
      compoundBoxes: [
        { position: [0, 0, 0], width: 2, height: 2, depth: 2 },
        { position: [4, 0, 0], rotation: [0, 0, Math.PI / 2], width: 4, height: 2, depth: 2 },
      ],
    }
    try {
      world.addEntity(entity, mesh)
      world.step(1 / 60)
      expect(world.raycast(10, 5, 0, 0, -1, 0).entityId).toBe('shell')
      const second = world.raycast(10, 5, -4, 0, -1, 0)
      expect(second.entityId).toBe('shell')
      expect(second.distance).toBeCloseTo(3)
      expect(world.raycast(10, 5, -2, 0, -1, 0).hit).toBe(false)
      expect(world.getColliderPointDistance('shell', [10, 0, -4])).toBeCloseTo(0)
      expect(world.sweepPunch('other', [10, 5, -4], [10, -5, -4], 0.1)?.entityId).toBe('shell')
      world.updateShape('shell', { ...entity, compoundBoxes: [
        { position: [8, 0, 0], width: 2, height: 2, depth: 2 },
      ] }, mesh)
      world.step(1 / 60)
      expect(world.raycast(10, 5, -4, 0, -1, 0).hit).toBe(false)
      expect(world.raycast(10, 5, -8, 0, -1, 0).entityId).toBe('shell')
      world.removeEntity('shell')
      world.step(1 / 60)
      expect(world.raycast(10, 5, -8, 0, -1, 0).hit).toBe(false)
    } finally {
      world.dispose()
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    }
  })
})
