import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import { CarTransformer2 } from '@/transformers/presets/car2Transformer'
import { createMockTransformInput } from '@/test/helpers/transformer'
import type { Entity } from '@/types/world'

beforeAll(initRapier)

describe('powered vehicle speed', () => {
  it('brakes independently of engine power and responds to brakeForce', () => {
    function speedAfterBraking(power: number, brakeForce: number): number {
      const world = new PhysicsWorld([0, -9.81, 0])
      const add = (entity: Entity) => world.addEntity(entity,
        new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
      try {
        add({ id: 'ground', bodyType: 'static', friction: 1, shape: { type: 'box', width: 100, height: 1, depth: 100 }, position: [0, -0.5, 0] })
        add({ id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, friction: 1,
          linearDamping: 0, shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0] })
        for (let i = 0; i < 90; i++) world.step(1 / 60)
        const body = world.getBody('car')!
        body.setLinvel({ x: 0, y: 0, z: -10 }, true)
        const drive = new CarTransformer2(10, { power, brakeForce })
        for (let i = 0; i < 30; i++) {
          const v = body.linvel()
          const control = drive.transform(createMockTransformInput({
            velocity: [v.x, v.y, v.z], actions: { brake: 1 },
            environment: { vehicleSuspension: true },
          }), 1 / 60).vehicleControl!
          world.setVehicleControl('car', control)
          world.step(1 / 60)
        }
        return -body.linvel().z
      } finally {
        world.dispose()
      }
    }
    expect(speedAfterBraking(10000, 96)).toBeCloseTo(speedAfterBraking(36, 96), 3)
    expect(speedAfterBraking(36, 96)).toBeLessThan(speedAfterBraking(36, 36) - 1)
  })

  it('lets motor force change acceleration on otherwise identical vehicles', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    const add = (entity: Entity) => world.addEntity(entity,
      new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
    try {
      add({ id: 'ground', bodyType: 'static', shape: { type: 'box', width: 100, height: 1, depth: 100 }, position: [0, -0.5, 0] })
      for (const [id, x] of [['weak', -5], ['strong', 5]] as const) {
        add({ id, bodyType: 'dynamic', vehicleSuspension: true, mass: 12, friction: 1,
          linearDamping: 0, shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [x, 0.6, 0] })
      }
      for (let i = 0; i < 90; i++) world.step(1 / 60)
      world.setVehicleControl('weak', { throttle: 1, steering: 0, power: 36 })
      world.setVehicleControl('strong', { throttle: 1, steering: 0, power: 96 })
      for (let i = 0; i < 60; i++) world.step(1 / 60)
      expect(-world.getBody('strong')!.linvel().z).toBeGreaterThan(-world.getBody('weak')!.linvel().z + 2)
    } finally {
      world.dispose()
    }
  })

  it('limits acceleration and approaches the configured top speed on level ground', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    const add = (entity: Entity) => world.addEntity(entity,
      new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
    try {
      add({ id: 'ground', bodyType: 'static', shape: { type: 'box', width: 100, height: 1, depth: 1000 }, position: [0, -0.5, 0] })
      add({ id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, friction: 1,
        linearDamping: 0, shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.6, 0] })
      for (let i = 0; i < 90; i++) world.step(1 / 60)
      const body = world.getBody('car')!
      const drive = new CarTransformer2(10, { power: 36, maxForwardSpeed: 10 })
      const speeds: number[] = []
      for (let i = 0; i < 600; i++) {
        const v = body.linvel()
        const control = drive.transform(createMockTransformInput({
          velocity: [v.x, v.y, v.z], actions: { throttle: 1 },
          environment: { vehicleSuspension: true },
        }), 1 / 60).vehicleControl!
        world.setVehicleControl('car', control)
        world.step(1 / 60)
        speeds.push(-body.linvel().z)
      }
      expect(speeds[59]).toBeLessThan(3.2)
      expect(speeds[599]).toBeGreaterThan(8)
      expect(Math.max(...speeds)).toBeLessThan(10.3)
    } finally {
      world.dispose()
    }
  })
})
