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
function setup(height = 1.2, mantleHeight = 1.65, depth = 2, armLengthRatio?: number, jumpSpeed = 5, startZ = -0.45) {
  const world = new PhysicsWorld([0, -9.81, 0])
  world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
  world.addEntity(box('ledge', [0, height / 2, -1 - depth / 2], [4, height, depth]), mesh())
  world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 0.94, startZ],
    shape: { type: 'capsule', radius: 0.28, height: 1.85 }, characterController: {
      maxStepHeight: 0.45, verticalMotion: { jumpSpeed, climbHeight: 0.85, automaticClimb: true,
        ...(armLengthRatio === undefined ? { mantleHeight } : { ledgeGrab: { shoulderHeightRatio: 0.7784, armLengthRatio } }) },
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

describe('airborne ledge grabs', () => {
  it('plans a ledge at takeoff and catches it after travelling toward it', () => {
    const world = setup(2.4, 0, 3, 0.2791, 5, 0.1)
    try {
      expect(tick(world, true, 5.04).mantle).toBeUndefined()
      let caught = false
      for (let i = 0; i < 80; i++) {
        if (tick(world, false, 5.04).mantle) { caught = true; break }
      }
      expect(caught).toBe(true)
    } finally { world.dispose() }
  })

  it('catches an opposite ledge that becomes available after takeoff', () => {
    const world = setup(4.5, 0, 3, 0.2791)
    try {
      world.removeEntity('ledge')
      world.step(dt)
      tick(world, true, 1.8)
      world.addEntity(box('new-ledge', [0, 1.2, -2.2], [4, 2.4, 2]), mesh())
      let caught = false
      for (let i = 0; i < 100; i++) {
        if (tick(world, false, 1.8).mantle) { caught = true; break }
      }
      expect(caught).toBe(true)
    } finally { world.dispose() }
  })

  it('finds the far edge when forward movement begins after takeoff', () => {
    const world = setup(2.4, 0, 3, 0.2791, 5, 1)
    try {
      expect(tick(world, true).mantle).toBeUndefined()
      for (let i = 0; i < 5; i++) tick(world)
      let caught = false
      for (let i = 0; i < 50; i++) {
        if (tick(world, false, 12).mantle) { caught = true; break }
      }
      expect(caught).toBe(true)
    } finally { world.dispose() }
  })

  it('catches a lip crossed between physics samples during a fast jump', () => {
    const world = setup(8.5, 0, 3, 0.2791, 25)
    try {
      for (let i = 0; i < 7; i++) tick(world, false, 1.8)
      world.setCharacterMotion('actor', { jump: true, crouch: false })
      world.step(0.2)
      expect(world.getCharacterMotionState('actor')!.mantle).toBeUndefined()
      world.setCharacterMotion('actor', { jump: false, crouch: false })
      world.step(0.2)
      expect(world.getCharacterMotionState('actor')!.mantle?.phase).toBeDefined()
    } finally { world.dispose() }
  })

  it('jumps to a higher ledge, hangs automatically and pulls up', () => {
    const world = setup(2.4, 0, 3, 0.2791)
    try {
      const first = tick(world, true, 1.8)
      expect(first.verticalVelocity).toBeGreaterThan(4)
      expect(first.mantle).toBeUndefined()
      const phases = new Set<string>()
      let handY: number | undefined
      let hangY: number | undefined, hangFrames = 0
      for (let i = 0; i < 120; i++) {
        const state = tick(world, false, i < 25 ? 1.8 : 0)
        if (state.mantle?.phase) {
          phases.add(state.mantle.phase)
          handY ??= state.mantle.handTarget.y
          expect(state.mantle.handTarget.y).toBeCloseTo(handY, 5)
          if (state.mantle.phase === 'hang') {
            const y = world.getBody('actor')!.translation().y
            hangY ??= y
            expect(y).toBeCloseTo(hangY, 5)
            hangFrames++
          }
        }
      }
      expect([...phases]).toEqual(['catch', 'hang', 'climb'])
      expect(hangFrames).toBeGreaterThanOrEqual(18)
      expect(world.getBody('actor')!.translation().y).toBeGreaterThan(3.2)
      expect(world.getCharacterMotionState('actor')!.grounded).toBe(true)
    } finally { world.dispose() }
  })

  it('does not grab without a jump or beyond the arm reach', () => {
    for (const [height, jump] of [[2.4, false], [4.5, true]] as const) {
      const world = setup(height, 0, 3, 0.2791)
      try {
        for (let i = 0; i < 100; i++) expect(tick(world, jump && i === 0, 1.8).mantle).toBeUndefined()
      } finally { world.dispose() }
    }
  })

  it('uses the configured arm length to determine whether a ledge can be caught', () => {
    const short = setup(2.25, 0, 3, 0.08)
    const long = setup(2.25, 0, 3, 0.5)
    try {
      for (let i = 0; i < 7; i++) { tick(short, false, 1.8); tick(long, false, 1.8) }
      expect(tick(short, true).mantle).toBeUndefined()
      expect(tick(long, true).mantle?.phase).toBe('catch')
    } finally { short.dispose(); long.dispose() }
  })

  it('releases the ledge when the player pulls away while hanging', () => {
    const world = setup(2.4, 0, 3, 0.2791)
    try {
      tick(world, true, 1.8)
      let hanging = false
      for (let i = 0; i < 80; i++) {
        if (tick(world, false, 1.8).mantle?.phase === 'hang') { hanging = true; break }
      }
      expect(hanging).toBe(true)
      expect(tick(world, false, -2).mantle).toBeUndefined()
      for (let i = 0; i < 120; i++) tick(world)
      expect(world.getCharacterMotionState('actor')!.grounded).toBe(true)
    } finally { world.dispose() }
  })

  it('releases a disappearing ledge during the hang', () => {
    const world = setup(2.4, 0, 3, 0.2791)
    try {
      tick(world, true, 1.8)
      let hanging = false
      for (let i = 0; i < 80; i++) {
        if (tick(world, false, 1.8).mantle?.phase === 'hang') { hanging = true; break }
      }
      expect(hanging).toBe(true)
      world.removeEntity('ledge')
      expect(tick(world).mantle).toBeUndefined()
      for (let i = 0; i < 120; i++) tick(world)
      expect(world.getCharacterMotionState('actor')!.grounded).toBe(true)
    } finally { world.dispose() }
  })
})
