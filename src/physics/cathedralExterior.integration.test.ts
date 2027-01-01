import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { createTransformerChain } from '@/transformers/transformerRegistry'
import type { EntityWorldPoseGetter, RawInput } from '@/types/transformer'
import type { Entity, RennWorld } from '@/types/world'

// Reachability of the exterior build (`.orchestrate/20261231-0100-explorer-parkour/l3/
// design-exterior.md` §4, as built by `scripts/generate-sky-steps.mjs`). Every pose below is a
// document pose in the shipped `sky_steps` world, so these fail when the generator drifts.
//
// Datums used by the assertions (from the generator's own constants):
//   close plaza -0.01 · terrace -1.01 · aisle wall walk 13.2 · aisle roof 14.26 · wing roof 16.06
//   lower gallery 22.6 · upper shelf 25.4 · crest step 26.2 · choir-bay roof 27.0
//   nave crest 27.46 · turret landings 8.7 / 17.4 / 26.0 · west upper wall walk 26.0
// Body centre = feet + 0.925 (capsule r 0.28, height 1.85).
beforeAll(async () => { await initRapier() })
const dt = 1 / 60
const WORLD = 'public/exampleWorlds/sky_steps/world.json'
const feetOf = (y: number) => Math.round((y - 0.925) * 100) / 100

function loadWorld(): RennWorld {
  return JSON.parse(readFileSync(WORLD, 'utf8')) as RennWorld
}

/** Deep copy of the shipped world with an in-memory mutation: the red checks, no files written. */
function variant(mutate: (world: RennWorld) => void): RennWorld {
  const world = loadWorld()
  mutate(world)
  return world
}

function drop(world: RennWorld, id: string) {
  const index = world.entities.findIndex((e) => e.id === id)
  expect(index, 'entity to drop exists: ' + id).toBeGreaterThanOrEqual(0)
  world.entities.splice(index, 1)
}

function find(world: RennWorld, id: string): Entity {
  const entity = world.entities.find((e) => e.id === id)
  expect(entity, 'entity exists: ' + id).toBeTruthy()
  return entity!
}

/** Axis-aligned extent of an unrotated box entity. */
function extent(entity: Entity) {
  const shape = entity.shape as { width?: number; height?: number; depth?: number }
  const [x, y, z] = entity.position!
  const w = shape.width ?? 0, h = shape.height ?? 0, d = shape.depth ?? 0
  return { minX: x - w / 2, maxX: x + w / 2, minY: y - h / 2, maxY: y + h / 2, minZ: z - d / 2, maxZ: z + d / 2 }
}

/** Delete every entity whose id matches `pattern` (in-memory variant, no files written). */
function dropMatching(world: RennWorld, pattern: RegExp) {
  const before = world.entities.length
  world.entities = world.entities.filter((e) => !pattern.test(e.id))
  expect(world.entities.length, 'entities removed by ' + pattern).toBeLessThan(before)
}

async function controls(world: RennWorld, entity: Entity) {
  const loaded = world.entities.map((e) => ({ entity: e, mesh: new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()) }))
  const controlled = { current: entity.id as string | null }
  const raw: RawInput = {
    keys: { w: false, a: false, s: false, d: false, space: false, shift: false,
      arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false },
    wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 }, lookYaw: 0,
  }
  const getter = () => raw
  const physics = await createPhysicsWorld(world, loaded)
  const registry = RenderItemRegistry.create(loaded, physics, getter, controlled, world.transformers)
  const chain = await createTransformerChain(entity.transformers!.map((id) => world.transformers![id]!), getter, entity,
    (id) => (registry as unknown as { getEntityWorldPoseForTransformers: EntityWorldPoseGetter }).getEntityWorldPoseForTransformers(id), controlled)
  registry.get(entity.id)!.transformerChain = chain!
  registry.markTransformerSetDirty()
  const tick = () => { registry.executeTransformers(dt); physics.step(dt); registry.syncFromPhysics(dt) }
  for (let i = 0; i < 60; i++) tick()
  return { physics, raw, tick, id: entity.id }
}

/**
 * A course: the real physics world plus the key vocabulary these routes need.
 * `tap` is a press-and-release jump, `until` a bounded wait that reports the pose on failure.
 * Measured caveat the sequences rely on: a jump needs the body to still be *moving*, because the
 * controller feeds its own resolved `delta` into the ledge search — a body pressed flat against a
 * face has delta 0 and never searches. `stride()` releases and re-presses forward for that reason.
 */
async function course(position: [number, number, number], yaw = 0, world: RennWorld = loadWorld()) {
  const resolved = resolveGlobalCharacters(world)
  const runner = resolved.entities.find((e) => e.id === 'runner')!
  runner.position = position
  runner.rotation = [0, yaw, 0]
  const { physics, raw, tick, id } = await controls(resolved, runner)
  const pose = () => physics.getBody(id)!.translation()
  const state = () => physics.getCharacterMotionState(id)!
  const yawOf = () => {
    const q = physics.getBody(id)!.rotation()
    const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
    return Math.atan2(-fx, -fz)
  }
  const until = (ready: () => boolean, frames = 400, label = 'step') => {
    let used = 0
    for (; used < frames && !ready(); used++) tick()
    expect(ready(), label + ' ' + JSON.stringify({ position: pose(), motion: state() })).toBe(true)
    return used
  }
  const tap = (key: 'space' | 'arrowUp' | 'arrowLeft' | 'arrowRight' = 'arrowUp') => {
    raw.keys[key] = true
    tick()
    raw.keys[key] = false
    tick()
  }
  /** Release forward, let the controller settle, re-press so the next jump has forward delta. */
  const stride = (frames = 3) => {
    raw.keys.w = false
    for (let i = 0; i < 4; i++) tick()
    raw.keys.w = true
    for (let i = 0; i < frames; i++) tick()
  }
  /**
   * Climb a registered ladder: attach, hold Up until the exit clears `ladderPhase`, then let the exit
   * settle. The exit parks the body 0.03 above the deck with `grounded` still false for a few frames,
   * so the ladder is proven by where the feet land, not by the flag.
   */
  const climbLadder = (label: string, top: number, frames = 600) => {
    const ladderId = label.startsWith('turret ladder ') ? label.replace('turret ladder ', 'turret-ladder-')
      : label === 'pier ladder' ? 'pier-ladder--8.5' : label.replace('choir ladder ', 'choir-ladder-')
    const target = resolved.entities.find(e => e.id === ladderId)!.position!
    for (let i = 0; i < 220 && state().ladderPhase === undefined; i++) {
      const p = pose()
      raw.keys.arrowUp = Math.abs(p.x - target[0]) < 0.65 && p.z >= target[2] && p.z - target[2] < 0.9
      tick()
    }
    expect(state().ladderPhase, label + ' attach ' + JSON.stringify(pose())).toBeDefined()
    raw.keys.w = false
    raw.keys.arrowUp = true
    let used = 0
    for (; used < frames; used++) {
      tick()
      if (state().ladderPhase === undefined) break
    }
    raw.keys.arrowUp = false
    expect(state().ladderPhase, label + ' exit ' + JSON.stringify({ position: pose() })).toBeUndefined()
    for (let i = 0; i < 8; i++) tick()
    const feet = feetOf(pose().y)
    expect(feet, label + ' exit height ' + JSON.stringify({ position: pose(), top })).toBeGreaterThan(top - 0.06)
    expect(feet, label + ' exit height ' + JSON.stringify({ position: pose(), top })).toBeLessThan(top + 0.16)
    return used
  }
  return { physics, raw, tick, pose, state, yawOf, until, tap, stride, climbLadder }
}

describe('Sky Steps exterior: the close and the west front', () => {
  it('walks out through the west portal onto the close and back into the nave (link I3)', async () => {
    const out = await course([0, 0.95, 14.5], Math.PI)
    try {
      out.raw.keys.w = true
      out.until(() => out.pose().z > 19.4, 240, 'portal out')
      expect(out.pose().y).toBeCloseTo(0.93, 1)
      expect(out.state().grounded).toBe(true)
    } finally { out.physics.dispose() }

    const back = await course([0, 0.95, 22], 0)
    try {
      back.raw.keys.w = true
      back.until(() => back.pose().z < 17.6, 240, 'portal in')
      expect(back.pose().y).toBeCloseTo(0.94, 1)
      expect(back.state().grounded).toBe(true)
    } finally { back.physics.dispose() }
  })

  // The shipped version of this test asserted only `feet < 14 && y > -2`, which the *starting*
  // surface satisfies: it stayed green with the 13.2 walk deleted and with the whole precinct ledge
  // deleted (`geo-audit.md` §3). It now asserts the concrete landing, and the red check below
  // removes the walk it is named after.
  it('drops off the 13.2 ring and lands on the close, 14 m below', async () => {
    const c = await course([-15.6, 14.125, 10], 0)
    try {
      c.raw.keys.arrowLeft = true // strafe west, clear of the buttress pads
      let lowest = Infinity
      for (let i = 0; i < 260; i++) { c.tick(); lowest = Math.min(lowest, c.pose().y) }
      c.raw.keys.arrowLeft = false
      c.until(() => c.state().grounded, 160, 'landed on the close')
      expect(lowest, 'the body actually left the 13.2 walk').toBeLessThan(13)
      expect(feetOf(c.pose().y), 'standing on the close pavement').toBeCloseTo(-0.01, 1)
      expect(c.pose().x, 'landed out on the plaza, not on the wall').toBeLessThan(-17)
    } finally { c.physics.dispose() }
  })

  // The ground entrance: outer ground -> precinct gate -> gate stair -> close. Without the stair
  // the body is walled onto the ledge (red check 1) and without the ground it falls out of the
  // world (red check 2), so this one walk proves both the soft-lock rule and the ground plane.
  it('walks in from the ground through the precinct gate and up the gate stair onto the close', async () => {
    const c = await course([0, -0.105, 34], 0)
    try {
      expect(c.state().grounded, 'standing on the ground outside the precinct').toBe(true)
      expect(feetOf(c.pose().y), 'the ground is 1.0 m under the close').toBeLessThan(-0.9)
      c.raw.keys.w = true
      c.until(() => c.pose().z < 27.4 && c.state().grounded, 420, 'through the gate onto the close')
      c.raw.keys.w = false
      for (let i = 0; i < 10; i++) c.tick()
      expect(feetOf(c.pose().y), 'on the close, not on the ledge').toBeCloseTo(-0.01, 1)
      expect(c.state().grounded).toBe(true)
    } finally { c.physics.dispose() }
  })
})

describe('Sky Steps exterior: route A, the buttress stair and the parapet ring', () => {
  it('climbs the five-step stair buttress from the close to the 13.2 walk', async () => {
    const c = await course([-22.6, 0.92, 16.5], -Math.PI / 2)
    try {
      for (const top of [2.6, 5.2, 7.8, 10.4, 13.2]) {
        c.raw.keys.w = true
        for (let i = 0; i < 26; i++) c.tick()
        c.stride(3)
        c.tap()
        c.until(() => c.state().mantle?.phase === 'hang', 120, 'hang on the ' + top + ' tread')
        c.tap()
        c.until(() => c.state().grounded && feetOf(c.pose().y) > top - 0.1, 200, 'standing on the ' + top + ' tread')
        expect(feetOf(c.pose().y)).toBeCloseTo(top, 0)
      }
      expect(feetOf(c.pose().y)).toBeGreaterThan(13.0)
      expect(c.pose().x).toBeLessThan(-16.5)
    } finally { c.physics.dispose() }
  })

  it('walks the 13.2 parapet ring past both flyer piers without ever dropping off it', async () => {
    const c = await course([-15.7, 14.125, 10], 0)
    try {
      c.raw.keys.w = true
      let lowest = Infinity
      for (let i = 0; i < 400; i++) {
        c.tick()
        lowest = Math.min(lowest, c.pose().y)
        if (c.pose().z < -20) break
      }
      c.raw.keys.w = false
      expect(c.pose().z).toBeLessThan(-20)
      expect(lowest).toBeGreaterThan(14.0)
      expect(c.state().grounded).toBe(true)
    } finally { c.physics.dispose() }
  })
})

describe('Sky Steps exterior: route B, the flyer ascent', () => {
  it('climbs a pier ladder from the aisle roof and exits standing on the pier top (19.0)', async () => {
    const c = await course([-14.4, 15.185, -6.8], 0)
    try {
      c.raw.keys.w = true
      c.climbLadder('pier ladder', 19.0)
      expect(feetOf(c.pose().y)).toBeCloseTo(19.0, 0)
      expect(c.pose().z).toBeLessThan(-7.8)
    } finally { c.physics.dispose() }
  })

  it('walks the flyer ramp from the pier top onto the 22.6 gallery', async () => {
    // x -14.6 is the pier's centre line (it spans -15.3..-13.9). The shipped pose, -13.6, started
    // 0.30 m past the pier where the ramp surface already reads 19.17: the pier -> ramp handover
    // this test is named after was skipped (`geo-audit.md` §3).
    const c = await course([-14.6, 19.925, -8.5], -Math.PI / 2)
    try {
      expect(feetOf(c.pose().y), 'standing on the pier top').toBeCloseTo(19.0, 0)
      c.raw.keys.w = true
      c.until(() => c.pose().x > -7.9 && c.state().grounded, 400, 'up the ramp')
      c.raw.keys.w = false
      for (let i = 0; i < 20; i++) c.tick()
      expect(feetOf(c.pose().y)).toBeCloseTo(22.6, 0)
      expect(c.pose().x).toBeGreaterThan(-8.1)
    } finally { c.physics.dispose() }
  })

  it('runs a 1.6 m gallery gap and lands on the next segment', async () => {
    const c = await course([-7.3, 23.525, -9.0], 0)
    try {
      c.raw.keys.w = true
      c.until(() => c.pose().z < -10.85, 120, 'at the gap lip')
      c.tap()
      c.until(() => c.state().grounded && c.pose().z < -12.75, 160, 'landed across the gap')
      c.raw.keys.w = false
      expect(feetOf(c.pose().y)).toBeCloseTo(22.6, 0)
      expect(c.state().mantle?.phase).toBeUndefined()
    } finally { c.physics.dispose() }
  })

  // The nave roof is pitched now: the walk is the 2.12 m ridge deck at 29.6, with an 18.2 deg
  // slope falling away to the 27.46 eave on both sides. Same leg, same 51 m, new datum.
  //
  // Audit N5: this test used to SPAWN on the ridge (feet 29.6), so it passed whatever the route did
  // and could not fail. It now starts at the pose the route hands a player - the 26.2 crest step off
  // the deck's south-west corner - climbs the slope, and only then walks the deck. The red check
  // lives in "the legs are load-bearing" below.
  it('reaches the 29.6 ridge from the 26.2 crest step and walks it to the choir end', async () => {
    const c = await course([-6.9, 27.125, -9.35], 0)
    try {
      c.raw.keys.arrowRight = true
      c.tap()
      c.until(() => c.state().grounded && c.pose().y > 28.1, 200, 'onto the eave')
      const eave = feetOf(c.pose().y)
      expect(eave, 'landed at the eave').toBeGreaterThan(27.3)
      expect(eave, 'landed at the eave, not on the ridge').toBeLessThan(27.7)
      c.until(() => c.pose().y > 30.4, 240, 'up the roof slope to the ridge')
      c.raw.keys.arrowRight = false
      expect(feetOf(c.pose().y), 'standing on the ridge walk').toBeCloseTo(29.6, 0)
      // Measured: the climb leaves the body on the deck at x -1.31, yaw 0 (facing the choir end),
      // so the only thing between here and the 51.8 m walk is the walk itself.
      expect(Math.abs(c.yawOf()), 'facing the choir end ' + JSON.stringify({ yaw: c.yawOf() })).toBeLessThan(0.15)
      // Deck half-width is 1.06 (generator `ROOF_DECK_HALF`), so |x| < 2.12 is still on the plate.
      expect(Math.abs(c.pose().x), 'on the 2.12 m deck, not the slope').toBeLessThan(2.12)
      c.raw.keys.w = true
      let lowest = Infinity
      let walked = 0
      for (; walked < 400 && c.pose().z > -31; walked++) {
        c.tick()
        lowest = Math.min(lowest, c.pose().y)
      }
      c.raw.keys.w = false
      expect(c.pose().z, 'walked 21 m of deck to the choir end in ' + walked + ' frames').toBeLessThan(-31)
      expect(lowest, 'never steps off the ridge onto a slope').toBeGreaterThan(30.4)
      expect(feetOf(c.pose().y), 'still on the 29.6 ridge at the choir end').toBeCloseTo(29.6, 0)
      expect(c.state().grounded).toBe(true)
    } finally { c.physics.dispose() }
  })
})

describe('Sky Steps exterior: route C, the corbel shelves', () => {
  it('grabs the upper shelf end face from the 22.6 gallery and pulls up onto 25.4', async () => {
    const c = await course([-7.3, 23.525, -3.2], 0)
    try {
      c.raw.keys.w = true
      c.until(() => c.pose().z < -3.9, 90, 'at the gallery lip')
      c.tap()
      c.until(() => c.state().mantle?.phase === 'hang', 140, 'hung on the shelf end face')
      expect(feetOf(c.pose().y)).toBeGreaterThan(23.3)
      expect(feetOf(c.pose().y)).toBeLessThan(23.9)
      c.tap()
      c.until(() => c.state().grounded && c.pose().y > 26.0, 200, 'stood up on the shelf')
      c.raw.keys.w = false
      expect(feetOf(c.pose().y)).toBeCloseTo(25.4, 0)
    } finally { c.physics.dispose() }
  })

  it('transfers the 90 degree corner onto the outer lip and shimmies three metres', async () => {
    const c = await course([-7.3, 23.525, -3.2], 0)
    try {
      c.raw.keys.w = true
      c.until(() => c.pose().z < -3.9, 90, 'at the gallery lip')
      c.tap()
      c.until(() => c.state().mantle?.phase === 'hang', 140, 'hung on the shelf end face')
      c.raw.keys.w = false
      const startY = c.pose().y
      c.raw.keys.arrowLeft = true
      let turned = 0
      for (let i = 0; i < 900; i++) {
        c.tick()
        turned = Math.max(turned, Math.abs(c.yawOf()))
        expect(c.state().mantle?.phase, 'still hanging at frame ' + i).toBe('hang')
        if (turned > 1.55) break
      }
      expect(turned, 'the corner transfer turned the body').toBeGreaterThan(1.3)
      expect(Math.abs(c.pose().y - startY), 'the corner is level').toBeLessThan(0.15)
      const z0 = c.pose().z
      c.until(() => z0 - c.pose().z > 3.0, 900, 'shimmied three metres')
      c.raw.keys.arrowLeft = false
      expect(c.state().mantle?.phase).toBe('hang')
      expect(Math.abs(c.state().mantle?.shimmy ?? 0)).toBeGreaterThan(1.5)
      c.tap()
      c.until(() => c.state().grounded, 250, 'pulled up off the lip')
      expect(feetOf(c.pose().y)).toBeCloseTo(25.4, 0)
    } finally { c.physics.dispose() }
  })

  it('climbs the 26.2 crest step onto the 27.46 eave and up the pitched roof to the ridge', async () => {
    const shelf = await course([-7.3, 26.325, -8.3], 0)
    try {
      shelf.raw.keys.w = true
      shelf.until(() => shelf.pose().y > 26.5, 200, 'up the crest step')
      shelf.raw.keys.w = false
      expect(feetOf(shelf.pose().y)).toBeCloseTo(26.2, 0)
    } finally { shelf.physics.dispose() }

    // The crest steps are re-seated against the new roof: their tops (26.2) and the eave datum
    // (27.46) are unchanged, so the measured 1.26 m jump-onto still lands in the same place; what
    // is new is that the landing is the foot of a slope, and the slope has to be walkable.
    const crest = await course([-6.9, 27.125, -9.35], 0)
    try {
      crest.raw.keys.arrowRight = true
      crest.tap()
      crest.until(() => crest.state().grounded && crest.pose().y > 28.1, 200, 'onto the eave')
      const eave = feetOf(crest.pose().y)
      expect(eave, 'landed at the eave').toBeGreaterThan(27.3)
      expect(eave, 'landed at the eave, not on the ridge').toBeLessThan(27.7)
      crest.until(() => crest.pose().y > 30.4, 240, 'up the roof slope to the ridge')
      crest.raw.keys.arrowRight = false
      expect(feetOf(crest.pose().y), 'standing on the ridge walk').toBeCloseTo(29.6, 0)
    } finally { crest.physics.dispose() }
  })
})

describe('Sky Steps exterior: route D, the turret', () => {
  it('climbs the three turret ladders from the close to landing 26.0', async () => {
    const c = await course([-18.3, 0.92, -23.6], 0)
    try {
      c.raw.keys.w = true
      for (const [stage, landing] of [[1, 8.7], [2, 17.4], [3, 26.0]] as const) {
        c.climbLadder('turret ladder ' + stage, landing)
        expect(feetOf(c.pose().y), 'landing ' + stage).toBeCloseTo(landing, 0)
        if (stage < 3) {
          // The next ladder starts on the front edge of this landing.
          // Back toward its rungs while keeping the character facing them.
          c.raw.keys.w = false
          c.raw.keys.arrowRight = true
          c.until(() => c.pose().x > -17.2, 120, 'around the next ladder')
          c.raw.keys.arrowRight = false
          c.raw.keys.s = true
          const nextFront = stage === 1 ? -25.05 : -25.65
          c.until(() => c.pose().z >= nextFront, 120, 'next turret ladder approach')
          c.raw.keys.s = false
          c.raw.keys.arrowLeft = true
          c.until(() => c.pose().x <= -18.3, 120, 'align with the next ladder')
          c.raw.keys.arrowLeft = false
        }
      }
    } finally { c.physics.dispose() }
  })

  it('climbs the choir-wall ladder from the 13.2 ring to the 26.0 wall walk', async () => {
    const c = await course([-15.6, 14.125, -22.0], 0)
    try {
      c.raw.keys.w = true
      c.climbLadder('choir ladder 1', 19.6)
      expect(feetOf(c.pose().y)).toBeCloseTo(19.6, 0)
      c.raw.keys.w = true
      for (let i = 0; i < 4; i++) c.tick()
      c.climbLadder('choir ladder 2', 26.0)
      expect(feetOf(c.pose().y)).toBeCloseTo(26.0, 0)
      expect(c.pose().z).toBeLessThan(-24.9)
    } finally { c.physics.dispose() }
  })

  it('steps off the wall walk onto the choir-bay roof at 27.0', async () => {
    const c = await course([-15.9, 26.925, -30], -Math.PI / 2)
    try {
      c.raw.keys.w = true
      c.until(() => c.state().grounded && c.pose().y > 27.8, 300, 'on the choir-bay roof')
      c.raw.keys.w = false
      expect(feetOf(c.pose().y)).toBeCloseTo(27.0, 0)
      expect(c.pose().x).toBeGreaterThan(-15.3)
    } finally { c.physics.dispose() }
  })
})

describe('Sky Steps exterior: route E, the chapel wing', () => {
  it('walks the wing stair onto the roof, over the ridge, and up the east gable', async () => {
    const c = await course([11.5, 15.185, 4], -Math.PI / 2)
    try {
      c.raw.keys.w = true
      c.until(() => c.state().grounded && c.pose().y > 16.9, 220, 'on the wing roof')
      expect(feetOf(c.pose().y)).toBeCloseTo(16.06, 0)
      c.until(() => c.pose().x > 30, 240, 'across the wing roof')
      c.raw.keys.w = false
      for (let i = 0; i < 3; i++) c.tick()
      c.raw.keys.arrowLeft = true
      c.until(() => c.pose().z < -2.0, 300, 'level with the ridge')
      c.raw.keys.arrowLeft = false
      c.raw.keys.w = true
      c.until(() => c.pose().y > 17.4, 220, 'over the 16.54 ridge')
      expect(feetOf(c.pose().y)).toBeGreaterThan(16.4)
      c.until(() => c.pose().x > 45.6, 300, 'at the east gable')
      c.raw.keys.w = false
      const gable = await course([46.2, 16.985, -3], -Math.PI / 2)
      try {
        gable.raw.keys.w = true
        gable.until(() => gable.pose().y > 18.2, 300, 'on the gable shoulder')
        expect(feetOf(gable.pose().y)).toBeGreaterThan(17.2)
        expect(feetOf(gable.pose().y)).toBeLessThan(17.5)
      } finally { gable.physics.dispose() }
    } finally { c.physics.dispose() }
  })
})

describe('Sky Steps exterior: interior to exterior links', () => {
  it('jumps the high tribune, pulls up the chancel sill and walks out onto the rose sill (I1)', async () => {
    const c = await course([0, 12.53, -29.5], 0)
    try {
      // Running grab: the tap has to fire while the body still has forward delta (a body pressed flat
      // against the chancel wall searches no ledge). 1.8 m before the wall is the last working window;
      // 1.2 m earlier the body sails past the sill and drops into the close.
      c.raw.keys.w = true
      c.until(() => c.pose().z < -31.2, 220, 'at the tribune edge')
      c.tap()
      c.until(() => c.state().mantle?.phase === 'hang', 140, 'hung on the chancel sill')
      c.tap()
      c.until(() => c.state().grounded && c.pose().y > 14.0, 200, 'on the chancel sill')
      expect(feetOf(c.pose().y)).toBeCloseTo(13.5, 0)
      c.raw.keys.w = true
      c.until(() => c.pose().z < -34.3, 220, 'outside on the rose sill')
      c.raw.keys.w = false
      expect(c.state().grounded).toBe(true)
      expect(feetOf(c.pose().y)).toBeCloseTo(13.5, 0)
    } finally { c.physics.dispose() }
  })

  it('steps through a broken clerestory light and drops to the nave floor (I2)', async () => {
    const world = loadWorld()
    expect(world.entities.some((e) => e.id === 'clerestory-glass--1-4'), 'the z=4 pane is gone').toBe(false)
    expect(world.entities.some((e) => e.id === 'clerestory-glass--1--20'), 'the z=-20 pane is gone').toBe(false)
    const c = await course([-8.5, 15.185, 4], -Math.PI / 2, world)
    try {
      c.raw.keys.w = true
      c.until(() => c.pose().x > -6.2, 300, 'through the opening onto the sill')
      c.until(() => c.state().grounded && c.pose().y < 1.2, 400, 'dropped to the nave floor')
      c.raw.keys.w = false
      expect(feetOf(c.pose().y)).toBeLessThan(0.2)
      expect(c.pose().x).toBeGreaterThan(-6.2)
    } finally { c.physics.dispose() }
  })
})

// The registry of the close: `geo-audit.md` §1 found the whole ring built about the church's
// centre line instead of the pavement's, which left two aprons unguarded AND ran two 1.39 m
// colliders through the nave and the transept. This is the regression test for that class of bug:
// every run has to sit on a pavement edge, and none may enter an interior floor plan.
describe('Sky Steps exterior: the precinct ring is derived from the pavement', () => {
  it('puts every parapet on a pavement edge and none inside the church', () => {
    const world = loadWorld()
    const pave = extent(find(world, 'close-pavement'))
    const ring = world.entities.filter((e) => /^close-(terrace-)?parapet-[nsew]/.test(e.id))
    expect(ring.length, 'four sides, the north one split by the gate').toBe(10)
    const interior = [
      { name: 'nave', minX: -15, maxX: 15, minZ: -33, maxZ: 18 },
      { name: 'transept', minX: 15, maxX: 49, minZ: -16, maxZ: 10 },
    ]
    for (const entity of ring) {
      const box = extent(entity)
      const side = /parapet-([nsew])/.exec(entity.id)![1]
      // The plaza parapet's outer face is flush with the pavement's outer face (it stands on the
      // pavement); the ledge's own wall stands one 3.0 m ledge further out, on the ledge's edge.
      const ledge = entity.id.startsWith('close-terrace-') ? 3.0 : 0
      const outward = side === 'n' ? box.maxZ - pave.maxZ : side === 's' ? pave.minZ - box.minZ
        : side === 'e' ? box.maxX - pave.maxX : pave.minX - box.minX
      expect(Math.abs(outward - ledge), entity.id + ' sits on its edge of the precinct ring').toBeLessThan(0.02)
      if (side === 'n' || side === 's') {
        expect(box.minX, entity.id + ' stays within the pavement').toBeGreaterThan(pave.minX - 0.02)
        expect(box.maxX, entity.id + ' stays within the pavement').toBeLessThan(pave.maxX + 0.02)
      } else {
        expect(box.minZ, entity.id + ' stays within the pavement').toBeGreaterThan(pave.minZ - 0.02)
        expect(box.maxZ, entity.id + ' stays within the pavement').toBeLessThan(pave.maxZ + 0.02)
      }
      for (const room of interior) {
        const crosses = box.maxX > room.minX && box.minX < room.maxX && box.maxZ > room.minZ && box.minZ < room.maxZ
        expect(crosses, entity.id + ' must not cross the ' + room.name).toBe(false)
      }
    }
  })

  it('leaves the pavement surrounded by ground on every side', () => {
    const world = loadWorld()
    const ground = extent(find(world, 'ground-plain'))
    const pave = extent(find(world, 'close-pavement'))
    expect(ground.minX, 'ground west of the pavement').toBeLessThan(pave.minX - 40)
    expect(ground.maxX, 'ground east of the pavement').toBeGreaterThan(pave.maxX + 40)
    expect(ground.minZ, 'ground south of the pavement').toBeLessThan(pave.minZ - 40)
    expect(ground.maxZ, 'ground north of the pavement').toBeGreaterThan(pave.maxZ + 40)
    expect(ground.maxY, 'the ground sits under the close, not over it').toBeLessThan(-1)
  })
})

// --- The ground plain and the horizon band, checked in the data before any body moves. ------
describe('Sky Steps exterior: the plain and the horizon are solid', () => {
  const SOLID = /^(tree-\d+-trunk|hamlet-\d+-wall|spire-\d+-shaft|ruin-\d+)$/
  const TOP = /^(tree-\d+-crown-(low|top)|hamlet-\d+-roof--?1|spire-\d+-roof|ridge-\d+(-shoulder--?1)?)$/

  it('collides the 21 horizon props a player can reach and nothing they cannot', () => {
    // `geo-audit.md` N2 drove through a 10 m cypress, a 7 m house wall and the ruin, grounded the
    // whole way: the band stands 17 m outside the gate, inside the walkable plain. A painted
    // backdrop has no collider; scenery you can run into must have one.
    const world = loadWorld()
    const solid = world.entities.filter((e) => SOLID.test(e.id))
    expect(solid.map((e) => e.id).sort()).toEqual([
      'hamlet-0-wall', 'hamlet-1-wall', 'hamlet-2-wall', 'hamlet-3-wall', 'hamlet-4-wall', 'hamlet-5-wall',
      'ruin-0', 'ruin-1', 'ruin-2',
      'spire-0-shaft', 'spire-1-shaft', 'spire-2-shaft', 'spire-3-shaft',
      'tree-0-trunk', 'tree-1-trunk', 'tree-2-trunk', 'tree-3-trunk',
      'tree-4-trunk', 'tree-5-trunk', 'tree-6-trunk', 'tree-7-trunk',
    ])
    for (const e of solid) expect(e.colliderEnabled, 'solid horizon prop has a collider: ' + e.id).not.toBe(false)
    const tops = world.entities.filter((e) => TOP.test(e.id))
    // Some caps are part of merged visual models. Both the remaining boxes and
    // the merged models must stay visual-only.
    expect(tops.length, 'unmerged horizon details remain present').toBeGreaterThan(0)
    for (const e of tops) expect(e.colliderEnabled, 'unreachable top is detail: ' + e.id).toBe(false)
    for (const e of world.entities.filter(e => e.id.startsWith('sky-steps-merged-') && !e.compoundBoxes)) {
      expect(e.colliderEnabled, 'merged detail is visual-only: ' + e.id).toBe(false)
    }
  })

  it('stops a body at a cypress trunk outside the gate instead of walking through it', async () => {
    const c = await course([-7.6, -0.105, 50], 0)
    try {
      c.raw.keys.w = true
      for (let i = 0; i < 300; i++) c.tick()
      c.raw.keys.w = false
      const z = c.pose().z
      expect(z, 'held off the 0.5 m trunk at z 44 ' + JSON.stringify(c.pose())).toBeGreaterThan(44.1)
      expect(c.state().grounded).toBe(true)
      expect(feetOf(c.pose().y)).toBeCloseTo(-1.03, 1)
    } finally { c.physics.dispose() }
  })

  it('extends the ground plain past every collider with a 200 m margin (N7)', () => {
    // The rim used to be 160 m out: a body that walked off was at y -7897 after 15 s, fog far is
    // 85, so the margin is free. Every collider footprint, inflated by its own half-diagonal so
    // rotated slabs are covered too, has to sit 200 m inside the plain on all four sides.
    const world = loadWorld()
    const ground = extent(find(world, 'ground-plain'))
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
    for (const e of world.entities) {
      if (e.colliderEnabled === false || e.id.startsWith('ground-') || !e.shape) continue
      const shape = e.shape as { width?: number; height?: number; depth?: number }
      const [x, , z] = e.position!
      const r = Math.hypot(shape.width ?? 0, shape.height ?? 0, shape.depth ?? 0) / 2
      minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r)
      minZ = Math.min(minZ, z - r); maxZ = Math.max(maxZ, z + r)
    }
    expect(ground.minX, 'ground west of every collider').toBeLessThan(minX - 200)
    expect(ground.maxX, 'ground east of every collider').toBeGreaterThan(maxX + 200)
    expect(ground.minZ, 'ground south of every collider').toBeLessThan(minZ - 200)
    expect(ground.maxZ, 'ground north of every collider').toBeGreaterThan(maxZ + 200)
  })
})

// --- Red checks: each mutation removes exactly the leg a green test depends on. -----------
describe('Sky Steps exterior: the legs are load-bearing', () => {
  it('loses the shelf grab when the shelf is stacked back over the gallery (canopy)', async () => {
    const world = variant((w) => {
      const shelf = find(w, 'shelf--1--4.95')
      shelf.position = [shelf.position![0], shelf.position![1], -2.25 - 3.5]
      const east = find(w, 'shelf-1--4.95')
      east.position = [east.position![0], east.position![1], -2.25 - 3.5]
    })
    const c = await course([-7.3, 23.525, -3.2], 0, world)
    try {
      c.raw.keys.w = true
      for (let i = 0; i < 90 && c.pose().z > -3.9; i++) c.tick()
      c.tap()
      let hung = false
      for (let i = 0; i < 140; i++) {
        c.tick()
        if (c.state().mantle?.phase === 'hang') { hung = true; break }
      }
      // The body may still report a hang, but only on the 22.6 gallery lip below: with the shelf
      // stacked back over the takeoff it never reaches the 25.4 lip.
      expect(feetOf(c.pose().y), 'never reaches the 25.4 shelf, hang ' + String(hung)).toBeLessThan(24.0)
    } finally { c.physics.dispose() }
  })

  it('loses the wall-walk to choir-bay step when the step is removed', async () => {
    const world = variant((w) => { drop(w, 'bay-roof-step') })
    const c = await course([-15.9, 26.925, -30], -Math.PI / 2, world)
    try {
      c.raw.keys.w = true
      for (let i = 0; i < 300; i++) c.tick()
      c.raw.keys.w = false
      // A 1.0 m step needs the half-step: without it the body stays on the 26.0 wall walk.
      expect(feetOf(c.pose().y), 'without the half-step the choir-bay roof is out of reach').toBeLessThan(26.9)
    } finally { c.physics.dispose() }
  })

  it('walks straight through the cypress when its trunk collider is turned off (N2 red check)', async () => {
    const world = variant((w) => { find(w, 'tree-0-trunk').colliderEnabled = false })
    const c = await course([-7.6, -0.105, 50], 0, world)
    try {
      c.raw.keys.w = true
      for (let i = 0; i < 300; i++) c.tick()
      c.raw.keys.w = false
      // Same course, same frames: with the collider the body stops at the trunk's +z face (z 44.25
      // + the 0.28 capsule); without it the body is 6 m past it, which is the audit's N2 defect.
      expect(c.pose().z, 'no collider, no stop: through the trunk at z 44').toBeLessThan(43.5)
    } finally { c.physics.dispose() }
  })

  it('never gets onto the 29.6 ridge when the crest deck is deleted (N5 red check)', async () => {
    const world = variant((w) => { drop(w, 'crest-deck') })
    const c = await course([-6.9, 27.125, -9.35], 0, world)
    try {
      c.raw.keys.arrowRight = true
      c.tap()
      c.until(() => c.state().grounded && c.pose().y > 28.1, 200, 'onto the eave')
      let highest = 0
      for (let i = 0; i < 300; i++) {
        c.tick()
        highest = Math.max(highest, c.pose().y)
      }
      c.raw.keys.arrowRight = false
      // The bare slope tops out at 29.30, i.e. body centre 30.225. The deck is what puts a player
      // at 30.525, so the green test's 30.4 threshold is exactly the deck and fails without it.
      expect(highest, 'never reaches the ridge without the deck').toBeLessThan(30.4)
    } finally { c.physics.dispose() }
  })

  it('never reaches the close when the 13.2 walk it drops from is deleted', async () => {
    const world = variant((w) => { drop(w, 'wall-west-lower-head') })
    const c = await course([-15.6, 14.125, 10], 0, world)
    try {
      c.raw.keys.arrowLeft = true
      for (let i = 0; i < 260; i++) c.tick()
      c.raw.keys.arrowLeft = false
      for (let i = 0; i < 160; i++) c.tick()
      // Without the head band the body drops onto the window band 3.2 m below the walk and never
      // sees the plaza. The shipped assertion (`feet < 14 && y > -2`) passed here.
      expect(feetOf(c.pose().y), 'stuck on the wall, not on the close').toBeGreaterThan(5)
    } finally { c.physics.dispose() }
  })

  it('cannot climb out of the precinct ledge when the gate stair is deleted', async () => {
    const world = variant((w) => { dropMatching(w, /^precinct-step-/) })
    const c = await course([0, -0.105, 34], 0, world)
    try {
      c.raw.keys.w = true
      for (let i = 0; i < 420; i++) c.tick()
      c.raw.keys.w = false
      for (let i = 0; i < 20; i++) c.tick()
      expect(feetOf(c.pose().y), 'walled onto the ledge').toBeLessThan(-0.5)
      expect(c.state().grounded).toBe(true)
    } finally { c.physics.dispose() }
  })

  it('falls out of the world when the ground plane is deleted', async () => {
    // x 12 / z 50 is open ground, 20 m outside the precinct ring and clear of the road.
    const world = variant((w) => { drop(w, 'ground-plain') })
    const c = await course([12, -0.105, 50], 0, world)
    try {
      for (let i = 0; i < 180; i++) c.tick()
      expect(c.state().grounded, 'nothing to stand on' + JSON.stringify(c.pose())).toBe(false)
      expect(feetOf(c.pose().y), 'fallen clear of the precinct').toBeLessThan(-3)
    } finally { c.physics.dispose() }
  })

  it('loses the pier ladder entirely when it is turned off the +z face', async () => {
    const world = variant((w) => {
      const ladder = find(w, 'pier-ladder--8.5')
      ladder.rotation = [0, Math.PI, 0]
    })
    const c = await course([-14.4, 15.185, -6.8], 0, world)
    try {
      c.raw.keys.w = true
      let attached = false
      for (let i = 0; i < 220; i++) {
        c.tick()
        if (c.state().ladderPhase !== undefined) { attached = true; break }
      }
      expect(attached, 'a ladder off rotation 0 is not registered at all').toBe(false)
      expect(feetOf(c.pose().y)).toBeLessThan(15.0)
    } finally { c.physics.dispose() }
  })
})
