import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { Entity, RennWorld } from '@/types/world'
import { createPhysicsWorld } from './rapierPhysics'

async function setup(entities: Entity[]) {
  const world: RennWorld = { version: '1.0', world: { gravity: [0, 0, 0] }, entities }
  const loaded = entities.map(entity => ({ entity, mesh: new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()) }))
  const physics = await createPhysicsWorld(world, loaded)
  return { physics, close: () => { physics.dispose(); for (const { mesh } of loaded) {
    mesh.geometry.dispose()
    mesh.material.dispose()
  } } }
}

const box = (id: string, x: number, patch: Partial<Entity> = {}): Entity => ({
  id, bodyType: 'static', position: [x, 0, 0],
  shape: { type: 'box', width: 1, height: 1, depth: 1 }, ...patch,
})

describe('swept fist collision query', () => {
  it('returns the first solid surface, ignoring the owner and triggers, before and after a step', async () => {
    const { physics, close } = await setup([
      box('owner', 0, { bodyType: 'kinematic', modelColliders: [
        { nodeName: 'Arm', shape: { type: 'box', width: 1, height: 1, depth: 1 }, offset: [2, 0, 0] },
      ] }),
      box('trigger', 3, { colliderSensor: true }),
      box('wall', 6),
      box('target', 8, { bodyType: 'dynamic' }),
    ])
    try {
      for (let i = 0; i < 2; i++) {
        const hit = physics.sweepPunch('owner', [0, 0, 0], [10, 0, 0], .25)!
        expect(hit.entityId).toBe('wall')
        expect(hit.point[0]).toBeCloseTo(5.5, 2)
        expect(physics.sweepPunch('owner', [0, 2, 0], [10, 2, 0], .25)).toBeNull()
        physics.step(1 / 60)
      }
      physics.removeEntity('wall')
      expect(physics.sweepPunch('owner', [0, 0, 0], [10, 0, 0], .25)?.entityId).toBe('target')
    } finally { close() }
  })

  it('uses current poses after teleports and returns the world-space contact on rotated colliders', async () => {
    const { physics, close } = await setup([box('owner', -5), box('target', 5)])
    try {
      physics.step(1 / 60)
      physics.setPosition('target', 5, 3, 0)
      physics.setRotation('target', [0, Math.PI / 4, 0])
      expect(physics.sweepPunch('owner', [0, 0, 0], [10, 0, 0], .25)).toBeNull()
      const hit = physics.sweepPunch('owner', [0, 3, 0], [10, 3, 0], .25)!
      expect(hit.entityId).toBe('target')
      expect(hit.point[0]).toBeCloseTo(5 - Math.SQRT1_2, 2)
      expect(hit.point[1]).toBeCloseTo(3, 2)
      physics.step(1 / 60)
      const indexed = physics.sweepPunch('owner', [0, 3, 0], [10, 3, 0], .25)!
      expect(indexed.point[0]).toBeCloseTo(hit.point[0], 2)
      expect(indexed.point[1]).toBeCloseTo(hit.point[1], 2)
    } finally { close() }
  })

  it('includes extra model colliders and updates their poses before the next physics step', async () => {
    const { physics, close } = await setup([
      box('owner', -5), box('wall', 6),
      box('target', 8, { modelColliders: [
        { nodeName: 'Arm', shape: { type: 'box', width: 1, height: 1, depth: 1 }, offset: [-4, 0, 0] },
      ] }),
    ])
    try {
      physics.step(1 / 60)
      const hit = physics.sweepPunch('owner', [0, 0, 0], [10, 0, 0], .25)!
      expect(hit.entityId).toBe('target')
      expect(hit.point[0]).toBeCloseTo(3.5, 2)
      physics.setModelColliderPose('target', 0, { x: -1, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 })
      expect(physics.sweepPunch('owner', [0, 0, 0], [10, 0, 0], .25)?.entityId).toBe('wall')
      physics.step(1 / 60)
      expect(physics.sweepPunch('owner', [0, 0, 0], [10, 0, 0], .25)?.entityId).toBe('wall')
    } finally { close() }
  })

  it('handles stationary overlap, disabled bodies, and invalid input', async () => {
    const { physics, close } = await setup([box('owner', -5), box('target', 5, { bodyType: 'dynamic' })])
    try {
      expect(physics.sweepPunch('owner', [4.4, 0, 0], [4.4, 0, 0], .25)?.entityId).toBe('target')
      physics.step(1 / 60)
      expect(physics.sweepPunch('owner', [4.4, 0, 0], [4.4, 0, 0], .25)?.point[0]).toBeCloseTo(4.5, 2)
      physics.disableBodyForCulling('target')
      expect(physics.sweepPunch('owner', [0, 0, 0], [10, 0, 0], .25)).toBeNull()
      physics.enableBodyFromCulling('target')
      expect(physics.sweepPunch('owner', [0, 0, 0], [10, 0, 0], .25)?.entityId).toBe('target')
      expect(physics.sweepPunch('owner', [0, 0, 0], [10, 0, 0], 0)).toBeNull()
      expect(physics.sweepPunch('owner', [NaN, 0, 0], [10, 0, 0], .25)).toBeNull()
    } finally { close() }
  })
})
