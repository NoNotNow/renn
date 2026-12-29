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
function setup(height = 1.2, mantleHeight = 1.65, depth = 2) {
  const world = new PhysicsWorld([0, -9.81, 0])
  world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
  world.addEntity(box('ledge', [0, height / 2, -1 - depth / 2], [4, height, depth]), mesh())
  world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 0.94, -0.45],
    shape: { type: 'capsule', radius: 0.28, height: 1.85 }, characterController: {
      maxStepHeight: 0.45, verticalMotion: { jumpSpeed: 5, climbHeight: 0.85, automaticClimb: true, mantleHeight },
    } }, mesh())
  for (let i = 0; i < 10; i++) world.step(dt)
  return world
}
function tick(world: PhysicsWorld, jump = false, speed = 0) {
  const p = world.getBody('actor')!.translation()
  world.setNextKinematicPose('actor', p.x, p.y, p.z - speed * dt, [0, 0, 0])
  world.setCharacterMotion('actor', { jump, crouch: false })
  world.step(dt)
  return world.getCharacterMotionState('actor')!
}

describe('hand-assisted character mantle', () => {
  it.each([0, 1.8, 5.04])('climbs a ledge from speed %s over time', speed => {
    const world = setup()
    try {
      for (let i = 0; i < 2; i++) tick(world, false, speed)
      const takeoff = world.getBody('actor')!.translation()
      let sawMantle = false, lastProgress = 0
      for (let i = 0; i < 90; i++) {
        const state = tick(world, i === 0)
        if (state.mantle) {
          sawMantle = true
          expect(state.mantle.progress).toBeGreaterThanOrEqual(lastProgress)
          lastProgress = state.mantle.progress
        }
        if (i === 0) expect(world.getBody('actor')!.translation().y - takeoff.y).toBeLessThan(0.03)
      }
      const end = world.getBody('actor')!.translation()
      expect(sawMantle).toBe(true)
      expect(end.y).toBeGreaterThan(2.1)
      expect(end.z).toBeLessThan(-1.2)
      expect(world.getCharacterMotionState('actor')!.grounded).toBe(true)
    } finally { world.dispose() }
  })

  it('jumps normally when the ledge is too high or mantling is disabled', () => {
    for (const [height, limit] of [[2.1, 1.65], [1.2, 0]]) {
      const world = setup(height!, limit!)
      try {
        const state = tick(world, true)
        expect(state.mantle).toBeUndefined()
        expect(state.verticalVelocity).toBeGreaterThan(4)
      } finally { world.dispose() }
    }
  })

  it('does not mantle through a ceiling or onto a narrow top', () => {
    const ceiling = setup()
    const narrow = setup(1.2, 1.65, 0.15)
    ceiling.addEntity(box('ceiling', [0, 2.7, -0.5], [5, 0.2, 5]), mesh())
    ceiling.step(dt)
    try {
      expect(tick(ceiling, true).mantle).toBeUndefined()
      expect(tick(narrow, true).mantle).toBeUndefined()
    } finally { ceiling.dispose(); narrow.dispose() }
  })

  it('drops back to gravity if the support disappears', () => {
    const world = setup()
    try {
      expect(tick(world, true).mantle).toBeDefined()
      world.removeEntity('ledge')
      expect(tick(world).mantle).toBeUndefined()
      for (let i = 0; i < 90; i++) tick(world)
      expect(world.getBody('actor')!.translation().y).toBeCloseTo(0.935, 1)
    } finally { world.dispose() }
  })

  it('lets the player pull away during a mantle', () => {
    const world = setup()
    try {
      expect(tick(world, true).mantle).toBeDefined()
      for (let i = 0; i < 10; i++) tick(world)
      expect(tick(world, false, -2).mantle).toBeUndefined()
      for (let i = 0; i < 90; i++) tick(world)
      expect(world.getCharacterMotionState('actor')!.grounded).toBe(true)
    } finally { world.dispose() }
  })

  it('stops if a new obstruction blocks the climb', () => {
    const world = setup()
    try {
      expect(tick(world, true).mantle).toBeDefined()
      world.addEntity(box('beam', [0, 2.15, -0.45], [3, 0.1, 0.5]), mesh())
      world.step(dt)
      let interrupted = false
      for (let i = 0; i < 30; i++) if (!tick(world).mantle) { interrupted = true; break }
      expect(interrupted).toBe(true)
      expect(world.getBody('actor')!.translation().y).toBeLessThan(1.3)
    } finally { world.dispose() }
  })
})
