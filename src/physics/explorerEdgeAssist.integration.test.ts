import { beforeAll, expect, it } from 'vitest'
import * as THREE from 'three'
import { EXPLORER, EXPLORER_TRAVERSAL } from '@/globalCharacters/explorer'
import { initRapier, PhysicsWorld } from './rapierPhysics'

beforeAll(async () => { await initRapier() })
const dt = 1 / 60

function course(traversal = true, lip = 1) {
  const world = new PhysicsWorld([0, -60, 0])
  const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  function platform(id: string, x: number, z: number, width: number, depth: number, top = 0) {
    world.addEntity({ id, bodyType: 'static', position: [x, top - 0.5, z],
      shape: { type: 'box', width, height: 1, depth } }, mesh())
  }
  platform('start', 0, 1 - lip, 1.4, 2)
  world.addEntity({ ...(traversal ? EXPLORER_TRAVERSAL : EXPLORER).entity, id: 'actor', position: [0, 0.95, 0] }, mesh())
  const body = world.getBody('actor')!
  const settle = () => { for (let i = 0; i < 10; i++) world.step(dt) }
  function step(speed: number, angle = 0, jump = false, explorerAssist = true, explorerDrive = true) {
    const p = body.translation()
    world.setNextKinematicPose('actor', p.x + Math.sin(angle) * speed * dt, p.y,
      p.z - Math.cos(angle) * speed * dt, [0, -angle, 0])
    world.setCharacterMotion('actor', { jump, crouch: false, standingJumpForward: explorerDrive, explorerAssist, explorerDrive })
    world.step(dt)
    return { ...body.translation(), grounded: world.isCharacterGrounded('actor') }
  }
  return { world, platform, settle, step }
}

it.each([1.8, 3.5])('stops at a drop at %s m/s even if held input accelerates, then allows a jump', speed => {
  const { world, settle, step } = course()
  try {
    settle()
    for (let i = 0; i < 60; i++) step(speed)
    for (let i = 0; i < 30; i++) step(8)
    const p = step(8)
    expect(p.grounded).toBe(true)
    expect(p.z).toBeGreaterThan(-1)
    expect(p.z).toBeLessThan(-0.65)
    step(8, 0, true)
    for (let i = 0; i < 25; i++) step(8)
    expect(step(8).y).toBeGreaterThan(1.1)
  } finally { world.dispose() }
})

it('guides a slightly diagonal walk up narrow stairs without stopping at each riser', () => {
  const { world, platform, settle, step } = course()
  try {
    for (let i = 0; i < 10; i++) platform('step' + i, 0, -1.4 - i * 0.8, 1.4, 0.8, (i + 1) * 0.22)
    settle()
    let p = step(1.8)
    for (let i = 0; i < 300; i++) p = step(1.8, 0.14)
    expect(p.z).toBeLessThan(-6.7)
    expect(p.y).toBeGreaterThan(2.4)
    expect(Math.abs(p.x)).toBeLessThan(0.6)
  } finally { world.dispose() }
})

it('guides a fast run along a narrow walkway without blocking a deliberate run off the end', () => {
  const { world, platform, settle, step } = course()
  try {
    platform('walkway', 0, -5, 1.4, 8)
    settle()
    let p = step(8)
    for (let i = 0; i < 56; i++) p = step(8, 0.12)
    expect(p.grounded).toBe(true)
    expect(p.z).toBeLessThan(-7)
    expect(Math.abs(p.x)).toBeLessThan(0.6)
    for (let i = 0; i < 20; i++) p = step(8)
    expect(p.grounded).toBe(false)
  } finally { world.dispose() }
})

it('aims a running takeoff a few degrees toward an offset landing across a gap', () => {
  const { world, platform, settle, step } = course()
  try {
    platform('landing', 0.55, -4.65, 0.94, 1.2)
    settle()
    for (let i = 0; i < 6; i++) step(8)
    let p = step(8, 0, true)
    for (let i = 0; i < 4 && p.grounded; i++) p = step(8)
    expect(p.grounded).toBe(false)
    for (let i = 0; i < 42 && !p.grounded; i++) p = step(8)
    expect(p.grounded).toBe(true)
    expect(Math.abs(p.x - 0.55)).toBeLessThan(0.19)
    expect(Math.abs(p.z + 4.65)).toBeLessThan(0.32)
  } finally { world.dispose() }
})

it('leaves slow movement unchanged without the Explorer opt-in', () => {
  const { world, settle, step } = course()
  try {
    settle()
    for (let i = 0; i < 50; i++) step(1.8, 0, false, false)
    expect(step(1.8, 0, false, false).grounded).toBe(false)
  } finally { world.dispose() }
})

it('does not redirect a running jump toward a platform far off the intended line', () => {
  const { world, platform, settle, step } = course()
  try {
    platform('landing', 1.65, -4.65, 1, 1.2)
    settle()
    for (let i = 0; i < 6; i++) step(8)
    step(8, 0, true)
    for (let i = 0; i < 20; i++) step(8)
    expect(step(8).x).toBeCloseTo(0, 3)
  } finally { world.dispose() }
})

it.each([1, 45])('lets a second walk press cross the lip after %i released frames', pause => {
  const { world, settle, step } = course()
  try {
    settle()
    for (let i = 0; i < 40; i++) step(1.8)
    const stop = step(1.8)
    expect(stop.grounded).toBe(true)
    for (let i = 0; i < pause; i++) {
      const p = i < 5 ? step(1.6, 0, false, true, false) : step(0, 0, false, false, false)
      expect(p.z).toBeCloseTo(stop.z, 3)
    }
    for (let i = 0; i < 22; i++) step(1.8)
    expect(step(1.8).grounded).toBe(false)
  } finally { world.dispose() }
})

it.each([4, 7])('brakes a released run before the drop after %i full-speed steps', frames => {
  const { world, settle, step } = course()
  try {
    settle()
    for (let i = 0; i < frames; i++) step(8)
    for (let i = 0; i < 28; i++) step(Math.max(0, 8 - i * 0.3), 0, false, true, false)
    const p = step(0, 0, false, false, false)
    expect(p.grounded).toBe(true)
    expect(p.z).toBeGreaterThan(-1)
    expect(p.z).toBeLessThan(-0.65)
  } finally { world.dispose() }
})

it.each([true, false])('uses the last supported stride for full jump range (traversal %s)', traversal => {
  const { world, settle, step } = course(traversal, 1.87)
  try {
    settle()
    let p = step(8, 0, true)
    expect(p.grounded).toBe(true)
    for (let i = 0; i < 21 && p.grounded; i++) {
      const before = p
      p = step(8)
      if (!p.grounded) {
        expect(before.z).toBeGreaterThanOrEqual(-1.87)
        expect(before.z).toBeLessThan(-1.85)
        expect(before.z - p.z).toBeCloseTo(8 * dt, 3)
      }
    }
    expect(p.grounded).toBe(false)
    for (let i = 0; i < 26; i++) p = step(8)
    expect(p.z).toBeLessThan(-5.4)
  } finally { world.dispose() }
})

it('lands on a short offset platform instead of carrying full speed past it', () => {
  const { world, platform, settle, step } = course()
  try {
    platform('landing', 0.39, -3.4, 0.95, 1)
    settle()
    let p = step(8, 0, true)
    for (let i = 0; i < 12 && p.grounded; i++) p = step(8)
    expect(p.grounded).toBe(false)
    for (let i = 0; i < 40 && !p.grounded; i++) p = step(8)
    expect(p.grounded).toBe(true)
    expect(Math.abs(p.x - 0.39)).toBeLessThan(0.19)
    expect(Math.abs(p.z + 3.4)).toBeLessThan(0.22)
    for (let i = 0; i < 8; i++) p = step(8)
    expect(p.grounded).toBe(true)
    expect(Math.abs(p.z + 3.4)).toBeLessThan(0.22)
  } finally { world.dispose() }
})

it('jumps immediately when the running approach stays on continuous ground', () => {
  const { world, platform, settle, step } = course()
  try {
    platform('path', 0, -4, 1.4, 6)
    settle()
    expect(step(8, 0, true).grounded).toBe(false)
  } finally { world.dispose() }
})

it.each([true, false])('queues a late tap, carries speed through touchdown and aims again from the next lip (traversal %s)', traversal => {
  const { world, platform, settle, step } = course(traversal)
  try {
    platform('middle', 0, -3.4, 1.4, 1.2)
    platform('end', 0.41, -6.5, 0.95, 1)
    settle()
    let p = step(8, 0, true)
    for (let i = 0; i < 12 && p.grounded; i++) p = step(8)
    expect(p.grounded).toBe(false)
    for (let i = 0; i < 22; i++) p = step(8)
    expect(p.grounded).toBe(false)
    p = step(8, 0, true)
    for (let i = 0; i < 12 && !p.grounded; i++) p = step(8)
    expect(p.grounded).toBe(true)
    const contact = p.z
    p = step(8)
    expect(contact - p.z).toBeGreaterThan(0.08)
    for (let i = 0; i < 12 && p.grounded; i++) {
      const previous = p
      p = step(8)
      if (!p.grounded) expect(previous.z).toBeCloseTo(-4, 1)
    }
    expect(p.grounded).toBe(false)
    for (let i = 0; i < 40 && !p.grounded; i++) p = step(8)
    expect(p.grounded).toBe(true)
    expect(Math.abs(p.x - 0.41)).toBeLessThan(0.19)
    expect(Math.abs(p.z + 6.5)).toBeLessThan(0.22)
  } finally { world.dispose() }
})

it('walks up and down a staircase without the edge guard changing progress', () => {
  function traverse(assist: boolean) {
    const { world, platform, settle, step } = course()
    try {
      for (let i = 0; i < 7; i++) platform('tread' + i, 0, -1.4 - i * 0.8, 2, 0.8, (i + 1) * 0.6)
      platform('deck', 0, -8.6, 2, 4, 4.2)
      settle()
      let p = step(1.8, 0, false, assist)
      for (let i = 0; i < 350 && p.z > -7; i++) p = step(1.8, 0, false, assist)
      const top = p
      for (let i = 0; i < 340 && p.z < -0.5; i++) p = step(1.8, Math.PI, false, assist)
      return { top, bottom: p }
    } finally { world.dispose() }
  }
  const baseline = traverse(false)
  expect(baseline.top.z).toBeLessThan(-6.9)
  expect(baseline.bottom.z).toBeGreaterThan(-0.6)
  const assisted = traverse(true)
  expect(assisted.top.z).toBeCloseTo(baseline.top.z, 1)
  expect(assisted.bottom.z).toBeCloseTo(baseline.bottom.z, 1)
})

it.each(['held', 'early tap'])('does not chain a jump on %s input', input => {
  const { world, platform, settle, step } = course()
  try {
    platform('middle', 0, -3.4, 1.4, 1.2)
    settle()
    const held = input === 'held'
    let p = step(8, 0, true)
    for (let i = 0; i < 12 && p.grounded; i++) p = step(8, 0, held)
    expect(p.grounded).toBe(false)
    for (let i = 0; i < 40 && !p.grounded; i++) p = step(8, 0, held || i === 4)
    expect(p.grounded).toBe(true)
    for (let i = 0; i < 10; i++) p = step(8, 0, held)
    expect(p.grounded).toBe(true)
    expect(Math.abs(p.z + 3.4)).toBeLessThan(0.3)
  } finally { world.dispose() }
})

it('carries a queued tap across a wider platform to its far lip', () => {
  const { world, platform, settle, step } = course()
  try {
    platform('middle', 0, -6, 1.6, 4)
    settle()
    let p = step(8, 0, true)
    for (let i = 0; i < 12 && p.grounded; i++) p = step(8)
    for (let i = 0; i < 22; i++) p = step(8)
    p = step(8, 0, true)
    for (let i = 0; i < 12 && !p.grounded; i++) p = step(8)
    expect(p.grounded).toBe(true)
    for (let i = 0; i < 35 && p.grounded; i++) {
      const previous = p
      p = step(8)
      if (!p.grounded) {
        expect(previous.z).toBeCloseTo(-8, 1)
        expect(previous.z - p.z).toBeCloseTo(8 * dt, 3)
      }
    }
    expect(p.grounded).toBe(false)
  } finally { world.dispose() }
})

it.each([[true, 0], [false, 0], [true, 0.75], [true, -1]] as const)('matches a lip jump after a late press without rewinding (traversal %s, height %s)', (traversal, height) => {
  function run(late: boolean) {
    const { world, platform, settle, step } = course(traversal)
    try {
      platform('target', 0.39, -3.4, 0.95, 1, height)
      settle()
      let p = step(8, 0, !late)
      for (let i = 0; i < 15 && p.grounded; i++) p = step(8)
      expect(p.grounded).toBe(false)
      if (late) {
        for (let i = 0; i < 3; i++) p = step(8)
        const before = p
        p = step(8, 0, true)
        expect(p.y).toBeGreaterThan(before.y)
        expect(p.z).toBeLessThan(before.z)
      }
      let apex = p.y
      for (let i = 0; i < 50 && !p.grounded; i++) {
        p = step(8)
        apex = Math.max(apex, p.y)
      }
      expect(p.grounded).toBe(true)
      return { ...p, apex }
    } finally { world.dispose() }
  }
  const onTime = run(false), late = run(true)
  expect(Math.abs(late.z - onTime.z)).toBeLessThan(0.1)
  expect(Math.abs(late.x - onTime.x)).toBeLessThan(0.08)
  expect(Math.abs(late.apex - onTime.apex)).toBeLessThan(0.08)
})

it('expires the late press and never grants another takeoff during a jump', () => {
  for (const delay of [2, 10]) {
    const { world, settle, step } = course()
    try {
      settle()
      let p = step(8)
      for (let i = 0; i < 15 && p.grounded; i++) p = step(8)
      for (let i = 0; i < delay; i++) p = step(8)
      const before = p
      p = step(8, 0, true)
      if (delay === 10) {
        expect(p.y).toBeLessThan(before.y)
      } else {
        expect(p.y).toBeGreaterThan(before.y)
        const released = step(8)
        const again = step(8, 0, true)
        expect(again.y - released.y).toBeLessThan(released.y - p.y)
      }
    } finally { world.dispose() }
  }
})
