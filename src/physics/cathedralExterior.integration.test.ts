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
    until(() => state().ladderPhase !== undefined, 220, label + ' attach')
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

  it('lands on the close when dropping off the 13.2 ring, and the precinct terrace is a step back', async () => {
    const world = loadWorld()
    const terrace = world.entities.find((e) => e.id === 'close-terrace-w')!
    expect(terrace, 'the precinct terrace exists').toBeTruthy()
    expect(terrace.position![1]).toBeLessThan(-1)
    const course13 = await course([-15.6, 14.125, 10], 0)
    try {
      course13.raw.keys.w = false
      course13.raw.keys.arrowLeft = true
      for (let i = 0; i < 40; i++) course13.tick()
      course13.raw.keys.arrowLeft = false
      course13.until(() => course13.state().grounded, 260, 'landed after stepping off the ring')
      expect(feetOf(course13.pose().y)).toBeLessThan(14)
      expect(course13.pose().y).toBeGreaterThan(-2)
    } finally { course13.physics.dispose() }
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
    const c = await course([-13.6, 19.925, -8.5], -Math.PI / 2)
    try {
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

  it('walks the crest from z 12 to the choir end without leaving 27.46', async () => {
    const c = await course([0, 28.385, 12], 0)
    try {
      c.raw.keys.w = true
      let lowest = Infinity
      for (let i = 0; i < 460; i++) {
        c.tick()
        lowest = Math.min(lowest, c.pose().y)
      }
      c.raw.keys.w = false
      expect(c.pose().z).toBeLessThan(-20)
      expect(lowest).toBeGreaterThan(28.3)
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

  it('steps from the shelf onto the 26.2 crest step and then onto the 27.46 crest', async () => {
    const shelf = await course([-7.3, 26.325, -8.3], 0)
    try {
      shelf.raw.keys.w = true
      shelf.until(() => shelf.pose().y > 26.5, 200, 'up the crest step')
      shelf.raw.keys.w = false
      expect(feetOf(shelf.pose().y)).toBeCloseTo(26.2, 0)
    } finally { shelf.physics.dispose() }

    const crest = await course([-6.9, 27.125, -9.35], 0)
    try {
      crest.raw.keys.arrowRight = true
      crest.tap()
      crest.until(() => crest.state().grounded && crest.pose().y > 28.1, 200, 'onto the crest')
      crest.raw.keys.arrowRight = false
      expect(feetOf(crest.pose().y)).toBeCloseTo(27.46, 0)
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
        c.raw.keys.w = true
        for (let i = 0; i < 4; i++) c.tick()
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
