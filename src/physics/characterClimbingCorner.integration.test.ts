import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { Entity } from '@/types/world'
import { CORNER_HEIGHT_TOLERANCE } from './characterMantle'
import { initRapier, PhysicsWorld } from './rapierPhysics'

beforeAll(async () => { await initRapier() })
const dt = 1 / 60
const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
const box = (id: string, position: [number, number, number], size: [number, number, number]): Entity => ({
  id, bodyType: 'static', position, shape: { type: 'box', width: size[0], height: size[1], depth: size[2] },
})

/** Ledge 4 m wide, 3 m deep, top at 2.4: its north-east corner is a real outside corner. */
function setup(options: { corner: boolean; step?: number; buttress?: boolean }) {
  const world = new PhysicsWorld([0, -9.81, 0])
  world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 20]), mesh())
  world.addEntity(box('ledge', [0, 1.2, -2.5], [4, 2.4, 3]), mesh())
  // A raised lip along the east edge: a perpendicular lip that is a step up.
  if (options.step) world.addEntity(box('rim', [1.9, 2.4 + options.step / 2, -2.5], [0.2, options.step, 3]), mesh())
  // A taller buttress flush against the east face: the lip simply ends.
  if (options.buttress) world.addEntity(box('buttress', [3, 2.2, -3.5], [2, 4.4, 5]), mesh())
  const verticalMotion = { jumpSpeed: 5, traversal: true,
    ...(options.corner ? { cornerTransfer: true } : {}),
    ledgeGrab: { shoulderHeightRatio: 0.7784, armLengthRatio: 0.2791 } }
  world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 0.94, -0.45],
    shape: { type: 'capsule', radius: 0.28, height: 1.85 },
    characterController: { maxStepHeight: 0.45, verticalMotion } }, mesh())
  for (let i = 0; i < 10; i++) world.step(dt)
  return world
}
const pose = (world: PhysicsWorld) => world.getBody('actor')!.translation()
const yawOf = (world: PhysicsWorld) => {
  const q = world.getBody('actor')!.rotation()
  const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
  return Math.atan2(-fx, -fz)
}
function tick(world: PhysicsWorld, move: { x: number; z: number } = { x: 0, z: 0 }, crouch = false) {
  const p = pose(world)
  world.setNextKinematicPose('actor', p.x + move.x, p.y, p.z + move.z, [0, 0, 0])
  world.setCharacterMotion('actor', { jump: false, crouch })
  world.step(dt)
  return world.getCharacterMotionState('actor')!
}
function hang(world: PhysicsWorld) {
  const p = pose(world)
  world.setNextKinematicPose('actor', p.x, p.y, p.z - 1.8 * dt, [0, 0, 0])
  world.setCharacterMotion('actor', { jump: true, crouch: false })
  world.step(dt)
  for (let i = 0; i < 90; i++) {
    const next = pose(world)
    // Approach the north face of the ledge (z -1) while the jump carries the body.
    world.setNextKinematicPose('actor', next.x, next.y, next.z - 1.8 * dt, [0, 0, 0])
    world.setCharacterMotion('actor', { jump: false, crouch: false })
    world.step(dt)
    if (world.getCharacterMotionState('actor')!.mantle?.phase === 'hang') return
  }
  throw new Error('Character did not catch the ledge')
}
/** Hold the current lateral direction of the hang, as a player would. */
function shimmy(world: PhysicsWorld, speed: number) {
  const q = world.getBody('actor')!.rotation()
  const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
  // Lateral axis of the held lip: perpendicular to the facing, on the right-hand side.
  const rx = -fz, rz = fx
  return tick(world, { x: rx * speed * dt, z: rz * speed * dt })
}

describe('opt-in hang corner transfer', () => {
  it('keeps the hang across a right-angle corner and turns the body by 90 degrees', () => {
    const world = setup({ corner: true })
    try {
      hang(world)
      const start = pose(world)
      const yawStart = yawOf(world)
      const frames: { yaw: number; position: ReturnType<typeof pose>; right: { x: number; y: number; z: number } }[] = []
      let turned = 0
      // Stop as soon as the quarter turn lands: the next corner is ~3 m further on.
      for (let i = 0; i < 200 && turned < Math.PI / 2 - 0.005; i++) {
        const motion = shimmy(world, 1.8)
        expect(motion.mantle?.phase, 'frame ' + i).toBe('hang')
        expect(motion.grounded).toBe(false)
        frames.push({ yaw: yawOf(world), position: { ...pose(world) },
          right: { ...motion.mantle!.handTargets!.right } })
        turned = yawOf(world) - yawStart
      }
      for (let i = 0; i < 10; i++) {
        const motion = shimmy(world, 1.8)
        expect(motion.mantle?.phase).toBe('hang')
        frames.push({ yaw: yawOf(world), position: { ...pose(world) },
          right: { ...motion.mantle!.handTargets!.right } })
      }
      turned = yawOf(world) - yawStart
      // Right angle around the corner, and no more than one small step per frame.
      expect(turned).toBeGreaterThan(Math.PI / 2 - 0.06)
      expect(turned).toBeLessThan(Math.PI / 2 + 0.06)
      let yawStep = 0, positionStep = 0, stepAt = -1
      for (let i = 1; i < frames.length; i++) {
        yawStep = Math.max(yawStep, Math.abs(frames[i]!.yaw - frames[i - 1]!.yaw))
        const step = Math.hypot(
          frames[i]!.position.x - frames[i - 1]!.position.x,
          frames[i]!.position.y - frames[i - 1]!.position.y,
          frames[i]!.position.z - frames[i - 1]!.position.z)
        if (step > positionStep) { positionStep = step; stepAt = i }
      }
      // 27 frames of turn: a snap would be one frame with ~1.57 rad.
      expect(yawStep).toBeLessThan(0.15)
      expect(positionStep, 'largest body step at frame ' + stepAt + ' of ' + frames.length +
        ' ' + JSON.stringify(frames.slice(Math.max(0, stepAt - 2), stepAt + 1))).toBeLessThan(0.05)
      // Never falls while turning: the body keeps its height through the corner.
      const turnStart = frames.findIndex(frame => Math.abs(frame.yaw - yawStart) > 1e-6)
      const yAtTurn = frames[turnStart - 1]!.position.y
      for (const frame of frames.slice(turnStart)) {
        expect(Math.abs(frame.position.y - yAtTurn)).toBeLessThan(0.05)
      }
      expect(start.y).toBeLessThan(yAtTurn + 0.05)
      // The lead hand plants on the corner before the body has turned 20 degrees.
      const early = frames.find(frame => frame.yaw - yawStart > 0.35)!
      expect(Math.hypot(early.right.x - 2, early.right.z - -1)).toBeLessThan(0.25)
      // Ends hanging off the new (east) face, hands on that lip.
      const end = frames.at(-1)!
      expect(end.position.x).toBeGreaterThan(2)
      expect(end.position.z).toBeLessThan(-1)
      // Let the last grip settle, then both palms hold the new lip.
      for (let i = 0; i < 12; i++) expect(shimmy(world, 0).mantle?.phase).toBe('hang')
      const hands = world.getCharacterMotionState('actor')!.mantle!.handTargets!
      for (const palm of [hands.left, hands.right]) {
        expect(palm.x).toBeLessThan(2)
        expect(palm.z).toBeLessThan(-1)
        expect(Math.abs(palm.y - 2.4)).toBeLessThan(0.02)
      }
      expect(Math.abs(hands.left.z - hands.right.z)).toBeGreaterThan(0.3)
      // The shimmy keeps counting along the new lip.
      for (let i = 0; i < 40; i++) expect(shimmy(world, 1.8).mantle?.phase).toBe('hang')
      expect(Math.abs(world.getCharacterMotionState('actor')!.mantle?.shimmy ?? 0)).toBeGreaterThan(2)
    } finally { world.dispose() }
  })

  it('refuses a perpendicular lip that steps up beyond the tolerance', () => {
    const world = setup({ corner: true, step: 0.40 })
    try {
      expect(CORNER_HEIGHT_TOLERANCE).toBeLessThan(0.40)
      hang(world)
      const start = pose(world)
      const yawStart = yawOf(world)
      for (let i = 0; i < 150; i++) expect(shimmy(world, 1.8).mantle?.phase).toBe('hang')
      const stopped = { ...pose(world) }
      expect(stopped.x).toBeLessThan(1.9)
      expect(Math.abs(yawOf(world) - yawStart)).toBeLessThan(0.02)
      // Holding at the lip end: no drift, no invented grab.
      for (let i = 0; i < 60; i++) shimmy(world, 1.8)
      const held = pose(world)
      expect(Math.abs(held.x - stopped.x)).toBeLessThan(1e-6)
      expect(Math.abs(held.z - stopped.z)).toBeLessThan(1e-6)
      expect(Math.abs(held.y - start.y)).toBeLessThan(0.05)
      expect(yawOf(world)).toBeLessThan(0.02)
    } finally { world.dispose() }
  })

  it('transfers around a corner that steps up within the tolerance', () => {
    const world = setup({ corner: true, step: 0.10 })
    try {
      expect(CORNER_HEIGHT_TOLERANCE).toBeGreaterThan(0.10)
      hang(world)
      const yawStart = yawOf(world)
      let turned = 0
      for (let i = 0; i < 260 && turned < 1.5; i++) {
        expect(shimmy(world, 1.8).mantle?.phase, 'frame ' + i).toBe('hang')
        turned = yawOf(world) - yawStart
      }
      expect(turned).toBeGreaterThan(1.5)
      expect(pose(world).x).toBeGreaterThan(2)
    } finally { world.dispose() }
  })

  it('holds the last support at a lip end that runs into a buttress, and still drops on crouch', () => {
    const world = setup({ corner: true, buttress: true })
    try {
      hang(world)
      const yawStart = yawOf(world)
      for (let i = 0; i < 150; i++) expect(shimmy(world, 1.8).mantle?.phase).toBe('hang')
      const stopped = { ...pose(world) }
      for (let i = 0; i < 60; i++) shimmy(world, 1.8)
      const held = pose(world)
      expect(Math.abs(held.x - stopped.x)).toBeLessThan(1e-6)
      expect(Math.abs(held.z - stopped.z)).toBeLessThan(1e-6)
      expect(Math.abs(yawOf(world) - yawStart)).toBeLessThan(0.02)
      // A deliberate release still lets go.
      expect(tick(world, undefined, true).mantle).toBeUndefined()
      for (let i = 0; i < 20; i++) tick(world, undefined, true)
      expect(pose(world).y).toBeLessThan(held.y - 0.02)
    } finally { world.dispose() }
  })

  it('does not turn the corner without the opt-in flag', () => {
    const world = setup({ corner: false })
    try {
      hang(world)
      const yawStart = yawOf(world)
      for (let i = 0; i < 150; i++) expect(shimmy(world, 1.8).mantle?.phase).toBe('hang')
      const stopped = { ...pose(world) }
      expect(stopped.x).toBeLessThan(1.9)
      for (let i = 0; i < 40; i++) shimmy(world, 1.8)
      expect(Math.abs(yawOf(world) - yawStart)).toBeLessThan(1e-6)
      expect(Math.abs(pose(world).x - stopped.x)).toBeLessThan(1e-6)
    } finally { world.dispose() }
  })
})
