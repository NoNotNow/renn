import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { EXPLORER } from '@/globalCharacters/explorer'
import type { Entity, RennWorld } from '@/types/world'
import { createPhysicsWorld } from './rapierPhysics'

describe('contact impacts', () => {
  it('moves and rotates a dynamic object when struck off center', async () => {
    const object: Entity = { id: 'crate', bodyType: 'dynamic', mass: 100, position: [0, 3, 0],
      shape: { type: 'box', width: 2, height: 2, depth: 2 } }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2))
    mesh.position.set(...object.position!)
    const world: RennWorld = { version: '1.0', world: {}, entities: [object] }
    const physics = await createPhysicsWorld(world, [{ entity: object, mesh }])
    try {
      physics.applyImpact('crate', [400, 0, 0], [0, 4, 0])
      const body = physics.getBody('crate')!
      expect(body.linvel().x).toBeGreaterThan(0)
      expect(Math.abs(body.angvel().z)).toBeGreaterThan(0)
    } finally { physics.dispose() }
  })

  it('limits the speed change of a light vehicle', async () => {
    const car: Entity = { id: 'car', bodyType: 'dynamic', mass: 12, position: [0, 3, 0],
      shape: { type: 'box', width: 2, height: 1, depth: 4 } }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4))
    mesh.position.set(...car.position!)
    const physics = await createPhysicsWorld({ version: '1.0', world: {}, entities: [car] },
      [{ entity: car, mesh }])
    try {
      physics.applyImpact('car', [3000, -1800, 0], [0, 3.5, 0])
      const velocity = physics.getBody('car')!.linvel()
      expect(Math.hypot(velocity.x, velocity.y, velocity.z)).toBeCloseTo(8, 4)
      expect(velocity.x).toBeGreaterThan(0)
    } finally { physics.dispose() }
  })

  it('knocks a controlled kinematic explorer into flight', async () => {
    const player: Entity = { ...EXPLORER.entity, id: 'player', position: [0, 1, 0] }
    const floor: Entity = { id: 'floor', bodyType: 'static', position: [0, -.5, 0],
      shape: { type: 'box', width: 100, height: 1, depth: 100 } }
    const loaded = [player, floor].map(entity => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry())
      mesh.position.set(...entity.position!)
      return { entity, mesh }
    })
    const world: RennWorld = { version: '1.0', world: {}, entities: [player, floor] }
    const physics = await createPhysicsWorld(world, loaded)
    try {
      for (let i = 0; i < 30; i++) physics.step(1 / 60)
      const before = physics.getBody('player')!.translation()
      physics.applyImpact('player', [320, 240, 0], [0, 1, 0])
      for (let i = 0; i < 10; i++) physics.step(1 / 60)
      const after = physics.getBody('player')!.translation()
      expect(after.x - before.x).toBeGreaterThan(0.3)
      expect(after.y - before.y).toBeGreaterThan(0.15)
    } finally { physics.dispose() }
  })
})
