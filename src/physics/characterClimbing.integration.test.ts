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
function strafe(world: PhysicsWorld, speed: number, jump = false) {
  const p = world.getBody('actor')!.translation()
  world.setNextKinematicPose('actor', p.x + speed * dt, p.y, p.z, [0, 0, 0])
  world.setCharacterMotion('actor', { jump, crouch: false })
  world.step(dt)
  return world.getCharacterMotionState('actor')!
}

describe('opt-in character traversal', () => {
  it('catches and climbs a thin parapet after a high jump', () => {
    const world = new PhysicsWorld([0, -60, 0])
    try {
      world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
      world.addEntity(box('parapet', [0, 1.2, -1.25], [5, 2.4, 0.5]), mesh())
      world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 0.94, -0.45],
        shape: { type: 'capsule', radius: 0.28, height: 1.85 },
        characterController: { maxStepHeight: 0.45, verticalMotion: { jumpSpeed: 14, traversal: true,
          ledgeGrab: { shoulderHeightRatio: 0.7784, armLengthRatio: 0.2791 } } } }, mesh())
      for (let i = 0; i < 10; i++) world.step(dt)
      tick(world, true, false, 1.8)
      let caught = false
      for (let i = 0; i < 90; i++) {
        if (tick(world, false, false, 1.8).mantle?.phase === 'hang') { caught = true; break }
      }
      expect(caught).toBe(true)
      expect(tick(world, true).mantle?.phase).toBe('climb')
      for (let i = 0; i < 90; i++) world.step(dt)
      expect(world.getCharacterMotionState('actor')!.grounded).toBe(true)
      expect(world.getBody('actor')!.translation().y).toBeGreaterThan(3.2)
    } finally { world.dispose() }
  })

  it('turns to catch a reachable overhead lip behind the player', () => {
    const world = new PhysicsWorld([0, -60, 0])
    try {
      world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
      world.addEntity(box('rear-parapet', [0, 1.2, 0.7], [5, 2.4, 0.5]), mesh())
      world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 0.94, 0],
        shape: { type: 'capsule', radius: 0.28, height: 1.85 },
        characterController: { maxStepHeight: 0.45, verticalMotion: { jumpSpeed: 14, traversal: true,
          ledgeGrab: { shoulderHeightRatio: 0.7784, armLengthRatio: 0.2791 } } } }, mesh())
      for (let i = 0; i < 10; i++) world.step(dt)
      tick(world, true)
      let caught = false
      for (let i = 0; i < 60; i++) {
        if (tick(world).mantle?.phase === 'hang') { caught = true; break }
      }
      expect(caught).toBe(true)
      expect(Math.abs(world.getBody('actor')!.rotation().y)).toBeGreaterThan(0.99)
      expect(tick(world, true).mantle?.phase).toBe('climb')
      for (let i = 0; i < 90; i++) world.step(dt)
      expect(world.getCharacterMotionState('actor')!.grounded).toBe(true)
      expect(world.getBody('actor')!.translation().y).toBeGreaterThan(3.2)
    } finally { world.dispose() }
  })

  it('shimmies along a supported ledge and stops at its end', () => {
    const world = setup()
    try {
      hang(world)
      const start = world.getBody('actor')!.translation().x
      for (let i = 0; i < 180; i++) expect(strafe(world, 1.8).mantle?.phase).toBe('hang')
      const end = world.getBody('actor')!.translation().x
      expect(end).toBeGreaterThan(start + 1.4)
      expect(end).toBeLessThan(2)
      expect(Math.abs(world.getCharacterMotionState('actor')!.mantle?.shimmy ?? 0)).toBeGreaterThan(1.4)
      expect(strafe(world, 0, true).mantle?.phase).toBe('climb')
      for (let i = 0; i < 90; i++) world.step(dt)
      expect(world.getBody('actor')!.translation().x).toBeGreaterThan(1.3)
      expect(world.getBody('actor')!.translation().y).toBeGreaterThan(3.2)
    } finally { world.dispose() }
  })

  it('finishes the active grip transfer after releasing strafe', () => {
    const world = setup()
    try {
      hang(world)
      for (let i = 0; i < 8; i++) strafe(world, 1.8)
      const before = world.getCharacterMotionState('actor')!.mantle!
      const distance = before.shimmy!
      const initial = { ...before.handTargets!.right }
      for (let i = 0; i < 8; i++) strafe(world, 0)
      const after = world.getCharacterMotionState('actor')!.mantle!
      expect(after.shimmy).toBeCloseTo(distance, 5)
      expect(after.handTargets!.right).not.toEqual(initial)
      const settled = { ...after.handTargets!.right }
      for (let i = 0; i < 8; i++) strafe(world, 0)
      expect(world.getCharacterMotionState('actor')!.mantle!.handTargets!.right).toEqual(settled)
    } finally { world.dispose() }
  })

  it('shimmies across adjacent stair treads in both directions and stops at a gap', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
      world.addEntity(box('middle', [0, 1.2, -2.5], [1, 2.4, 3]), mesh())
      for (const i of [-2, -1, 1, 2, 3, 4]) {
        const height = 2.4 + i * 0.25
        world.addEntity(box('tread' + i, [Math.sign(i) * (0.25 + Math.abs(i) * 0.5), height / 2, -2.5], [0.5, height, 3]), mesh())
      }
      world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 0.94, -0.45],
        shape: { type: 'capsule', radius: 0.28, height: 1.85 },
        characterController: { maxStepHeight: 0.45, verticalMotion: { jumpSpeed: 5, traversal: true,
          ledgeGrab: { shoulderHeightRatio: 0.7784, armLengthRatio: 0.2791 } } } }, mesh())
      for (let i = 0; i < 10; i++) world.step(dt)
      hang(world)
      const startY = world.getBody('actor')!.translation().y
      const checkGrips = (speed: number) => {
        const motion = strafe(world, speed).mantle!
        expect(motion.phase).toBe('hang')
        if (motion.handTargets) {
          const onTread = (y: number) => Math.abs((y - 2.4) / 0.25 - Math.round((y - 2.4) / 0.25)) < 0.001
          expect(onTread(motion.handTargets.left.y) || onTread(motion.handTargets.right.y)).toBe(true)
          const highest = Math.max(motion.handTargets.left.y, motion.handTargets.right.y)
          expect(highest - world.getBody('actor')!.translation().y).toBeLessThan(0.90)
        }
      }
      for (let i = 0; i < 130; i++) checkGrips(1.5)
      const high = world.getBody('actor')!.translation()
      expect(high.x).toBeGreaterThan(1.5)
      expect(high.y).toBeGreaterThan(startY + 0.65)
      for (let i = 0; i < 150; i++) checkGrips(-1.5)
      const low = world.getBody('actor')!.translation()
      expect(low.x).toBeLessThan(-0.65)
      expect(low.y).toBeLessThan(high.y - 0.8)
      expect(low.x).toBeGreaterThan(-1.5)
    } finally { world.dispose() }
  })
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
  // A wall-mounted sensor ladder with its rungs on the +z face, plus optional
  // decks beside it. Width 1 m, so a sideways exit starts 0.52 m off the centre.
  function ladderWorld(verticalMotion: object, decks: { position: [number, number, number]; size: [number, number, number] }[] = []) {
    const world = new PhysicsWorld([0, -9.81, 0])
    world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
    world.addEntity({ ...box('ladder', [0, 1.2, -0.8], [1, 2.4, 0.12]), ladder: true, colliderSensor: true }, mesh())
    for (const [i, deck] of decks.entries()) world.addEntity(box('deck' + i, deck.position, deck.size), mesh())
    world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 0.94, -0.2],
      shape: { type: 'capsule', radius: 0.28, height: 1.85 },
      characterController: { maxStepHeight: 0.45, verticalMotion } }, mesh())
    for (let i = 0; i < 10; i++) world.step(dt)
    return world
  }
  const feet = (world: PhysicsWorld) => world.getBody('actor')!.translation().y - 0.925
  function climb(world: PhysicsWorld, goal: number) {
    tick(world, false, false, 1.8)
    for (let i = 0; i < 120; i++) {
      if (feet(world) >= goal) return
      tick(world, true)
    }
    throw new Error('Character did not climb to ' + goal)
  }
  // A sideways pose target is the only lateral request a ladder receives.
  function sideways(world: PhysicsWorld, speed: number) {
    const p = world.getBody('actor')!.translation()
    world.setNextKinematicPose('actor', p.x + speed * dt, p.y, p.z, [0, 0, 0])
    world.setCharacterMotion('actor', { jump: false, crouch: false })
    world.step(dt)
    return world.getCharacterMotionState('actor')!
  }
  function exit(world: PhysicsWorld, speed: number, frames = 60) {
    for (let i = 0; i < frames; i++) {
      if (sideways(world, speed).ladderPhase === undefined) return true
    }
    return false
  }

  it('steps off a ladder sideways onto a platform on its right', () => {
    const world = ladderWorld({ traversal: true }, [{ position: [2, 1.35, -0.46], size: [2.8, 0.3, 1.2] }])
    try {
      climb(world, 1.2)
      expect(world.getCharacterMotionState('actor')!.ladderPhase).toBeDefined()
      expect(exit(world, 1.8)).toBe(true)
      const motion = world.getCharacterMotionState('actor')!
      expect(motion.ladderPhase).toBeUndefined()
      expect(motion.grounded).toBe(true)
      expect(feet(world)).toBeCloseTo(1.5, 1)
      expect(world.getBody('actor')!.translation().x).toBeGreaterThan(0.6)
    } finally { world.dispose() }
  })

  it('steps off a ladder sideways onto a platform on its left', () => {
    const world = ladderWorld({ traversal: true }, [{ position: [-2, 1.35, -0.46], size: [2.8, 0.3, 1.2] }])
    try {
      climb(world, 1.2)
      expect(exit(world, -1.8)).toBe(true)
      const motion = world.getCharacterMotionState('actor')!
      expect(motion.grounded).toBe(true)
      expect(feet(world)).toBeCloseTo(1.5, 1)
      expect(world.getBody('actor')!.translation().x).toBeLessThan(-0.6)
    } finally { world.dispose() }
  })

  it('keeps the attachment when nothing is beside the ladder', () => {
    const world = ladderWorld({ traversal: true })
    try {
      climb(world, 1.2)
      const before = world.getBody('actor')!.translation()
      expect(exit(world, 1.8)).toBe(false)
      const after = world.getBody('actor')!.translation()
      expect(world.getCharacterMotionState('actor')!.ladderPhase).toBeDefined()
      expect(after.x).toBeCloseTo(before.x, 2)
      expect(after.y).toBeCloseTo(before.y, 2)
    } finally { world.dispose() }
  })

  it('keeps the attachment when the only surface beside the ladder is blocked', () => {
    // The deck is at step height, but a canopy above it leaves no room to stand:
    // a blocked probe must not let go of the ladder.
    const world = ladderWorld({ traversal: true }, [
      { position: [2, 1.35, -0.46], size: [2.8, 0.3, 1.2] },
      { position: [1.25, 2.45, -0.46], size: [1.3, 0.6, 1.2] },
    ])
    try {
      climb(world, 1.2)
      const before = world.getBody('actor')!.translation()
      expect(exit(world, 1.8)).toBe(false)
      expect(world.getCharacterMotionState('actor')!.ladderPhase).toBeDefined()
      expect(world.getBody('actor')!.translation().x).toBeCloseTo(before.x, 2)
      expect(feet(world)).toBeCloseTo(before.y - 0.925, 2)
    } finally { world.dispose() }
  })

  it('jumps across onto a top above the step envelope', () => {
    const world = ladderWorld({ traversal: true, jumpSpeed: 5 }, [{ position: [2, 2.05, -0.46], size: [2.8, 0.3, 1.2] }])
    try {
      climb(world, 1.2)
      expect(exit(world, 1.8)).toBe(true)
      for (let i = 0; i < 120 && !world.getCharacterMotionState('actor')!.grounded; i++) sideways(world, 1.8)
      const motion = world.getCharacterMotionState('actor')!
      expect(motion.grounded).toBe(true)
      expect(feet(world)).toBeCloseTo(2.2, 1)
      expect(world.getBody('actor')!.translation().x).toBeGreaterThan(0.6)
    } finally { world.dispose() }
  })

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
      tick(world, false, false, 1.8)
      for (let i = 0; i < 30; i++) tick(world, true)
      const raised = world.getBody('actor')!.translation().y
      expect(raised).toBeGreaterThan(1.6)
      expect(world.getCharacterMotionState('actor')?.ladderPhase).toBeDefined()
      for (let i = 0; i < 10; i++) tick(world, false, true)
      expect(world.getBody('actor')!.translation().y).toBeLessThan(raised - 0.2)
      for (let i = 0; i < 120; i++) tick(world, true)
      expect(world.getBody('actor')!.translation().y).toBeGreaterThan(3.2)
      expect(world.getBody('actor')!.translation().z).toBeLessThan(-1.1)
      expect(world.getCharacterMotionState('actor')?.ladderPhase).toBeUndefined()
      tick(world, false, false, -1.8)
      for (let i = 0; i < 110; i++) tick(world, false, true)
      expect(world.getBody('actor')!.translation().y).toBeLessThan(2.2)
      expect(tick(world, true).mantle).toBeUndefined()
    } finally { world.dispose() }
  })
})
