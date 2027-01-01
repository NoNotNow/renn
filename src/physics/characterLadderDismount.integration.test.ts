import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { createTransformerChain } from '@/transformers/transformerRegistry'
import type { EntityWorldPoseGetter, RawInput } from '@/types/transformer'
import type { Entity, RennWorld } from '@/types/world'

beforeAll(async () => { await initRapier() })
const dt = 1 / 60
const WORLD = 'public/exampleWorlds/sky_steps/world.json'
/** Explorer capsule: collider bottom = body centre - 0.925. */
const HALF = 0.925

/** The shipped world through the real chain, driven by raw arrow keys. */
async function controls(world: RennWorld, entity: Entity) {
  const loaded = world.entities.map(e => ({ entity: e, mesh: new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()) }))
  const controlled = { current: entity.id as string | null }
  const raw: RawInput = {
    keys: { w: false, a: false, s: false, d: false, space: false, shift: false,
      arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false },
    wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 }, lookYaw: 0,
  }
  const getter = () => raw
  const physics = await createPhysicsWorld(world, loaded)
  const registry = RenderItemRegistry.create(loaded, physics, getter, controlled, world.transformers)
  const chain = await createTransformerChain(entity.transformers!.map(id => world.transformers![id]!), getter, entity,
    id => (registry as unknown as { getEntityWorldPoseForTransformers: EntityWorldPoseGetter }).getEntityWorldPoseForTransformers(id), controlled)
  registry.get(entity.id)!.transformerChain = chain!
  registry.markTransformerSetDirty()
  const tick = () => { registry.executeTransformers(dt); physics.step(dt); registry.syncFromPhysics(dt) }
  return { physics, raw, tick, id: entity.id }
}

async function ladder(feet: number, ladderPosition: [number, number, number], yaw = 0) {
  const world = resolveGlobalCharacters(JSON.parse(readFileSync(WORLD, 'utf8')))
  const runner = world.entities.find(e => e.id === 'runner')!
  // Stand in front of the rungs, where attachment expects the body.
  runner.position = [ladderPosition[0], feet + HALF, ladderPosition[2] + 0.34]
  if (yaw) runner.rotation = [0, yaw, 0]
  const { physics, raw, tick, id } = await controls(world, runner)
  const pose = () => physics.getBody(id)!.translation()
  const state = () => physics.getCharacterMotionState(id)!
  const tickUntil = (ready: () => boolean, frames: number) => {
    for (let i = 0; i < frames && !ready(); i++) tick()
    return ready()
  }
  const attach = () => {
    raw.keys.arrowUp = true
    const attached = tickUntil(() => state().ladderPhase !== undefined, 8)
    raw.keys.arrowUp = false
    return attached
  }
  return { physics, raw, tick, pose, state, attach, tickUntil, feet: () => pose().y - HALF }
}

describe('ladder lateral dismount in the shipped world', () => {
  it('steps off choir-ladder-2 sideways onto bay-gallery--1', async () => {
    // The reported moment: body hanging on the rungs at feet 22.23, yaw 0.24.
    const { physics, raw, tick, pose, state, attach, tickUntil, feet } =
      await ladder(22.23, [-15.6, 22.8, -24.8], 0.24)
    try {
      expect(attach()).toBe(true)
      expect(feet()).toBeCloseTo(22.23 + 2.2 * dt, 2)
      raw.keys.arrowRight = true
      const left = tickUntil(() => state().ladderPhase === undefined, 90)
      raw.keys.arrowRight = false
      const end = pose()
      expect(left, JSON.stringify({ position: end, motion: state() })).toBe(true)
      expect(state().grounded).toBe(true)
      // Standing on bay-gallery--1: top 22.60, x -15.00..-7.84, z -25.00..-23.88.
      expect(end.y - HALF).toBeCloseTo(22.6, 1)
      expect(end.x).toBeGreaterThan(-15)
      expect(end.x).toBeLessThan(-7.84)
      expect(end.z).toBeGreaterThan(-25)
      expect(end.z).toBeLessThan(-23.88)
      // It stays supported there once the strafe is released.
      for (let i = 0; i < 30; i++) tick()
      expect(state().grounded).toBe(true)
      expect(feet()).toBeCloseTo(22.6, 1)
    } finally { physics.dispose() }
  })

  it('keeps the runner on choir-ladder-2 when no surface is beside it', async () => {
    const { physics, raw, tick, pose, state, attach, feet } = await ladder(20.1, [-15.6, 22.8, -24.8])
    try {
      expect(attach()).toBe(true)
      const before = { ...pose() }
      raw.keys.arrowRight = true
      for (let i = 0; i < 60; i++) tick()
      raw.keys.arrowRight = false
      expect(state().ladderPhase).toBeDefined()
      expect(pose().x).toBeCloseTo(before.x, 2)
      expect(feet()).toBeCloseTo(before.y - HALF, 2)
    } finally { physics.dispose() }
  })

  it('jumps across from choir-ladder-1 onto the higher gallery', async () => {
    // 0.59 m above the rungs, so outside `maxStepHeight` and inside the apex.
    const { physics, raw, pose, state, attach, tickUntil, feet } =
      await ladder(13.7, [-15.6, 16.4, -23.54])
    try {
      expect(attach()).toBe(true)
      raw.keys.arrowRight = true
      const left = tickUntil(() => state().ladderPhase === undefined, 30)
      const landed = tickUntil(() => state().grounded, 120)
      raw.keys.arrowRight = false
      expect(left, JSON.stringify({ position: pose(), motion: state() })).toBe(true)
      expect(landed, JSON.stringify({ position: pose(), motion: state() })).toBe(true)
      expect(feet()).toBeCloseTo(14.27, 1)
      expect(pose().x).toBeGreaterThan(-15)
    } finally { physics.dispose() }
  })
})
