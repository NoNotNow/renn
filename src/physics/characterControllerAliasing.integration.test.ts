import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { CharacterController } from './characterController'

beforeAll(async () => { await RAPIER.init() })

describe('character movement Rapier query filters', () => {
  it('ignores dynamic bodies without poisoning subsequent queries and honors body type changes', () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
    const actor = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0.91, 0))
    const collider = world.createCollider(RAPIER.ColliderDesc.capsule(0.5, 0.4), actor)
    const obstacle = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 1, 3))
    world.createCollider(RAPIER.ColliderDesc.cuboid(1, 1, 0.1), obstacle)
    world.step()
    const controller = new CharacterController(world, { collideWithDynamicBodies: false })
    try {
      for (let i = 0; i < 3; i++) {
        const result = controller.computeMovement(collider, { x: 0, y: 0, z: 4 })
        expect(result.movement.z).toBeCloseTo(4, 2)
        world.step()
        expect(actor.translation().x).toBe(0)
        expect(collider.translation().x).toBe(0)
        expect(world.castRay(new RAPIER.Ray({ x: 0, y: 1, z: 2 }, { x: 0, y: 0, z: 1 }), 2, true)).not.toBeNull()
      }
      actor.setTranslation({ x: 0, y: 0.91, z: 0 }, true)
      obstacle.setBodyType(RAPIER.RigidBodyType.Fixed, true)
      world.step()
      const blocked = controller.computeMovement(collider, { x: 0, y: 0, z: 4 })
      expect(blocked.movement.z).toBeLessThan(2.5)
      expect(blocked.movement.z).toBeGreaterThan(2.4)
      expect(actor.translation().x).toBe(0)
    } finally { controller.dispose(); world.free() }
  })
})
