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
  const loaded = entities.map(e => ({ entity: e, mesh: new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()) }))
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

  it('mantles a ledge while running when Up is pressed', async () => {
    const { physics, raw, tick, id } = await setup(true)
    try {
      const body = physics.getBody(id)!
      raw.keys.w = true
      for (let i = 0; i < 90 && body.translation().z > -0.25; i++) tick()
      raw.keys.arrowUp = true
      tick()
      expect(physics.getCharacterMotionState(id)!.mantle).toBeDefined()
      for (let i = 0; i < 90 && physics.getCharacterMotionState(id)!.mantle; i++) tick()
      expect(physics.getCharacterMotionState(id)!.mantle).toBeUndefined()
      expect(body.translation().y).toBeGreaterThan(1.55)
      expect(body.translation().z).toBeLessThan(-0.9)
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
