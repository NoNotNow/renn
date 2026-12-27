import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { CharacterController } from './characterController'

beforeAll(async () => { await RAPIER.init() })

function setup() {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.createCollider(RAPIER.ColliderDesc.cuboid(20, 0.5, 20).setTranslation(0, -0.5, 0))
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0.91, 0))
  const collider = world.createCollider(RAPIER.ColliderDesc.capsule(0.5, 0.4), body)
  return { world, body, collider }
}

describe('character controller', () => {
  it('slides along walls and detects the ground', () => {
    const { world, collider } = setup()
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.1, 3, 10).setTranslation(2, 3, 0))
    world.step()
    const controller = new CharacterController(world)
    try {
      const result = controller.computeMovement(collider, { x: 4, y: -0.05, z: 2 })
      expect(result.movement.x).toBeLessThan(1.51)
      expect(result.movement.z).toBeGreaterThan(1.8)
      expect(result.grounded).toBe(true)
    } finally { controller.dispose(); world.free() }
  })

  it('ignores sensors and honors collider filters', () => {
    const { world, collider } = setup()
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.1, 3, 10).setTranslation(1, 3, 0).setSensor(true))
    const wall = world.createCollider(RAPIER.ColliderDesc.cuboid(0.1, 3, 10).setTranslation(2, 3, 0))
    world.step()
    const controller = new CharacterController(world)
    try {
      const result = controller.computeMovement(collider, { x: 4, y: -0.05, z: 0 })
      expect(result.movement.x).toBeGreaterThan(1.4)
      expect(result.movement.x).toBeLessThan(1.51)
      const filtered = controller.computeMovement(collider, { x: 4, y: -0.05, z: 0 }, { filterPredicate: c => c.handle !== wall.handle })
      expect(filtered.movement.x).toBeCloseTo(4, 2)
    } finally { controller.dispose(); world.free() }
  })

  it('steps over low obstacles when autostep is enabled', () => {
    const { world, collider } = setup()
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.5, 0.1, 2).setTranslation(1.4, 0.1, 0))
    world.step()
    const enabled = new CharacterController(world)
    const disabled = new CharacterController(world, { maxStepHeight: 0 })
    try {
      const step = enabled.computeMovement(collider, { x: 1.4, y: -0.05, z: 0 })
      const blocked = disabled.computeMovement(collider, { x: 1.4, y: -0.05, z: 0 })
      expect(step.movement.x).toBeGreaterThan(blocked.movement.x + 0.3)
      expect(step.movement.y).toBeGreaterThan(0.1)
    } finally { enabled.dispose(); disabled.dispose(); world.free() }
  })
})
