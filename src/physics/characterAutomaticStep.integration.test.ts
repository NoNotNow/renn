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
function setup(height: number, automaticClimb = true) {
  const world = new PhysicsWorld([0, -9.81, 0])
  world.addEntity(box('floor', [0, -0.5, 0], [40, 1, 20]), mesh())
  world.addEntity(box('platform', [2, height / 2, 0], [2, height, 4]), mesh())
  world.addEntity({
    id: 'actor', bodyType: 'kinematic', position: [0, 0.92, 0],
    shape: { type: 'capsule', radius: 0.3, height: 1.8 },
    characterController: { maxStepHeight: 0.3, verticalMotion: { jumpSpeed: 5, climbHeight: 0.9, automaticClimb } },
  }, mesh())
  for (let i = 0; i < 10; i++) world.step(dt)
  return world
}
function advance(world: PhysicsWorld, speed: number, jump = false) {
  const p = world.getBody('actor')!.translation()
  world.setNextKinematicPose('actor', p.x + speed * dt, p.y, p.z, [0, 0, 0])
  world.setCharacterMotion('actor', { jump, crouch: false })
  world.step(dt)
  return world.getBody('actor')!.translation()
}

describe('automatic character steps and jumping', () => {
  it.each([1.8, 5.04, 12])('steps onto and off a reachable platform at %s m/s without Up', speed => {
    const world = setup(0.65)
    try {
      let peak = 0
      let end = world.getBody('actor')!.translation()
      for (let i = 0; i < Math.ceil(5 / speed / dt); i++) {
        end = advance(world, speed)
        peak = Math.max(peak, end.y)
      }
      expect(end.x).toBeGreaterThan(4)
      expect(peak).toBeGreaterThan(1.5)
      for (let i = 0; i < 60; i++) world.step(dt)
      expect(world.getBody('actor')!.translation().y).toBeCloseTo(0.9, 1)
    } finally { world.dispose() }
  })

  it.each([1.8, 5.04])('jumps immediately toward a ledge at %s m/s', speed => {
    const world = setup(0.65)
    try {
      for (let i = 0; i < 120 && world.getBody('actor')!.translation().x < 0.55; i++) advance(world, speed)
      const start = world.getBody('actor')!.translation().y
      const next = advance(world, speed, true)
      expect(next.y).toBeGreaterThan(start + 0.04)
      expect(world.getCharacterMotionState('actor')!.verticalVelocity).toBeGreaterThan(4)
    } finally { world.dispose() }
  })

  it('does not automatically climb beyond the configured height', () => {
    const world = setup(1.4)
    try {
      for (let i = 0; i < 120; i++) advance(world, 5.04)
      expect(world.getBody('actor')!.translation().x).toBeLessThan(1)
    } finally { world.dispose() }
  })

  it('delays the legacy jump at an unclimbable ledge and resets the delay when Up is released', () => {
    const world = setup(1.4, false)
    try {
      for (let i = 0; i < 120; i++) advance(world, 1.8)
      const start = world.getBody('actor')!.translation()
      expect(start.x).toBeGreaterThan(0.5)
      expect(start.x).toBeLessThan(1)

      const expectWaiting = () => {
        expect(world.getCharacterMotionState('actor')!.grounded).toBe(true)
        expect(world.getCharacterMotionState('actor')!.verticalVelocity).toBe(0)
        expect(world.getBody('actor')!.translation().y).toBeCloseTo(start.y, 3)
      }
      for (let i = 0; i < 5; i++) {
        advance(world, 1.8, true)
        expectWaiting()
      }
      advance(world, 1.8)
      expectWaiting()
      for (let i = 0; i < 9; i++) {
        advance(world, 1.8, true)
        expectWaiting()
      }
      for (let i = 0; i < 2; i++) advance(world, 1.8, true)
      expect(world.getCharacterMotionState('actor')!.grounded).toBe(false)
      expect(world.getCharacterMotionState('actor')!.verticalVelocity).toBeGreaterThan(4)
      expect(world.getBody('actor')!.translation().y).toBeGreaterThan(start.y + 0.04)
    } finally { world.dispose() }
  })

  it('jumps immediately at the same unclimbable ledge with automatic climbing', () => {
    const world = setup(1.4)
    try {
      for (let i = 0; i < 120; i++) advance(world, 1.8)
      const start = world.getBody('actor')!.translation()
      expect(start.x).toBeGreaterThan(0.5)
      expect(start.x).toBeLessThan(1)
      const next = advance(world, 1.8, true)
      expect(world.getCharacterMotionState('actor')!.grounded).toBe(false)
      expect(world.getCharacterMotionState('actor')!.verticalVelocity).toBeGreaterThan(4)
      expect(next.y).toBeGreaterThan(start.y + 0.04)
    } finally { world.dispose() }
  })

  it('preserves the existing opt-in climb behavior when automatic climbing is disabled', () => {
    const world = setup(0.65, false)
    try {
      for (let i = 0; i < 100; i++) advance(world, 1.8)
      expect(world.getBody('actor')!.translation().x).toBeLessThan(1)
    } finally { world.dispose() }
  })
})
