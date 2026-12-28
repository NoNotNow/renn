import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { Entity } from '@/types/world'
import { initRapier, PhysicsWorld } from './rapierPhysics'

beforeAll(async () => { await initRapier() })
const dt = 1 / 60
const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
const box = (id: string, position: [number, number, number], size: [number, number, number]): Entity => ({
  id, bodyType: 'static', position, shape: { type: 'box', width: size[0], height: size[1], depth: size[2] },
})
const actor = (vertical = true): Entity => ({
  id: 'actor', bodyType: 'kinematic', position: [0, 0.92, 0],
  shape: { type: 'capsule', radius: 0.3, height: 1.8 },
  characterController: { maxStepHeight: 0.3, ...(vertical ? { verticalMotion: { jumpSpeed: 5, climbHeight: 0.9 } } : {}) },
})
function setup(vertical = true) {
  const world = new PhysicsWorld([0, -9.81, 0])
  world.addEntity(box('floor', [0, -0.5, 0], [30, 1, 30]), mesh())
  world.addEntity(actor(vertical), mesh())
  for (let i = 0; i < 10; i++) world.step(dt)
  return world
}
const y = (world: PhysicsWorld) => world.getBody('actor')!.translation().y
function tick(world: PhysicsWorld, jump = false, crouch = false) {
  world.setCharacterMotion('actor', { jump, crouch })
  world.step(dt)
}

describe('opt-in character vertical motion', () => {
  it('jumps once per press and lands without repeating while held', () => {
    const world = setup()
    try {
      expect(world.getCharacterMotionState('actor')?.grounded).toBe(true)
      const start = y(world)
      let peak = start
      for (let i = 0; i < 120; i++) { tick(world, true); peak = Math.max(peak, y(world)) }
      expect(peak - start).toBeGreaterThan(1)
      expect(y(world)).toBeCloseTo(start, 1)
      tick(world)
      tick(world, true)
      expect(y(world)).toBeGreaterThan(start + 0.03)
    } finally { world.dispose() }
  })

  it('hits a ceiling and does not continue rising through it', () => {
    const world = setup()
    try {
      world.addEntity(box('ceiling', [0, 2.45, 0], [5, 0.2, 5]), mesh())
      world.step(dt)
      let peak = y(world)
      for (let i = 0; i < 90; i++) { tick(world, i === 0); peak = Math.max(peak, y(world)) }
      expect(peak).toBeLessThan(1.47)
      expect(world.getCharacterMotionState('actor')?.grounded).toBe(true)
    } finally { world.dispose() }
  })

  it('keeps the bottom fixed while crouching and waits for overhead clearance to stand', () => {
    const world = setup()
    try {
      const collider = world.getBody('actor')!.collider(0)
      const originalBottom = collider.translation().y - collider.halfHeight() - collider.radius()
      for (let i = 0; i < 15; i++) tick(world, false, true)
      expect(world.getCharacterMotionState('actor')?.crouch).toBe(1)
      expect(collider.translation().y - collider.halfHeight() - collider.radius()).toBeCloseTo(originalBottom, 2)
      world.addEntity(box('ceiling', [0, 1.52, 0], [5, 0.2, 5]), mesh())
      world.step(dt)
      for (let i = 0; i < 20; i++) tick(world)
      expect(world.getCharacterMotionState('actor')!.crouch).toBeGreaterThan(0.5)
      world.removeEntity('ceiling')
      world.step(dt)
      for (let i = 0; i < 20; i++) tick(world)
      expect(world.getCharacterMotionState('actor')?.crouch).toBe(0)
    } finally { world.dispose() }
  })

  it('does not enable vertical controls on existing controllers', () => {
    const world = setup(false)
    try {
      const start = y(world)
      for (let i = 0; i < 60; i++) tick(world, true, true)
      expect(y(world)).toBeCloseTo(start, 1)
      expect(world.getCharacterMotionState('actor')).toBeNull()
    } finally { world.dispose() }
  })

  it('climbs a reachable ledge when Up is held and horizontal movement is blocked', () => {
    const world = setup()
    try {
      world.addEntity(box('ledge', [1, 0.35, 0], [0.8, 0.7, 3]), mesh())
      world.step(dt)
      const body = world.getBody('actor')!
      for (let i = 0; i < 40 && body.translation().x < 0.25; i++) {
        const p = body.translation()
        world.setNextKinematicPose('actor', p.x + 0.06, p.y, p.z, [0, 0, 0])
        tick(world)
      }
      let highest = y(world)
      for (let i = 0; i < 45; i++) {
        const p = body.translation()
        world.setNextKinematicPose('actor', p.x + 0.06, p.y, p.z, [0, 0, 0])
        tick(world, true)
        highest = Math.max(highest, y(world))
      }
      expect(body.translation().x).toBeGreaterThan(1.3)
      expect(highest).toBeGreaterThan(1.5)
      expect(highest).toBeLessThan(1.7)
    } finally { world.dispose() }
  })
})
