import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { createTransformerChain } from '@/transformers/transformerRegistry'
import type { EntityWorldPoseGetter } from '@/types/transformer'
import type { RennWorld } from '@/types/world'

const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)

type GuardInput = {
  entityId: string
  isControlled: boolean
  controlledEntityId: string | null
  position: number[]
  rotation: number[]
  target?: { label: string; pose: { position: number[] } }
  modelLookAt?: { nodeName: string; position: number[] }
}

function transformer(key: string) {
  const config = world.transformers![key]!
  const transform = new Function(`${config.code}; return transform`)() as (
    input: GuardInput, dt: number, params: object, state: object, api: object,
  ) => { targetLabel?: string }
  return (input: GuardInput, state: object, api: object, dt = 1 / 60) =>
    transform(input, dt, config.params!, state, api)
}

function guard(): GuardInput {
  return { entityId: 'guard', isControlled: false, controlledEntityId: 'explorer-player', position: [0, 0, 0], rotation: [0, 0, 0] }
}

function sensors() {
  const positions: Record<string, number[]> = {
    'plaza-coupe': [0, 0, -40], 'explorer-player': [0, 0, -10], 'other-avatar': [0, 0, -15],
  }
  const entities: Record<string, { model?: string; characterRef?: string }> = {
    'plaza-coupe': { model: 'plaza-coupe' },
    'explorer-player': { model: 'global-explorer-model', characterRef: 'explorer-fast' },
    'other-avatar': { characterRef: 'explorer' },
  }
  return {
    positions, entities,
    getEntity: (id: string) => entities[id],
    getWorldPosition: (id: string) => positions[id] ?? null,
    raycast: () => ({ hit: true, entityId: 'wall' }),
    vec: { getForwardVector: () => [0, 0, -1] },
  }
}

const guardKeys = [
  ['foundry-car-detection', 'baked-visual-nocturne-sentinel-west'],
  ['nox-guard-detection', 'myth-landmark-vine-emissary'],
  ['hauler-guard-detection', 'nocturne_district_00147'],
] as const

describe.each(guardKeys)('%s', (key, id) => {
  function localGuard() {
    const home = world.entities.find(entity => entity.id === id)!.position!
    const input = { ...guard(), entityId: id, position: [...home], controlledEntityId: 'plaza-coupe' }
    const api = sensors()
    api.positions['explorer-player'] = [home[0], home[1] - 4, home[2] - 10]
    api.positions['plaza-coupe'] = [...api.positions['explorer-player']]
    return { home, input, api, state: {} }
  }

  it('pursues its designated target and abandons a distant target', () => {
    const detect = transformer(key)
    const { home, input, api, state } = localGuard()
    expect(detect(input, state, api).targetLabel).toBe(key === 'hauler-guard-detection' ? 'explorer' : 'car')
    expect(state).toMatchObject({ targetId: key === 'foundry-car-detection' ? 'plaza-coupe' : 'explorer-player' })
    api.positions['explorer-player'] = [home[0], home[1], home[2] - 500]
    api.positions['plaza-coupe'] = [...api.positions['explorer-player']]
    detect(input, state, api)
    // Returning guards may have a home target, but never a pursuit target.
    expect(input.target?.label).not.toBe('explorer')
    expect(input.modelLookAt).toBeUndefined()
  })

  it('switches to the controlled human and clears targets when no human remains', () => {
    const detect = transformer(key)
    const { home, input, api, state } = localGuard()
    api.positions['other-avatar'] = [home[0], home[1] - 4, home[2] - 12]
    detect(input, state, api)
    input.controlledEntityId = 'other-avatar'
    expect(detect(input, state, api).targetLabel).toBe('explorer')
    expect(state).toMatchObject({ targetId: 'other-avatar' })
    input.controlledEntityId = 'plaza-coupe'
    delete api.entities['explorer-player']
    if (key === 'foundry-car-detection') delete api.entities['plaza-coupe']
    expect(detect(input, state, api).targetLabel).toBeUndefined()
    expect(input.modelLookAt).toBeUndefined()
  })

  it('does not pursue anyone while manually controlled', () => {
    const { input, api, state } = localGuard()
    input.isControlled = true
    expect(transformer(key)(input, state, api).targetLabel).toBeUndefined()
    expect(input.target?.label).not.toBe('explorer')
  })
})

it('wakes for a distant human even when a vehicle is controlled, and sleeps without one', () => {
  const input = { ...guard(), controlledEntityId: 'plaza-coupe' }
  const api = sensors()
  api.positions['explorer-player'] = [500, 0, 0]
  const state = {}
  transformer('guard-wake')(input, state, api)
  expect(state).toMatchObject({ awake: true })
  delete api.entities['explorer-player']
  transformer('guard-wake')(input, state, api)
  expect(state).toMatchObject({ awake: false })
  expect(input.target).toBeUndefined()
  input.isControlled = true
  transformer('guard-wake')(input, state, api)
  expect(state).toMatchObject({ awake: true })
})

it('moves the Nox guard toward the explorer through the physics pipeline', async () => {
  await initRapier()
  const at = (id: string, position: [number, number, number]) => ({
    ...world.entities.find((e) => e.id === id)!,
    position, rotation: [0, 0, 0] as [number, number, number],
    characterController: { maxStepHeight: 0.3, maxSlopeAngle: Math.PI / 4, snapToGroundDistance: 0.2 },
  })
  const nox = at('myth-landmark-vine-emissary', [-421, 9.86, -275])
  const explorer = at('explorer-player', [-421, 0.93, -295])
  const car = at('plaza-coupe', [300, 0, 0])
  const floor = { id: 'floor', bodyType: 'static' as const, position: [-421, -0.5, -275] as [number, number, number],
    shape: { type: 'box' as const, width: 100, height: 1, depth: 100 } }
  const entities = [nox, explorer, car, floor]
  const testWorld: RennWorld = {
    version: '1.0', world: { gravity: [0, -9.81, 0] }, entities, transformers: world.transformers,
  }
  const loaded = entities.map(entity => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    mesh.position.fromArray(entity.position!)
    return { entity, mesh }
  })
  const controlled = { current: explorer.id as string | null }
  const physics = await createPhysicsWorld(testWorld, loaded)
  const registry = RenderItemRegistry.create(loaded, physics, () => null, controlled, world.transformers)
  const configs = nox.transformers!.map(id => world.transformers![id]!)
  try {
    const chain = await createTransformerChain(configs, () => null, nox,
      (id) => (registry as unknown as { getEntityWorldPoseForTransformers: EntityWorldPoseGetter })
        .getEntityWorldPoseForTransformers(id), controlled)
    registry.get(nox.id)!.transformerChain = chain!
    registry.markTransformerSetDirty()
    const dt = 1 / 60
    physics.step(dt)
    registry.syncFromPhysics(dt)
    for (let i = 0; i < 60; i++) {
      registry.executeTransformers(dt)
      physics.step(dt)
      registry.syncFromPhysics(dt)
    }
    expect(physics.getBody(nox.id)!.translation().z).toBeLessThan(-276)
  } finally {
    physics.dispose()
    for (const { mesh } of loaded) {
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
})

it.each(['myth-landmark-vine-emissary', 'nocturne_district_00147', 'baked-visual-nocturne-sentinel-west'])(
  'follows the explorer in the authored scene: %s', async (guardId) => {
    await initRapier()
    const original = world.entities.find(e => e.id === guardId)!
    const [gx, gy, gz] = original.position!
    const yaw = original.rotation![1]
    const height = guardId === 'myth-landmark-vine-emissary' ? 12.48 : guardId === 'nocturne_district_00147' ? 7.5 : 13.8
    const start: [number, number, number] = [gx + 16 * Math.sin(yaw), gy - height / 2 + 0.925, gz + 16 * Math.cos(yaw)]
    const explorer = { ...world.entities.find(e => e.id === 'explorer-player')!, position: start }
    const scenery = world.entities.filter(e => {
      if ((e.bodyType ?? 'static') !== 'static' || !e.position) return false
      const shape = e.shape as { width?: number; depth?: number }
      return Math.hypot(e.position[0] - gx, e.position[2] - gz) < 130 ||
        Math.max(shape.width ?? 0, shape.depth ?? 0) > 250
    })
    const car = world.entities.find(e => e.id === 'plaza-coupe')!
    const entities = [...scenery, original, explorer, car]
    const geometry = new THREE.BoxGeometry()
    const material = new THREE.MeshBasicMaterial()
    const loaded = entities.map(entity => {
      const mesh = new THREE.Mesh(geometry, material)
      if (entity.position) mesh.position.fromArray(entity.position)
      if (entity.rotation) mesh.rotation.set(...entity.rotation)
      return { entity, mesh }
    })
    const testWorld: RennWorld = {
      version: '1.0', world: world.world, entities, transformers: world.transformers,
    }
    const controlled = { current: explorer.id as string | null }
    const physics = await createPhysicsWorld(testWorld, loaded)
    const registry = RenderItemRegistry.create(loaded, physics, () => null, controlled, world.transformers)
    try {
      const chain = await createTransformerChain(original.transformers!.map(id => world.transformers![id]!),
        () => null, original,
        (id) => (registry as unknown as { getEntityWorldPoseForTransformers: EntityWorldPoseGetter })
          .getEntityWorldPoseForTransformers(id), controlled)
      let followedExplorer = false
      let lastTarget = ''
      const execute = chain!.execute.bind(chain!)
      chain!.execute = (input, dt, trace) => {
        const output = execute(input, dt, trace)
        lastTarget = input.target?.label ?? ''
        if (lastTarget === 'explorer' && !input.modelFrozen) followedExplorer = true
        return output
      }
      registry.get(guardId)!.transformerChain = chain!
      registry.markTransformerSetDirty()
      const dt = 1 / 60
      physics.step(dt)
      registry.syncFromPhysics(dt)
      for (let i = 0; i < 900; i++) {
        registry.executeTransformers(dt)
        physics.step(dt)
        registry.syncFromPhysics(dt)
      }
      expect(followedExplorer, `last target: ${lastTarget}`).toBe(true)
      const p = physics.getBody(guardId)!.translation()
      const before = Math.hypot(gx - start[0], gz - start[2])
      const contactRadius = guardId === 'myth-landmark-vine-emissary' ? 5.3 : guardId === 'nocturne_district_00147' ? 5.8 : 4.5
      expect(Math.hypot(p.x - start[0], p.z - start[2])).toBeLessThan(contactRadius + 1)
      expect(Math.hypot(p.x - start[0], p.z - start[2])).toBeLessThan(before - 1)
    } finally {
      physics.dispose()
      geometry.dispose()
      material.dispose()
    }
  },
)

it('damages only the human on contact with every guard and never respawns a car', () => {
  const script = world.scripts!['explorer-guard-contact']!
  expect(script.event).toBe('onTimer')
  if (script.event !== 'onTimer') throw new Error('Expected timer')
  expect(script.interval).toBe(0.75)
  const run = new Function('ctx', script.source) as (ctx: object) => void
  let damage = 0
  let avatar: string | null = 'plaza-coupe'
  let sentinelHasFist = false
  const positions: Record<string, number[]> = {
    'explorer-player': [0, 1, 0], 'plaza-coupe': [100, 1, 0],
    'myth-landmark-vine-emissary': [100, 6, 0],
    'nocturne_district_00147': [100, 4, 0],
    'baked-visual-nocturne-sentinel-west': [100, 7, 0],
  }
  const ctx = {
    entity: { id: 'explorer-player' },
    interval: 0.75,
    getCurrentAvatar: () => avatar,
    getPosition: (id: string) => positions[id] ?? null,
    getEntity: (id: string) => {
      const entity = world.entities.find(entity => entity.id === id)
      if (id === 'baked-visual-nocturne-sentinel-west' && entity) {
        return { ...entity, scripts: sentinelHasFist ? ['foundry-sentinel-fist-strike'] : [] }
      }
      return entity
    },
    getDamage: () => damage,
    setDamage: (value: number) => { damage = value },
    setPosition: vi.fn(),
    snackbar: vi.fn(),
  }
  run(ctx)
  expect(damage).toBe(0)
  for (const id of ['myth-landmark-vine-emissary', 'nocturne_district_00147', 'baked-visual-nocturne-sentinel-west']) {
    positions[id] = [3, 5, 0]
    run(ctx)
    expect(damage).toBe(10)
    run(ctx)
    expect(damage).toBe(10)
    damage = 0
    positions[id] = [100, 5, 0]
    run(ctx)
  }
  sentinelHasFist = true
  positions['baked-visual-nocturne-sentinel-west'] = [3, 5, 0]
  run(ctx)
  expect(damage).toBe(0)
  positions['baked-visual-nocturne-sentinel-west'] = [100, 5, 0]
  positions['myth-landmark-vine-emissary'] = [3, 5, 0]
  damage = 90
  run(ctx)
  expect(ctx.setPosition).toHaveBeenCalledWith('explorer-player', 21, 1.055, 68)
  expect(ctx.setPosition).not.toHaveBeenCalledWith('plaza-coupe', expect.anything(), expect.anything(), expect.anything())
  expect(damage).toBe(0)
  avatar = null
  run(ctx)
  expect(damage).toBe(0)
})
