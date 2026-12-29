import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { Entity } from '@/types/world'
import { initRapier, PhysicsWorld } from './rapierPhysics'

beforeAll(async () => { await initRapier() })

const dt = 1 / 60
const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
const floor: Entity = {
  id: 'floor', bodyType: 'static', position: [0, -0.5, 0],
  shape: { type: 'box', width: 40, height: 1, depth: 40 },
}
const actor: Entity = {
  id: 'actor', bodyType: 'kinematic', position: [0, 0.92, 0],
  shape: { type: 'capsule', radius: 0.3, height: 1.8 },
  characterController: { verticalMotion: { jumpSpeed: 5 } },
}

function jumpWithAirInput(input: 'none' | 'stop' | 'reverse' | 'sideways', spin = false) {
  const world = new PhysicsWorld([0, -9.81, 0])
  try {
    world.addEntity(floor, mesh())
    world.addEntity(actor, mesh())
    for (let i = 0; i < 10; i++) world.step(dt)
    expect(world.isCharacterGrounded('actor')).toBe(true)
    for (let i = 0; i < 10; i++) {
      const p = world.getBody('actor')!.translation()
      world.setNextKinematicPose('actor', p.x + 0.04, p.y, p.z + (spin ? 0.02 : 0), [0, spin && i === 9 ? 0.03 : 0, 0])
      world.setCharacterMotion('actor', { jump: i === 9, crouch: false })
      world.step(dt)
    }
    expect(world.getCharacterMotionState('actor')?.airborne).toBe(true)
    for (let i = 0; i < 15; i++) {
      const p = world.getBody('actor')!.translation()
      if (input === 'stop') world.setNextKinematicPose('actor', p.x, p.y, p.z, [0, 1, 0])
      if (input === 'reverse') world.setNextKinematicPose('actor', p.x - 0.04, p.y, p.z, [0, -1, 0])
      if (input === 'sideways') world.setNextKinematicPose('actor', p.x, p.y, p.z + 0.04, [0, 2, 0])
      world.setCharacterMotion('actor', { jump: false, crouch: false })
      world.step(dt)
    }
    const body = world.getBody('actor')!
    expect(world.getCharacterMotionState('actor')?.airborne).toBe(true)
    const p = body.translation()
    const q = body.rotation()
    return { position: [p.x, p.y, p.z], rotation: [q.x, q.y, q.z, q.w] }
  } finally { world.dispose() }
}

describe('airborne character controls', () => {
  it('carries takeoff momentum and ignores stopping, reversing, strafing and turning until landing', () => {
    const baseline = jumpWithAirInput('none')
    expect(baseline.position[0]!).toBeGreaterThan(0.7)
    for (const input of ['stop', 'reverse', 'sideways'] as const) {
      const actual = jumpWithAirInput(input)
      actual.position.forEach((value, i) => expect(value).toBeCloseTo(baseline.position[i]!, 4))
      actual.rotation.forEach((value, i) => expect(value).toBeCloseTo(baseline.rotation[i]!, 4))
    }
  })

  it.each([false, true])('carries the last grounded turn into a jump after releasing the turn key (pose command %s)', (sendPose) => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      world.addEntity(floor, mesh())
      world.addEntity(actor, mesh())
      for (let i = 0; i < 10; i++) world.step(dt)
      const p = world.getBody('actor')!.translation()
      world.setNextKinematicPose('actor', p.x, p.y, p.z, [0, 0.03, 0])
      world.step(dt)
      if (sendPose) {
        const body = world.getBody('actor')!
        const at = body.translation()
        const q = body.rotation()
        world.setNextKinematicPose('actor', at.x, at.y, at.z, [0, 2 * Math.atan2(q.y, q.w), 0])
      }
      world.setCharacterMotion('actor', { jump: true, crouch: false })
      world.step(dt)
      expect(world.getCharacterMotionState('actor')?.airborne).toBe(true)
      for (let i = 0; i < 10; i++) world.step(dt)
      const q = world.getBody('actor')!.rotation()
      const yaw = 2 * Math.atan2(q.y, q.w)
      expect(yaw).toBeGreaterThan(0.3)
      for (let i = 0; i < 120; i++) world.step(dt)
      expect(world.isCharacterGrounded('actor')).toBe(true)
      const landed = world.getBody('actor')!.rotation()
      const landedYaw = 2 * Math.atan2(landed.y, landed.w)
      for (let i = 0; i < 10; i++) world.step(dt)
      const idle = world.getBody('actor')!.rotation()
      expect(2 * Math.atan2(idle.y, idle.w)).toBeCloseTo(landedYaw, 4)
      const at = world.getBody('actor')!.translation()
      world.setNextKinematicPose('actor', at.x, at.y, at.z, [0, 1, 0])
      world.step(dt)
      const turned = world.getBody('actor')!.rotation()
      expect(2 * Math.atan2(turned.y, turned.w)).toBeCloseTo(1, 4)
    } finally { world.dispose() }
  })

  it('stops angular motion after a supported idle pose before jumping', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      world.addEntity(floor, mesh())
      world.addEntity(actor, mesh())
      for (let i = 0; i < 10; i++) world.step(dt)
      const body = world.getBody('actor')!
      const start = body.translation()
      world.setNextKinematicPose('actor', start.x, start.y, start.z, [0, 0.03, 0])
      world.step(dt)
      const at = body.translation()
      const q = body.rotation()
      const yaw = 2 * Math.atan2(q.y, q.w)
      world.setNextKinematicPose('actor', at.x, at.y, at.z, [0, yaw, 0])
      world.step(dt)
      world.setCharacterMotion('actor', { jump: true, crouch: false })
      world.step(dt)
      for (let i = 0; i < 10; i++) world.step(dt)
      const airborne = body.rotation()
      expect(2 * Math.atan2(airborne.y, airborne.w)).toBeCloseTo(yaw, 4)
    } finally { world.dispose() }
  })

  it('keeps diagonal world-space momentum while spinning in flight', () => {
    const baseline = jumpWithAirInput('none', true)
    expect(baseline.position[0]!).toBeGreaterThan(0.9)
    expect(baseline.position[2]!).toBeGreaterThan(0.45)
    expect(Math.abs(baseline.rotation[1]!)).toBeGreaterThan(0.2)
    for (const input of ['stop', 'reverse', 'sideways'] as const) {
      const actual = jumpWithAirInput(input, true)
      actual.position.forEach((value, i) => expect(value).toBeCloseTo(baseline.position[i]!, 4))
      actual.rotation.forEach((value, i) => expect(value).toBeCloseTo(baseline.rotation[i]!, 4))
    }
  })
})
