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

async function setup(ledge: boolean | number = false) {
  const source = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
  const entity = { ...source.entities.find(e => e.id === 'explorer-player')!, position: [0, 0.94, 0] as [number, number, number],
    rotation: [0, 0, 0] as [number, number, number] }
  const floor: Entity = { id: 'floor', bodyType: 'static', position: [0, -0.5, 0],
    shape: { type: 'box', width: 30, height: 1, depth: 30 } }
  const ledgeHeight = typeof ledge === 'number' ? ledge : 0.7
  const obstacle: Entity = { id: 'ledge', bodyType: 'static', position: [0, ledgeHeight / 2, -1.15],
    shape: { type: 'box', width: 3, height: ledgeHeight, depth: 0.8 } }
  const entities = ledge ? [floor, obstacle, entity] : [floor, entity]
  const world: RennWorld = { version: '1.0', world: { gravity: source.world.gravity }, entities, transformers: source.transformers }
  return controls(world, entity)
}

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
  for (let i = 0; i < 60; i++) tick()
  return { physics, raw, tick, id: entity.id }
}

describe('shipped explorer vertical controls', () => {
  it('jumps with Up and crouches with Down through the input mapping and physics', async () => {
    const { physics, raw, tick, id } = await setup()
    try {
      const body = physics.getBody(id)!
      const start = body.translation().y
      raw.keys.arrowUp = true
      let peak = start
      for (let i = 0; i < 90; i++) { tick(); peak = Math.max(peak, body.translation().y) }
      expect(peak - start).toBeGreaterThan(0.2)
      expect(body.translation().y).toBeCloseTo(start, 1)
      raw.keys.arrowUp = false
      raw.keys.arrowDown = true
      for (let i = 0; i < 15; i++) tick()
      expect(physics.getCharacterMotionState(id)?.crouch).toBe(1)
      raw.keys.arrowDown = false
      for (let i = 0; i < 15; i++) tick()
      expect(physics.getCharacterMotionState(id)?.crouch).toBe(0)
    } finally { physics.dispose() }
  })

  it.each([true, false])('steps onto the ledge without Up (walking: %s)', async walking => {
    const { physics, raw, tick, id } = await setup(true)
    try {
      const body = physics.getBody(id)!
      raw.keys.w = true
      raw.keys.shift = walking
      let peak = body.translation().y
      for (let i = 0; i < 80; i++) { tick(); peak = Math.max(peak, body.translation().y) }
      expect(body.translation().z).toBeLessThan(-1.5)
      expect(peak).toBeGreaterThan(1.5)
      expect(peak).toBeLessThan(1.7)
    } finally { physics.dispose() }
  })

  it('jumps over a low ledge when there is no room to hang', async () => {
    const { physics, raw, tick, id } = await setup(true)
    try {
      const body = physics.getBody(id)!
      raw.keys.w = true
      for (let i = 0; i < 90 && body.translation().z > -0.25; i++) tick()
      const start = body.translation().y
      raw.keys.arrowUp = true
      tick()
      expect(physics.getCharacterMotionState(id)!.mantle).toBeUndefined()
      expect(body.translation().y).toBeGreaterThan(start + 0.04)
    } finally { physics.dispose() }
  })

  it('jumps, catches and climbs a higher ledge through the explorer controls', async () => {
    const { physics, raw, tick, id } = await setup(2.4)
    try {
      raw.keys.w = true
      const body = physics.getBody(id)!
      for (let i = 0; i < 90 && body.translation().z > -0.25; i++) tick()
      raw.keys.arrowUp = true
      const phases = new Set<string>()
      for (let i = 0; i < 120; i++) {
        tick()
        const phase = physics.getCharacterMotionState(id)?.mantle?.phase
        if (phase) { phases.add(phase); raw.keys.w = false }
      }
      expect([...phases]).toEqual(['catch', 'hang', 'climb'])
      expect(body.translation().y).toBeGreaterThan(3.2)
    } finally { physics.dispose() }
  })

  it('carries running speed through a jump and lands without repeating while Up is held', async () => {
    const { physics, raw, tick, id } = await setup()
    try {
      const body = physics.getBody(id)!
      raw.keys.w = true
      for (let i = 0; i < 45; i++) tick()
      const start = body.translation()
      const before = { y: start.y, z: start.z }
      raw.keys.arrowUp = true
      let peak = before.y, airborneFrames = 0
      for (let i = 0; i < 75; i++) {
        tick()
        peak = Math.max(peak, body.translation().y)
        if (physics.getCharacterMotionState(id)?.airborne) airborneFrames++
      }
      expect(peak - before.y).toBeGreaterThan(0.2)
      expect(airborneFrames).toBeGreaterThan(8)
      expect(before.z - body.translation().z).toBeGreaterThan(5)
      expect(body.translation().y).toBeCloseTo(before.y, 1)
      expect(physics.getCharacterMotionState(id)?.grounded).toBe(true)
    } finally { physics.dispose() }
  })
})


describe('Sky Steps course', () => {
  async function course(position?: [number, number, number], yaw = 0) {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/sky_steps/world.json', 'utf8')))
    const runner = world.entities.find(e => e.id === 'runner')!
    if (position) runner.position = position
    if (yaw) runner.rotation = [0, yaw, 0]
    const { physics, raw, tick, id } = await controls(world, runner)
    const pose = () => physics.getBody(id)!.translation()
    const state = () => physics.getCharacterMotionState(id)!
    const until = (ready: () => boolean, frames = 180) => {
      for (let i = 0; i < frames && !ready(); i++) tick()
      expect(ready(), JSON.stringify({ position: pose(), motion: state() })).toBe(true)
    }
    const tap = (key: 'space' | 'arrowUp') => {
      raw.keys[key] = true
      tick()
      raw.keys[key] = false
      tick()
    }
    return { physics, raw, tick, state, pose, until, tap }
  }

  it('rejects sitting below an unreachable ledge, then catches and climbs it', async () => {
    const { physics, raw, tick, state, pose, until, tap } = await course()
    try {
      tap('space')
      expect(state().sitting).toBe(false)
      raw.keys.w = true
      until(() => pose().z < 0.65)
      tap('arrowUp')
      raw.keys.w = false
      until(() => state().mantle?.phase === 'hang')
      for (let i = 0; i < 45; i++) tick()
      expect(state().mantle?.phase).toBe('hang')
      tap('arrowUp')
      until(() => state().grounded && pose().y > 3.3)
    } finally { physics.dispose() }
  })

  it('uses the arrow keys to traverse the side of the staircase in both directions', async () => {
    const { physics, raw, state, pose, until, tap } = await course([4, 0.95, -21.75], Math.PI / 2)
    try {
      raw.keys.w = true
      until(() => pose().x < 2.65)
      tap('arrowUp')
      raw.keys.w = false
      until(() => state().mantle?.phase === 'hang')
      const start = pose()
      raw.keys.arrowRight = true
      until(() => pose().z < start.z - 1)
      expect(state().mantle?.phase).toBe('hang')
      expect(pose().y).toBeLessThan(start.y - 0.2)
      raw.keys.arrowRight = false
      raw.keys.arrowLeft = true
      until(() => pose().z > start.z + 0.5)
      expect(state().mantle?.phase).toBe('hang')
      expect(pose().y).toBeGreaterThan(start.y + 0.1)
    } finally { physics.dispose() }
  })

  it('times takeoff, crosses the gap, climbs the ladder and takes the stairs both ways', async () => {
    const { physics, raw, state, pose, until, tap } = await course([0, 3.45, -1])
    try {
      raw.keys.w = true
      until(() => pose().z < -5.3)
      tap('arrowUp')
      until(() => state().airborne)
      expect(pose().z).toBeCloseTo(-6, 0)
      until(() => state().grounded && pose().z < -7.7)
      expect(pose().y).toBeGreaterThan(3.3)
      until(() => state().ladderPhase !== undefined, 600)
      raw.keys.arrowUp = true
      until(() => pose().z < -13 && state().grounded)
      raw.keys.arrowUp = false
      expect(pose().y).toBeGreaterThan(6.3)
      until(() => pose().z < -28, 300)
      expect(pose().y).toBeCloseTo(0.94, 1)
      raw.keys.w = false
      raw.keys.s = true
      until(() => state().ladderPhase !== undefined, 600)
      raw.keys.arrowDown = true
      until(() => pose().z > -16, 300)
      raw.keys.arrowDown = false
      expect(pose().y).toBeGreaterThan(6.3)
    } finally { physics.dispose() }
  })
})
