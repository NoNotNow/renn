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
function setup(floorDepth = 30) {
  const world = new PhysicsWorld([0, -9.81, 0])
  world.addEntity(box('floor', [0, -0.5, 0], [20, 1, floorDepth]), mesh())
  world.addEntity({
    id: 'actor', bodyType: 'kinematic', position: [0, 0.92, 0],
    shape: { type: 'capsule', radius: 0.3, height: 1.8 },
    characterController: { verticalMotion: { jumpSpeed: 5, traversal: true } },
  }, mesh())
  for (let i = 0; i < 10; i++) world.step(dt)
  return world
}
function tick(world: PhysicsWorld, jump = false, sit = false, dx = 0, dz = 0) {
  const p = world.getBody('actor')!.translation()
  world.setNextKinematicPose('actor', p.x + dx, p.y, p.z + dz, [0, 0, 0])
  world.setCharacterMotion('actor', { jump, crouch: false, sit })
  world.step(dt)
  return world.getBody('actor')!.translation()
}

describe('opt-in character traversal', () => {
  it('jumps forward from standing and reports the landing height', () => {
    const world = setup()
    try {
      const start = world.getBody('actor')!.translation()
      tick(world, true)
      let end = start
      for (let i = 0; i < 100; i++) end = tick(world)
      expect(end.z).toBeLessThan(start.z - 1)
      expect(world.getCharacterMotionState('actor')?.fallHeight).toBeCloseTo(1.3, 1)
      expect(world.getCharacterMotionState('actor')?.grounded).toBe(true)
    } finally { world.dispose() }
  })

  it('buffers a running jump near an edge until takeoff and jumps immediately on flat ground', () => {
    const world = setup(6)
    try {
      const speed = 5
      for (let i = 0; i < 29; i++) tick(world, false, false, 0, -speed * dt)
      const before = world.getBody('actor')!.translation().z
      expect(before).toBeGreaterThan(-2.6)
      tick(world, true, false, 0, -speed * dt)
      expect(world.getCharacterMotionState('actor')?.grounded).toBe(true)
      let takeoff = 0
      for (let i = 0; i < 12; i++) {
        const p = tick(world, false, false, 0, -speed * dt)
        if (!world.getCharacterMotionState('actor')?.grounded) { takeoff = p.z; break }
      }
      expect(takeoff).toBeLessThan(-2.8)
      expect(takeoff).toBeGreaterThan(-3.2)
    } finally { world.dispose() }
    const flat = setup()
    try {
      tick(flat, true, false, 0, -5 * dt)
      expect(flat.getCharacterMotionState('actor')?.grounded).toBe(false)
    } finally { flat.dispose() }
  })

  it('descends a small step smoothly while remaining grounded', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
    world.addEntity(box('step', [-2, 0.09, 0], [4, 0.18, 4]), mesh())
    world.addEntity({
      id: 'actor', bodyType: 'kinematic', position: [-1, 1.1, 0],
      shape: { type: 'capsule', radius: 0.3, height: 1.8 },
      characterController: { verticalMotion: { traversal: true } },
    }, mesh())
    try {
      for (let i = 0; i < 10; i++) world.step(dt)
      let last = world.getBody('actor')!.translation().y
      let largestDrop = 0
      for (let i = 0; i < 40; i++) {
        const p = tick(world, false, false, 3 * dt)
        largestDrop = Math.max(largestDrop, last - p.y)
        last = p.y
      }
      expect(largestDrop).toBeLessThan(0.1)
      expect(last).toBeCloseTo(0.91, 1)
      expect(world.getCharacterMotionState('actor')?.grounded).toBe(true)
    } finally { world.dispose() }
  })

  it('toggles sitting once per press and prevents jumping while seated', () => {
    const world = setup()
    try {
      tick(world, false, true)
      expect(world.getCharacterMotionState('actor')?.sitting).toBe(true)
      for (let i = 0; i < 10; i++) tick(world, true, true)
      expect(world.getCharacterMotionState('actor')?.grounded).toBe(true)
      tick(world)
      tick(world, false, true)
      expect(world.getCharacterMotionState('actor')?.sitting).toBe(false)
    } finally { world.dispose() }
  })
})
