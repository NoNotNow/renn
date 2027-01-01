import { beforeAll, expect, it } from 'vitest'
import * as THREE from 'three'
import { EXPLORER, EXPLORER_TRAVERSAL } from '@/globalCharacters/explorer'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { CharacterMotionInput } from './characterMovement'

beforeAll(async () => { await initRapier() })

const dt = 1 / 60
function course(traversal: boolean, x: number, z: number, height: number, lip = 0.4) {
  const world = new PhysicsWorld([0, -60, 0])
  const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  world.addEntity({ id: 'start', bodyType: 'static', position: [0, -0.5, 2 - lip],
    shape: { type: 'box', width: 4, height: 1, depth: 4 } }, mesh())
  world.addEntity({ id: 'target', bodyType: 'static', position: [x, height - 0.5, z],
    shape: { type: 'box', width: 0.9, height: 1, depth: 0.9 } }, mesh())
  const explorer = traversal ? EXPLORER_TRAVERSAL : EXPLORER
  world.addEntity({ ...explorer.entity, id: 'actor', position: [0, 0.95, 0] }, mesh())
  for (let i = 0; i < 10; i++) world.step(dt)
  const body = world.getBody('actor')!
  const config = explorer.transformers['explorer-walking']
  const transform = new Function(config.code + '; return transform')() as (
    input: object, dt: number, params: object, state: object,
  ) => { characterMotion: CharacterMotionInput; setPose?: { position: [number, number, number]; rotation: [number, number, number] } }
  const state = {}
  function step(w: boolean, up: boolean, walk = false) {
    const p = body.translation(), q = body.rotation()
    const actions = { forward: +w, walk: +walk, [traversal ? 'ladder_up' : 'jump']: +up }
    const output = transform({ isControlled: true, actions, position: [p.x, p.y, p.z],
      quaternion: [q.x, q.y, q.z, q.w] }, dt, config.params, state)
    if (output.setPose) world.setNextKinematicPose('actor', ...output.setPose.position, output.setPose.rotation)
    world.setCharacterMotion('actor', output.characterMotion)
    world.step(dt)
    return { ...body.translation(), grounded: world.isCharacterGrounded('actor') }
  }
  return { world, step }
}

it('loads on the ground, takes off at the lip and lands inside a short platform after a W+Up tap', () => {
  const { world, step } = course(false, 0, -1.85, 0)
  try {
    let p = step(true, true)
    expect(p.grounded).toBe(true)
    for (let i = 0; i < 60 && p.grounded; i++) {
      const previous = p
      p = step(false, false)
      if (!p.grounded) expect(previous.z).toBeCloseTo(-0.4, 1)
    }
    expect(p.grounded).toBe(false)
    for (let i = 0; i < 70; i++) p = step(false, false)
    expect(p.grounded).toBe(true)
    expect(Math.abs(p.z + 1.85)).toBeLessThan(0.17)
  } finally { world.dispose() }
})

it('aligns a traversal jump to a raised, offset platform and absorbs the landing with W held', () => {
  const { world, step } = course(true, 0.54, -2.05, 0.45)
  try {
    let p = step(true, true)
    for (let i = 0; i < 60 && p.grounded; i++) p = step(true, true)
    expect(p.grounded).toBe(false)
    for (let i = 0; i < 60 && !p.grounded; i++) p = step(true, true)
    for (let i = 0; i < 9; i++) p = step(true, true)
    expect(p.grounded).toBe(true)
    expect(p.y).toBeCloseTo(1.39, 1)
    expect(Math.abs(p.x - 0.54)).toBeLessThan(0.17)
    expect(Math.abs(p.z + 2.05)).toBeLessThan(0.17)
    for (let i = 0; i < 50; i++) p = step(false, false)
    expect(p.grounded).toBe(true)
    expect(Math.abs(p.z + 2.05)).toBeLessThan(0.17)
  } finally { world.dispose() }
})

it('prepares in place on flat ground and leaves Up alone immediate', () => {
  for (const forward of [false, true]) {
    const { world, step } = course(false, 0, -10, 0, 3.5)
    try {
      let p = step(forward, true)
      expect(p.grounded).toBe(forward)
      if (!forward) continue
      for (let i = 0; i < 50 && p.grounded; i++) {
        expect(p.z).toBeCloseTo(0, 2)
        p = step(false, false)
      }
      expect(p.grounded).toBe(false)
      for (let i = 0; i < 60; i++) p = step(false, false)
      expect(p.grounded).toBe(true)
      expect(p.z).toBeLessThan(-1)
    } finally { world.dispose() }
  }
})

it('distinguishes braking from a renewed walk command through the Explorer movement script', () => {
  const { world, step } = course(true, 0, -10, 0, 3.5)
  try {
    let p = step(true, false)
    for (let i = 0; i < 80 && p.z > -3.1; i++) p = step(true, false)
    expect(p.z).toBeLessThan(-3)
    for (let i = 0; i < 90; i++) p = step(false, false)
    expect(p.grounded).toBe(true)
    expect(p.z).toBeGreaterThan(-3.5)
    for (let i = 0; i < 35; i++) p = step(true, false, true)
    expect(p.grounded).toBe(false)
  } finally { world.dispose() }
})
