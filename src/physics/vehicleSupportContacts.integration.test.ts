import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity } from '@/types/world'
import { CarTransformer2 } from '@/transformers/presets/car2Transformer'
import { createMockTransformInput } from '@/test/helpers/transformer'
import { WorldSimulator } from '@/test/helpers/worldSimulator'
import type { RennWorld } from '@/types/world'

const DT = 1 / 60
beforeAll(initRapier)

function add(world: PhysicsWorld, entity: Entity) {
  world.addEntity(entity, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
}

const car: Entity = { id: 'car', bodyType: 'dynamic', mass: 12, vehicleSuspension: false,
  shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 0.5, 0] }
const wall: Entity = { id: 'wall', bodyType: 'static',
  shape: { type: 'box', width: 1, height: 20, depth: 20 }, position: [1.49, 0, 0] }

describe('legacy vehicle support contacts', () => {
  it('distinguishes wall-only contact from ground and wall contact', () => {
    for (const withFloor of [false, true]) for (const carFirst of [false, true]) {
      const world = new PhysicsWorld([1, withFloor ? -9.81 : 0, 0])
      try {
        if (carFirst) add(world, car)
        add(world, wall)
        if (withFloor) add(world, { id: 'floor', bodyType: 'static',
          shape: { type: 'box', width: 20, height: 1, depth: 20 }, position: [0, -0.5, 0] })
        if (!carFirst) add(world, car)
        world.setTouchingCacheEntityIds(['car'])
        for (let i = 0; i < 30; i++) world.step(DT)
        const contact = world.getCachedTouching('car')!
        expect(contact.touching).toBe(true)
        expect(contact.touchingSide).toBe(true)
        expect(contact.supported).toBe(withFloor)
      } finally { world.dispose() }
    }
  })

  it('recognizes a sloped moving support and excludes wall velocity', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      add(world, { id: 'floor', bodyType: 'kinematic',
        shape: { type: 'box', width: 20, height: 1, depth: 20 }, position: [0, -0.5, 0], rotation: [0, 0, 0.2] })
      add(world, wall)
      add(world, { ...car, position: [0, 0.52, 0] })
      world.setTouchingCacheEntityIds(['car'])
      for (let i = 0; i < 20; i++) {
        world.setNextKinematicPose('floor', (i + 1) * 2 * DT, -0.5, 0, [0, 0, 0.2])
        world.step(DT)
      }
      const contact = world.getCachedTouching('car')!
      expect(contact.supported).toBe(true)
      expect(contact.groundVelocity?.[0]).toBeCloseTo(2, 1)
    } finally { world.dispose() }
  })

  it('does not drive, brake, or steer against a side-only contact', () => {
    const drive = new CarTransformer2()
    const output = drive.transform(createMockTransformInput({
      velocity: [0, 0, -5], actions: { throttle: 1, steer_right: 1 },
      environment: { isTouchingObject: true, isTouchingSide: true, isGrounded: false },
    }), DT)
    expect(output.impulse).toBeUndefined()
    expect(output.addRotation).toBeUndefined()
    const braking = drive.transform(createMockTransformInput({
      velocity: [0, 0, -5], actions: { brake: 1 },
      environment: { isTouchingObject: true, isTouchingSide: true, isGrounded: false },
    }), DT)
    expect(braking.impulse).toBeUndefined()
  })

  it('passes support information to the legacy Car2 runtime', () => {
    const makeWorld = (floor: boolean): RennWorld => ({
      version: '1.0', world: { gravity: [1, floor ? -9.81 : 0, 0] },
      transformers: {
        input: { type: 'custom', priority: 0, code: `function transform(input) {
          input.actions.throttle = 1; input.actions.steer_right = 1; return {};
        }` },
        drive: { type: 'car2', priority: 10, params: { power: 100 } },
      },
      entities: [wall, ...(floor ? [{ id: 'floor', bodyType: 'static' as const,
        shape: { type: 'box' as const, width: 20, height: 1, depth: 20 }, position: [0, -0.5, 0] as [number, number, number] }] : []),
      { ...car, transformers: ['input', 'drive'] }],
    })
    const wallOnly = WorldSimulator.createSync(makeWorld(false))
    const floorAndWall = WorldSimulator.createSync(makeWorld(true))
    try {
      wallOnly.runFrames(30)
      floorAndWall.runFrames(30)
      expect(Math.abs(wallOnly.getPosition('car')[2])).toBeLessThan(0.01)
      expect(floorAndWall.getPosition('car')[2]).toBeLessThan(-0.1)
    } finally { wallOnly.dispose(); floorAndWall.dispose() }
  })
})
