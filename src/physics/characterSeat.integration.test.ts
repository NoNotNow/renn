import { beforeAll, describe, expect, it } from 'vitest'
import RAPIER from '@dimforge/rapier3d-compat'
import { initRapier } from './rapierPhysics'
import { findCharacterSeat } from './characterSeat'

beforeAll(async () => { await initRapier() })

function scene(withStep = true) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  const floor = world.createCollider(RAPIER.ColliderDesc.cuboid(5, 0.5, 5).setTranslation(0, -0.5, 0))
  if (withStep) world.createCollider(RAPIER.ColliderDesc.cuboid(1, 0.35, 1).setTranslation(0, 0.35, -0.5))
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0.95, 0.85))
  const collider = world.createCollider(RAPIER.ColliderDesc.capsule(0.65, 0.3), body)
  world.step()
  return { world, body, collider, floor }
}

describe('character seat edge search', () => {
  it('finds a supported raised step and exposes contact surface/yaw', () => {
    const s = scene()
    const pose = findCharacterSeat(s.world, s.body, s.collider)
    expect(pose).not.toBeNull()
    expect(pose!.surface.y).toBeGreaterThan(0)
    expect(Number.isFinite(pose!.yaw)).toBe(true)
  })

  it('rejects flat ground and unsupported space', () => {
    const flat = scene(false)
    expect(findCharacterSeat(flat.world, flat.body, flat.collider)).toBeNull()
    const empty = scene(false)
    empty.body.setTranslation({ x: 0, y: 4, z: 0 }, true)
    expect(findCharacterSeat(empty.world, empty.body, empty.collider)).toBeNull()
  })
})
