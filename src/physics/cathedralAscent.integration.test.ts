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

describe('Sky Steps cathedral ascent', () => {
  async function course(position: [number, number, number], yaw = 0) {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/sky_steps/world.json', 'utf8')))
    const runner = world.entities.find(e => e.id === 'runner')!
    runner.position = position
    if (yaw) runner.rotation = [0, yaw, 0]
    const { physics, raw, tick, id } = await controls(world, runner)
    const pose = () => physics.getBody(id)!.translation()
    const state = () => physics.getCharacterMotionState(id)!
    const until = (ready: () => boolean, frames = 400, label = 'step') => {
      for (let i = 0; i < frames && !ready(); i++) {
        if (label === 'ladder attach') {
          const p = pose()
          raw.keys.arrowUp = world.entities.some(e => e.ladder && e.position &&
            Math.abs(p.x - e.position[0]) < 0.65 && p.z >= e.position[2] && p.z - e.position[2] < 0.9 &&
            Math.abs(p.y - e.position[1]) < (e.shape?.type === 'box' ? e.shape.height / 2 : 0) + 1)
        }
        tick()
      }
      expect(ready(), label + ' ' + JSON.stringify({ position: pose(), motion: state() })).toBe(true)
    }
    const tap = (key: 'space' | 'arrowUp' | 'arrowLeft' | 'arrowRight') => {
      raw.keys[key] = true
      tick()
      raw.keys[key] = false
      tick()
    }
    return { physics, raw, tick, state, pose, until, tap }
  }

  it('sits on the niche bench of the rest deck', async () => {
    const { physics, raw, tick, state, tap } = await course([-7.8, 10.035, -27.3])
    try {
      tap('space')
      expect(state().sitting).toBe(true)
      expect(state().seatPose?.y).toBeGreaterThan(10.5)
      raw.keys.space = true
      tick()
      raw.keys.space = false
      for (let i = 0; i < 30 && state().sitting; i++) tick()
      expect(state().sitting).toBe(false)
    } finally { physics.dispose() }
  })

  it('carries the tribune shimmy around its west corner on the shipped layout', async () => {
    const { physics, raw, state, pose, tick, tap, until } = await course([-13, 0.95, 6.8])
    try {
      // Stages 1-5 of the main route, up to the tribune catch at 11.608.
      raw.keys.w = true
      until(() => pose().z < 0.4, 400, 'stair top')
      until(() => state().ladderPhase !== undefined, 300, 'ladder attach')
      raw.keys.arrowUp = true
      until(() => pose().z < -4.2 && state().grounded, 400, 'ladder exit')
      raw.keys.arrowUp = false
      until(() => pose().z < -8.35, 300, 'gallery end')
      for (const far of [-13.4, -18.4, -23.4]) {
        tap('arrowUp')
        until(() => pose().z < far && state().grounded, 300, 'gap landed')
      }
      tap('arrowUp')
      until(() => state().mantle?.phase === 'hang', 200, 'cornice hang')
      raw.keys.arrowRight = true
      until(() => Math.abs(state().mantle?.shimmy ?? 0) > 2.7, 700, 'cornice shimmy')
      raw.keys.arrowRight = false
      tap('arrowUp')
      until(() => state().grounded, 200, 'cornice pull up')
      raw.keys.w = true
      until(() => pose().z < -28.2, 300, 'rest deck edge')
      raw.keys.w = false
      tap('arrowUp')
      until(() => state().mantle?.phase === 'hang', 200, 'tribune hang')
      const yaw = () => {
        const q = physics.getBody('runner')!.rotation()
        const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y))
        return Math.atan2(-fx, -fz)
      }
      const start = pose()
      const startYaw = yaw()
      expect(startYaw).toBeCloseTo(0, 3)
      // Hand-over-hand west along the tribune lip until its free west end.
      raw.keys.arrowLeft = true
      let turned = false, steps = 0, last = { ...start }
      for (let i = 0; i < 900 && !turned; i++) {
        tick()
        // The whole transfer stays a hang: no re-grab, no pull-up.
        expect(state().mantle?.phase, 'frame ' + i).toBe('hang')
        const now = pose()
        const step = Math.hypot(now.x - last.x, now.y - last.y, now.z - last.z)
        // Only the turn is bounded: the shimmy itself is a steady hand-over-hand walk.
        if (Math.abs(yaw() - startYaw) > 1e-6) {
          expect(step, 'frame ' + i).toBeLessThan(0.06)
          steps = Math.max(steps, step)
        }
        last = { ...now }
        turned = startYaw - yaw() > Math.PI / 2 - 0.06
      }
      expect(turned, JSON.stringify({ pose: pose(), motion: state() })).toBe(true)
      raw.keys.arrowLeft = false
      // The body has swung onto the tribune's west face at the same lip height.
      expect(pose().x).toBeLessThan(-12.9)
      expect(pose().z).toBeLessThan(-29)
      expect(Math.abs(pose().y - start.y)).toBeLessThan(0.2)
      expect(steps).toBeLessThan(0.06)
      for (let i = 0; i < 20; i++) {
        tick()
        expect(state().mantle?.phase).toBe('hang')
      }
    } finally { physics.dispose() }
  })

  it('climbs the west staircase, the ladder, the gaps, shimmies the cornice and reaches the tribune', async () => {
    const { physics, raw, state, pose, until, tap } = await course([-13, 0.95, 6.8])
    try {
      // Stage 1: running staircase 0 -> 3.0.
      raw.keys.w = true
      until(() => pose().z < 0.4, 400, 'stair top')
      // Stage 2: ladder 3.0 -> 6.0.
      until(() => state().ladderPhase !== undefined, 300, 'ladder attach')
      raw.keys.arrowUp = true
      until(() => pose().z < -4.2 && state().grounded, 400, 'ladder exit')
      raw.keys.arrowUp = false
      // Stage 3: three gap jumps.
      until(() => pose().z < -8.35, 300, 'gallery end')
      tap('arrowUp')
      until(() => pose().z < -13.4 && state().grounded, 300, 'gap 1 landed')
      tap('arrowUp')
      until(() => pose().z < -18.4 && state().grounded, 300, 'gap 2 landed')
      tap('arrowUp')
      until(() => pose().z < -23.4 && state().grounded, 300, 'gap 3 landed')
      // Stage 4: jump to the cornice lip at 9.1 and shimmy east over the rest deck.
      tap('arrowUp')
      until(() => state().mantle?.phase === 'hang', 200, 'cornice hang')
      raw.keys.w = false
      raw.keys.arrowRight = true
      const start = pose()
      until(() => pose().x - start.x > 2.9, 700, 'shimmy')
      raw.keys.arrowRight = false
      expect(Math.abs(state().mantle?.shimmy ?? 0)).toBeGreaterThan(2.7)
      tap('arrowUp')
      until(() => state().grounded, 200, 'cornice pull up')
      // Rest deck: the west lane stays clear of the niche bench.
      raw.keys.w = true
      until(() => pose().z < -28.2, 300, 'rest deck edge')
      raw.keys.w = false
      // Stage 5: jump to the high tribune lip at 11.608.
      tap('arrowUp')
      until(() => state().mantle?.phase === 'hang', 200, 'tribune hang')
      tap('arrowUp')
      until(() => state().grounded && pose().y > 12.4, 300, 'tribune top')
      expect(pose().y).toBeGreaterThan(12.4)
      expect(pose().z).toBeLessThan(-29)
    } finally { physics.dispose() }
  })
})
