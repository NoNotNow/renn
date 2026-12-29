import { beforeAll, expect, it } from 'vitest'
import * as THREE from 'three'
import { readFileSync } from 'node:fs'
import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { createTransformerChain } from '@/transformers/transformerRegistry'
import type { EntityWorldPoseGetter, RawInput } from '@/types/transformer'
import type { RennWorld } from '@/types/world'

beforeAll(async () => { await initRapier() })

async function createExplorer() {
  const source = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
  const entity = { ...source.entities.find(e => e.id === 'explorer-player')!, position: [0, 1, 0] as [number, number, number] }
  const floor = { id: 'floor', bodyType: 'static' as const, position: [0, -0.5, 0] as [number, number, number],
    shape: { type: 'box' as const, width: 100, height: 1, depth: 100 } }
  const world: RennWorld = { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities: [entity, floor], transformers: source.transformers }
  const loaded = world.entities.map(entity => ({ entity, mesh: new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()) }))
  const controlled = { current: entity.id as string | null }
  const raw: RawInput = {
    keys: { w: true, a: false, s: false, d: false, space: false, shift: false,
      arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false },
    wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 }, lookYaw: 0,
  }
  const physics = await createPhysicsWorld(world, loaded)
  const registry = RenderItemRegistry.create(loaded, physics, () => raw, controlled, world.transformers)
  const configs = entity.transformers!.map(id => world.transformers![id]!)
  const chain = await createTransformerChain(configs, () => raw, entity,
    (id) => (registry as unknown as { getEntityWorldPoseForTransformers: EntityWorldPoseGetter })
      .getEntityWorldPoseForTransformers(id), controlled)
  registry.get(entity.id)!.transformerChain = chain!
  registry.markTransformerSetDirty()
  const step = () => { registry.executeTransformers(1 / 60); physics.step(1 / 60); registry.syncFromPhysics(1 / 60) }
  return { raw, physics, step, body: physics.getBody(entity.id)!, dispose: () => { registry.clear(); physics.dispose() } }
}

it('ignores Explorer steering and braking in flight and accepts controls after landing', async () => {
  const neutral = await createExplorer()
  const steering = await createExplorer()
  try {
    for (const runtime of [neutral, steering]) {
      for (let i = 0; i < 10; i++) runtime.step()
      for (let i = 0; i < 30; i++) runtime.step()
      runtime.raw.keys.arrowUp = true
      runtime.step()
      expect(runtime.physics.getCharacterMotionState('explorer-player')?.airborne).toBe(true)
      runtime.raw.keys.arrowUp = false
      runtime.raw.keys.w = false
    }
    steering.raw.keys.s = true
    steering.raw.keys.a = true
    steering.raw.lookYaw = 4
    for (let i = 0; i < 20; i++) { neutral.step(); steering.step() }
    const a = neutral.body.translation(), b = steering.body.translation()
    expect(b.x).toBeCloseTo(a.x, 4)
    expect(b.y).toBeCloseTo(a.y, 4)
    expect(b.z).toBeCloseTo(a.z, 4)
    const qa = neutral.body.rotation(), qb = steering.body.rotation()
    expect([qb.x, qb.y, qb.z, qb.w]).toEqual([qa.x, qa.y, qa.z, qa.w])
    expect(Math.abs(a.z)).toBeGreaterThan(1)
    for (let i = 0; i < 240; i++) { neutral.step(); steering.step() }
    expect(steering.physics.getCharacterMotionState('explorer-player')?.grounded).toBe(true)
    const start = steering.body.translation()
    for (let i = 0; i < 20; i++) steering.step()
    const end = steering.body.translation()
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeGreaterThan(0.1)
  } finally { neutral.dispose(); steering.dispose() }
})
