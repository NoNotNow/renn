import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity } from '@/types/world'

beforeAll(initRapier)

function addBox(world: PhysicsWorld, entity: Entity) {
  world.addEntity(entity, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
}

function accelerate(singleWheel: boolean) {
  const world = new PhysicsWorld([0, -9.81, 0])
  try {
    addBox(world, { id: 'ground', bodyType: 'static', friction: 1,
      shape: { type: 'box', width: singleWheel ? 0.45 : 30, height: 1, depth: singleWheel ? 2 : 100 },
      position: singleWheel ? [0.8, -0.5, -1.4] : [0, -0.5, 0] })
    addBox(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, friction: 1,
      linearDamping: 0, shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0] })
    const body = world.getBody('car')!
    body.lockRotations(true, true)
    for (let i = 0; i < 10; i++) world.step(1 / 60)
    const controller = world['vehicles'].get('car')!.controller
    const contacts = Array.from({ length: 4 }, (_, i) => controller.wheelIsInContact(i)).filter(Boolean).length
    const start = body.linvel().z
    world.setVehicleControl('car', { throttle: 1, steering: 0, power: 60 })
    for (let i = 0; i < 8; i++) world.step(1 / 60)
    return { contacts, speedGain: Math.abs(body.linvel().z - start), grounded: world.isVehicleGrounded('car') }
  } finally {
    world.dispose()
  }
}

function steerOnOneWheel(front: boolean, steering: number) {
  const world = new PhysicsWorld([0, -9.81, 0])
  try {
    addBox(world, { id: 'ground', bodyType: 'static', friction: 1,
      shape: { type: 'box', width: 0.45, height: 1, depth: 2 },
      position: [0.8, -0.5, front ? -1.4 : 1.4] })
    addBox(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, friction: 1,
      linearDamping: 0, shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0] })
    const body = world.getBody('car')!
    body.setEnabledRotations(false, true, false, true)
    for (let i = 0; i < 10; i++) world.step(1 / 60)
    const controller = world['vehicles'].get('car')!.controller
    expect(Array.from({ length: 4 }, (_, i) => controller.wheelIsInContact(i)).filter(Boolean)).toHaveLength(1)
    body.setLinvel({ x: 0, y: 0, z: -2 }, true)
    world.setVehicleControl('car', { throttle: 0, steering, power: 300 })
    for (let i = 0; i < 5; i++) world.step(1 / 60)
    return body.angvel().y
  } finally {
    world.dispose()
  }
}

describe('single-wheel contact', () => {
  it('damps pitch during partial contact while preserving steering', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      addBox(world, { id: 'ground', bodyType: 'static', friction: 1,
        shape: { type: 'box', width: 0.45, height: 1, depth: 2 }, position: [0.8, -0.5, -1.4] })
      addBox(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12,
        shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0] })
      const body = world.getBody('car')!
      body.lockRotations(true, true)
      for (let i = 0; i < 10; i++) world.step(1 / 60)
      body.lockRotations(false, true)
      body.setAngvel({ x: 8, y: 1, z: 0 }, true)
      world.step(1 / 60)
      expect(Math.abs(body.angvel().x)).toBeLessThan(8)
    } finally {
      world.dispose()
    }
  })

  it('can steer with a single front or rear tire in contact', () => {
    const front = steerOnOneWheel(true, 0.7) - steerOnOneWheel(true, -0.7)
    const rear = steerOnOneWheel(false, 0.7) - steerOnOneWheel(false, -0.7)
    expect(Math.abs(front)).toBeGreaterThan(0.01)
    expect(Math.abs(rear)).toBeGreaterThan(0.01)
    expect(Math.sign(rear)).toBe(Math.sign(front))
  })

  it('can drive with one tire touching the ground', () => {
    const one = accelerate(true)
    const four = accelerate(false)
    expect(one.contacts).toBe(1)
    expect(one.grounded).toBe(true)
    expect(one.speedGain).toBeGreaterThan(four.speedGain * 0.7)
  })
})
