import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { Entity } from '@/types/world'
import { readFileSync } from 'node:fs'
import { EXPLORER_TRAVERSAL } from '@/globalCharacters/explorer'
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
function tick(world: PhysicsWorld, jump = false, sit = false, dx = 0, dz = 0, yaw = 0) {
  const p = world.getBody('actor')!.translation()
  world.setNextKinematicPose('actor', p.x + dx, p.y, p.z + dz, [0, yaw, 0])
  world.setCharacterMotion('actor', { jump, crouch: false, sit })
  world.step(dt)
  return world.getBody('actor')!.translation()
}

describe('opt-in character traversal', () => {
  it('walks the Sky Steps staircase in both directions at walking speed', () => {
    const data = JSON.parse(readFileSync('public/exampleWorlds/sky_steps/world.json', 'utf8')) as { entities: Entity[] }
    const world = new PhysicsWorld([0, -60, 0])
    world.addEntity(box('floor', [10.5, -0.5, -22], [20, 1, 25]), mesh())
    for (const step of data.entities.filter(e => /^step-\d+$/.test(e.id))) world.addEntity(step, mesh())
    world.addEntity({ ...EXPLORER_TRAVERSAL.entity, id: 'actor', position: [10.5, 0.95, -28.5] } as Entity, mesh())
    try {
      for (let i = 0; i < 10; i++) world.step(dt)
      const walk = (direction: number, frames: number) => {
        let last = world.getBody('actor')!.translation().y
        let maxRise = 0, maxDrop = 0
        for (let i = 0; i < frames; i++) {
          const p = tick(world, false, false, 0, direction * 1.8 * dt, Math.PI)
          maxRise = Math.max(maxRise, p.y - last)
          maxDrop = Math.max(maxDrop, last - p.y)
          last = p.y
        }
        return { p: world.getBody('actor')!.translation(), maxRise, maxDrop }
      }
      const up = walk(1, 360)
      expect(up.p.z).toBeGreaterThan(-20.2)
      expect(up.p.y).toBeGreaterThan(4.3)
      expect(up.maxRise).toBeLessThan(0.30)
      const down = walk(-1, 360)
      expect(down.p.z).toBeLessThan(-28)
      expect(down.maxDrop).toBeLessThan(0.10)
    } finally { world.dispose() }
  })
  it.each([0.25, 0.5])('walks stairs with %s m risers without getting stuck', rise => {
    const world = new PhysicsWorld([0, -60, 0])
    world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 25]), mesh())
    for (let i = 0; i < 6; i++) {
      const height = (i + 1) * rise
      world.addEntity(box(`stair-${i}`, [0, height / 2, i + 0.5], [4, height, 1]), mesh())
    }
    world.addEntity({ ...EXPLORER_TRAVERSAL.entity, id: 'actor', position: [0, 0.95, -2] } as Entity, mesh())
    try {
      for (let i = 0; i < 10; i++) world.step(dt)
      let maxRise = 0, maxDrop = 0, last = world.getBody('actor')!.translation().y
      for (let i = 0; i < 340; i++) {
        const p = tick(world, false, false, 0, 1.8 * dt, Math.PI)
        maxRise = Math.max(maxRise, p.y - last)
        last = p.y
        if (p.z > 5.4) break
      }
      expect(world.getBody('actor')!.translation().z).toBeGreaterThan(5.3)
      expect(maxRise).toBeLessThan(rise + 0.06)
      for (let i = 0; i < 340; i++) {
        const p = tick(world, false, false, 0, -1.8 * dt, 0)
        maxDrop = Math.max(maxDrop, last - p.y)
        last = p.y
      }
      expect(world.getBody('actor')!.translation().z).toBeLessThan(-1.5)
      expect(maxDrop).toBeLessThan(0.10)
    } finally { world.dispose() }
  })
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
      // Sitting requires an actual raised lip; flat ground is intentionally rejected.
      world.addEntity(box('seat-step', [0, 0.35, -0.55], [2, 0.7, 1]), mesh())
      world.step(dt)
      world.step(dt)
      tick(world, false, true)
      expect(world.getCharacterMotionState('actor')?.sitting).toBe(true)
      for (let i = 0; i < 10; i++) tick(world, true, true)
      expect(world.getCharacterMotionState('actor')?.grounded).toBe(true)
      for (let i = 0; i < 60; i++) tick(world)
      const seated = world.getBody('actor')!.translation()
      for (let i = 0; i < 60; i++) tick(world)
      const stable = world.getBody('actor')!.translation()
      expect(world.getCharacterMotionState('actor')?.sitting).toBe(true)
      expect(Math.hypot(stable.x - seated.x, stable.y - seated.y, stable.z - seated.z)).toBeLessThan(0.001)
      tick(world)
      tick(world, false, true)
      for (let i = 0; i < 60 && world.getCharacterMotionState('actor')?.sitting; i++) tick(world)
      expect(world.getCharacterMotionState('actor')?.sitting).toBe(false)
    } finally { world.dispose() }
  })
})
