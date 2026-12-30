import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { Entity } from '@/types/world'
import { initRapier, PhysicsWorld } from './rapierPhysics'

beforeAll(async () => { await initRapier() })
const dt = 1 / 60
const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
const box = (id: string, position: [number, number, number], size: [number, number, number]): Entity => ({
  id, bodyType: 'static', position, shape: { type: 'box', width: size[0], height: size[1], depth: size[2] },
})
function setup() {
  const world = new PhysicsWorld([0, -9.81, 0])
  world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
  world.addEntity(box('ledge', [0, 1.2, -2.5], [4, 2.4, 3]), mesh())
  const verticalMotion = { jumpSpeed: 5, traversal: true, ledgeGrab: { shoulderHeightRatio: 0.7784, armLengthRatio: 0.2791 } }
  world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 0.94, -0.45],
    shape: { type: 'capsule', radius: 0.28, height: 1.85 },
    characterController: { maxStepHeight: 0.45, verticalMotion } }, mesh())
  for (let i = 0; i < 10; i++) world.step(dt)
  return world
}
function tick(world: PhysicsWorld, jump = false, crouch = false, forward = 0) {
  const p = world.getBody('actor')!.translation()
  world.setNextKinematicPose('actor', p.x, p.y, p.z - forward * dt, [0, 0, 0])
  world.setCharacterMotion('actor', { jump, crouch })
  world.step(dt)
  return world.getCharacterMotionState('actor')!
}
function hang(world: PhysicsWorld) {
  tick(world, true, false, 1.8)
  for (let i = 0; i < 90; i++) {
    if (tick(world, false, false, 1.8).mantle?.phase === 'hang') return
  }
  throw new Error('Character did not catch the ledge')
}

describe('opt-in character traversal', () => {
  it('catches a reachable ledge while falling without a jump', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
      world.addEntity(box('ledge', [0, 1.2, -2.5], [4, 2.4, 3]), mesh())
      const verticalMotion = { traversal: true, ledgeGrab: { shoulderHeightRatio: 0.7784, armLengthRatio: 0.2791 } }
      world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 3.1, -0.64],
        shape: { type: 'capsule', radius: 0.28, height: 1.85 }, characterController: { verticalMotion } }, mesh())
      let caught = false
      for (let i = 0; i < 60; i++) {
        world.step(dt)
        if (world.getCharacterMotionState('actor')?.mantle?.phase === 'hang') { caught = true; break }
      }
      expect(caught).toBe(true)
    } finally { world.dispose() }
  })

  it('holds a ledge until jump requests a pull-up', () => {
    const world = setup()
    try {
      hang(world)
      for (let i = 0; i < 90; i++) expect(tick(world).mantle?.phase).toBe('hang')
      expect(tick(world, true).mantle?.phase).toBe('climb')
      for (let i = 0; i < 90; i++) tick(world)
      expect(world.getBody('actor')!.translation().y).toBeGreaterThan(3.2)
    } finally { world.dispose() }
  })

  it('swings while holding and slides down when crouching', () => {
    const world = setup()
    try {
      hang(world)
      for (let i = 0; i < 15; i++) tick(world, false, false, -1.8)
      expect(Math.abs(world.getCharacterMotionState('actor')!.mantle?.swing ?? 0)).toBeGreaterThan(0.05)
      const before = world.getBody('actor')!.translation().y
      expect(tick(world, false, true).mantle).toBeUndefined()
      for (let i = 0; i < 12; i++) tick(world, false, true)
      const fall = before - world.getBody('actor')!.translation().y
      expect(fall).toBeGreaterThan(0)
      expect(fall).toBeLessThan(0.45)
    } finally { world.dispose() }
  })
})

describe('ladders', () => {
  it('climbs up and down a sensor ladder and steps onto its platform', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
      world.addEntity(box('platform', [0, 1.2, -2], [4, 2.4, 2]), mesh())
      world.addEntity({ ...box('ladder', [0, 1.2, -0.8], [1, 2.4, 0.1]), ladder: true, colliderSensor: true }, mesh())
      const verticalMotion = { traversal: true }
      world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 0.94, -0.2],
        shape: { type: 'capsule', radius: 0.28, height: 1.85 }, characterController: { verticalMotion } }, mesh())
      for (let i = 0; i < 10; i++) world.step(dt)
      for (let i = 0; i < 30; i++) tick(world, false, false, 1.8)
      const raised = world.getBody('actor')!.translation().y
      expect(raised).toBeGreaterThan(1.6)
      expect(world.getCharacterMotionState('actor')?.ladderPhase).toBeDefined()
      for (let i = 0; i < 10; i++) tick(world, false, false, -1.8)
      expect(world.getBody('actor')!.translation().y).toBeLessThan(raised - 0.2)
      for (let i = 0; i < 120; i++) tick(world, false, false, 1.8)
      expect(world.getBody('actor')!.translation().y).toBeGreaterThan(3.2)
      expect(world.getBody('actor')!.translation().z).toBeLessThan(-1.1)
      expect(world.getCharacterMotionState('actor')?.ladderPhase).toBeUndefined()
      for (let i = 0; i < 110; i++) tick(world, false, false, -1.8)
      expect(world.getBody('actor')!.translation().y).toBeLessThan(2.2)
      expect(tick(world, true, false, 1.8).ladderPhase).toBeUndefined()
      for (let i = 0; i < 8; i++) expect(tick(world, false, false, 1.8).ladderPhase).toBeUndefined()
    } finally { world.dispose() }
  })
})
