import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity } from '@/types/world'

beforeAll(initRapier)

function addBox(world: PhysicsWorld, entity: Entity) {
  world.addEntity(entity, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
}

function coast(rollingResistance: number, frames: number, resume = false, dt = 1 / 60) {
  const world = new PhysicsWorld([0, -9.81, 0])
  try {
    addBox(world, { id: 'ground', bodyType: 'static', friction: 1,
      shape: { type: 'box', width: 100, height: 1, depth: 500 }, position: [0, -0.5, 0] })
    addBox(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, friction: 1,
      linearDamping: 0, vehicleSuspensionSettings: { rollingResistance },
      shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0] })
    for (let i = 0; i < 90; i++) world.step(1 / 60)
    const body = world.getBody('car')!
    body.setLinvel({ x: 0, y: 0, z: -5 }, true)
    for (let i = 0; i < frames; i++) world.step(dt)
    const coastSpeed = -body.linvel().z
    if (resume) {
      world.setVehicleControl('car', { throttle: 1, steering: 0, power: 300 })
      for (let i = 0; i < 30; i++) world.step(1 / 60)
    }
    return { coastSpeed, endSpeed: -body.linvel().z }
  } finally {
    world.dispose()
  }
}

describe('vehicle coasting', () => {
  it('slows more with higher rolling resistance', () => {
    expect(coast(0.1, 120).coastSpeed).toBeLessThan(coast(0, 120).coastSpeed - 1)
  })

  it('keeps coasting resistance consistent across timestep sizes', () => {
    expect(coast(0.1, 60, false, 1 / 30).coastSpeed)
      .toBeCloseTo(coast(0.1, 240, false, 1 / 120).coastSpeed, 1)
  })

  it('stops without reversing and releases resistance when accelerating', () => {
    const result = coast(0.1, 600, true)
    expect(Math.abs(result.coastSpeed)).toBeLessThan(0.15)
    expect(result.endSpeed).toBeGreaterThan(1)
  })
})
