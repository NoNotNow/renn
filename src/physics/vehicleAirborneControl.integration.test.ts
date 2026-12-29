import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import { WorldSimulator } from '@/test/helpers/worldSimulator'
import type { RennWorld } from '@/types/world'

const DT = 1 / 60
beforeAll(initRapier)

function addBox(world: PhysicsWorld, entity: Parameters<PhysicsWorld['addEntity']>[0]) {
  world.addEntity(entity, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
}

function pose(world: PhysicsWorld) {
  const body = world.getBody('car')!
  const p = body.translation()
  const q = body.rotation()
  return [p.x, p.y, p.z, q.x, q.y, q.z, q.w]
}

describe('airborne vehicle controls', () => {
  it('only applies the Self Hunt tracked hauler pivot while its wheels have support', () => {
    const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld
    const config = world.transformers?.['hauler-guard-drive']
    expect(config).toBeDefined()
    const makeWorld = (height: number): RennWorld => ({
      version: '1.0', world: { gravity: [0, -9.81, 0] },
      transformers: {
        goal: { type: 'custom', priority: 0, code: `function transform(input) {
          input.target = { pose: { position: [10, 0, 0], rotation: [0, 0, 0] }, speed: 3.2 };
          return {};
        }` },
        drive: structuredClone(config!),
      },
      entities: [
        { id: 'ground', bodyType: 'static', shape: { type: 'box', width: 40, height: 1, depth: 40 }, position: [0, -0.5, 0] },
        { id: 'car', bodyType: 'dynamic', mass: 12, vehicleSuspension: true,
          shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, height, 0], transformers: ['goal', 'drive'] },
      ],
    })
    const airborne = WorldSimulator.createSync(makeWorld(20))
    const grounded = WorldSimulator.createSync(makeWorld(0.6))
    try {
      airborne.runFrames(20)
      grounded.runFrames(60)
      expect(Math.abs(airborne.getRotation('car').y)).toBeLessThan(1e-5)
      expect(Math.abs(grounded.getRotation('car').y)).toBeGreaterThan(0.05)
    } finally { airborne.dispose(); grounded.dispose() }
  })

  it('does not apply suspension drive, steering or brakes without wheel contact', () => {
    const worlds = Array.from({ length: 4 }, () => new PhysicsWorld([0, -9.81, 0]))
    try {
      for (const world of worlds) {
        addBox(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12,
          shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 20, 0] })
        const body = world.getBody('car')!
        body.setLinvel({ x: 2, y: 1, z: -5 }, true)
        body.setAngvel({ x: 0.1, y: 0.2, z: 0.3 }, true)
      }
      worlds[1]!.setVehicleControl('car', { throttle: 1, steering: 0, power: 1000 })
      worlds[2]!.setVehicleControl('car', { throttle: 0, steering: 1, power: 1000 })
      worlds[3]!.setVehicleControl('car', { throttle: 0, steering: -1, power: 1000, brakeForce: 1000 })
      for (let i = 0; i < 20; i++) for (const world of worlds) world.step(DT)
      const expected = pose(worlds[0]!)
      for (const world of worlds.slice(1)) {
        expect(world.isVehicleGrounded('car')).toBe(false)
        pose(world).forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 5))
      }
    } finally { worlds.forEach(world => world.dispose()) }
  })

  it('retains takeoff velocity and heading despite kinematic steering or braking', () => {
    const worlds = [new PhysicsWorld([0, -9.81, 0]), new PhysicsWorld([0, -9.81, 0])]
    try {
      for (const world of worlds) {
        addBox(world, { id: 'platform', bodyType: 'static', shape: { type: 'box', width: 20, height: 1, depth: 4 }, position: [0, -0.5, 0] })
        addBox(world, { id: 'car', bodyType: 'kinematic', kinematicVehicleController: { maxTurnRate: Math.PI },
          shape: { type: 'box', width: 1, height: 1, depth: 2 }, position: [0, 0.51, 0.5] })
        for (let i = 0; i < 10; i++) world.step(DT)
      }
      let leftGround = false
      for (let i = 0; i < 120; i++) {
        for (const world of worlds) {
          const p = world.getBody('car')!.translation()
          world.setNextKinematicPose('car', p.x, p.y, p.z - 6 * DT, [0, 0, 0])
          world.step(DT)
        }
        if (!worlds[0]!.isCharacterGrounded('car')) { leftGround = true; break }
      }
      expect(leftGround).toBe(true)
      for (let i = 0; i < 10; i++) {
        // The first car receives no input. The second asks to stop and turn.
        const p = worlds[1]!.getBody('car')!.translation()
        worlds[1]!.setNextKinematicPose('car', p.x + 1, p.y, p.z + 1, [0, Math.PI / 2, 0])
        for (const world of worlds) world.step(DT)
      }
      const expected = pose(worlds[0]!)
      expect(expected[2]).toBeLessThan(-2)
      pose(worlds[1]!).forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 4))
    } finally { worlds.forEach(world => world.dispose()) }
  })
})
