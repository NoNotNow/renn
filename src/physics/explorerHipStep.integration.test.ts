import { beforeAll, expect, it } from 'vitest'
import * as THREE from 'three'
import { EXPLORER, EXPLORER_TRAVERSAL } from '@/globalCharacters/explorer'
import { initRapier, PhysicsWorld } from './rapierPhysics'

beforeAll(async () => { await initRapier() })
const dt = 1 / 60

function setup(height: number, traversal = false, depth = 3, ceiling = false) {
  const world = new PhysicsWorld([0, -60, 0])
  const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  function box(id: string, z: number, top: number, thickness: number, depth: number) {
    world.addEntity({ id, bodyType: 'static', position: [0, top - thickness / 2, z],
      shape: { type: 'box', width: 4, height: thickness, depth } }, mesh())
  }
  box('floor', 0, 0, 1, 12)
  box('step', -1 - depth / 2, height, height, depth)
  if (ceiling) box('ceiling', -1, 2.7, 0.2, 4)
  world.addEntity({ ...(traversal ? EXPLORER_TRAVERSAL : EXPLORER).entity,
    id: 'actor', position: [0, 0.95, 0] }, mesh())
  for (let i = 0; i < 10; i++) world.step(dt)
  const body = world.getBody('actor')!
  function step(speed: number, forward = true, assist = true) {
    const p = body.translation()
    world.setNextKinematicPose('actor', p.x, p.y, p.z - speed * dt, [0, 0, 0])
    world.setCharacterMotion('actor', { jump: false, crouch: false,
      explorerAssist: assist, explorerDrive: forward, standingJumpForward: forward })
    world.step(dt)
    return { ...body.translation(), ...world.getCharacterMotionState('actor')! }
  }
  return { world, step }
}

it.each([[0.9, 1.8, false], [1, 8, true], [1.15, 1.8, true], [1.3, 8, false], [1.5, 1.8, true], [1.55, 8, true]] as const)(
  'presses onto a %s m step at %s m/s without Up (traversal %s)', (height, speed, traversal) => {
    const { world, step } = setup(height, traversal)
    try {
      let p = step(speed)
      for (let i = 0; i < 45 && !p.mantle; i++) p = step(speed)
      expect(p.mantle?.style).toBe('step')
      expect(p.mantle?.handTarget.y).toBeCloseTo(height, 2)
      const target = p.mantle!.handTarget
      let frames = 0
      while (p.mantle && frames++ < 90) {
        expect(p.mantle.handTarget).toEqual(target)
        const before = p
        p = step(0, false)
        expect(p.y - before.y).toBeLessThan(0.13)
        expect(p.z).toBeLessThanOrEqual(before.z + 0.001)
      }
      expect(frames).toBeGreaterThan(20)
      expect(p.grounded).toBe(true)
      expect(p.z).toBeLessThan(-1.28)
      expect(p.y).toBeCloseTo(height + 0.94, 1)
    } finally { world.dispose() }
  })

it.each([
  [1.65, 3, false, true, true], [1, 0.2, false, true, true], [1, 3, true, true, true],
  [1, 3, false, false, true], [1, 3, false, true, false],
] as const)('rejects unsafe or unintended climbs (%s, %s, %s, %s, %s)', (height, depth, ceiling, forward, assist) => {
  const { world, step } = setup(height, true, depth, ceiling)
  try {
    for (let i = 0; i < 50; i++) {
      const p = step(1.8, forward, assist)
      expect(p.mantle).toBeUndefined()
      expect(p.y).toBeLessThan(1.05)
    }
  } finally { world.dispose() }
})

it('settles on the top before resuming held running input', () => {
  const { world, step } = setup(1, true, 0.9)
  try {
    let p = step(8)
    for (let i = 0; i < 15 && !p.mantle; i++) p = step(8)
    expect(p.mantle?.style).toBe('step')
    for (let i = 0; i < 75 && p.mantle; i++) p = step(8)
    const landingZ = p.z
    for (let i = 0; i < 6; i++) p = step(8)
    expect(p.grounded).toBe(true)
    expect(landingZ - p.z).toBeLessThan(0.12)
  } finally { world.dispose() }
})

it('leaves ordinary stairs on the normal step path', () => {
  const { world, step } = setup(0.6, true)
  try {
    for (let i = 0; i < 18; i++) expect(step(8).mantle).toBeUndefined()
    expect(step(8).y).toBeGreaterThan(1.5)
  } finally { world.dispose() }
})

it('returns to gravity when the step is removed during the press', () => {
  const { world, step } = setup(1)
  try {
    let p = step(1.8)
    for (let i = 0; i < 60 && (p.mantle?.progress ?? 0) < 0.45; i++) p = step(1.8)
    expect(p.mantle?.style).toBe('step')
    world.removeEntity('step')
    for (let i = 0; i < 50; i++) p = step(0, false)
    expect(p.mantle).toBeUndefined()
    expect(p.grounded).toBe(true)
    expect(p.y).toBeCloseTo(0.935, 1)
  } finally { world.dispose() }
})

// sky_steps lays a floor finish on the structural box, so the blocking face and
// the walkable surface are different colliders (aisle-vault-east under
// aisle-roof-deck-e). The step has to accept that stack.
it('steps onto a deck whose finish layer sits on a separate collider', () => {
  const world = new PhysicsWorld([0, -60, 0])
  const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  const box = (id: string, z: number, top: number, height: number, depth: number) =>
    world.addEntity({ id, bodyType: 'static', position: [0, top - height / 2, z],
      shape: { type: 'box', width: 6, height, depth } }, mesh())
  try {
    box('floor', 0, 0, 1, 14)
    box('vault', -4, 1, 1, 8)
    box('deck', -4.05, 1.06, 0.06, 7.9)
    world.addEntity({ ...EXPLORER_TRAVERSAL.entity, id: 'actor', position: [0, 0.95, 0.35] }, mesh())
    for (let i = 0; i < 10; i++) world.step(dt)
    const body = world.getBody('actor')!
    const step = (speed: number) => {
      const p = body.translation()
      world.setNextKinematicPose('actor', p.x, p.y, p.z - speed * dt, [0, 0, 0])
      world.setCharacterMotion('actor', { jump: false, crouch: false, explorerAssist: true,
        explorerDrive: true, standingJumpForward: true })
      world.step(dt)
      return { ...body.translation(), ...world.getCharacterMotionState('actor')! }
    }
    let p = step(8)
    for (let i = 0; i < 45 && !p.mantle; i++) p = step(8)
    expect(p.mantle?.style).toBe('step')
    expect(p.mantle?.handTarget.y).toBeCloseTo(1.06, 2)
    let frames = 0
    while (p.mantle && frames++ < 90) p = step(0)
    expect(frames).toBeGreaterThan(20)
    expect(p.grounded).toBe(true)
    expect(p.y).toBeCloseTo(1.06 + 0.94, 1)
    expect(p.z).toBeLessThan(-0.2)
  } finally { world.dispose() }
})
