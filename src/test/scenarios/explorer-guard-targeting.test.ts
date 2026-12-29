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
  let blocked = false
  return {
    positions,
    setBlocked(value: boolean) { blocked = value },
    getWorldPosition: (id: string) => positions[id] ?? null,
    raycast: () => ({ hit: blocked, entityId: blocked ? 'wall' : null }),
    vec: { getForwardVector: () => [0, 0, -1] },
  }
}

describe.each(['foundry-car-detection', 'nox-guard-detection', 'hauler-guard-detection'])('%s', (key) => {
  it('pursues only the current player even when another candidate is closer', () => {
    const detect = transformer(key)
    const input = guard(), state = {}, api = sensors()
    api.positions['plaza-coupe'] = [0, 0, -3]
    expect(detect(input, state, api).targetLabel).toBe('explorer')
    expect(input.target?.label).toBe('explorer')
    expect(input.target?.pose.position[2]).toBeLessThan(0)
    if (key !== 'hauler-guard-detection') expect(input.modelLookAt?.nodeName).toBe('Head')
    else expect(input.modelLookAt?.nodeName).toBe('Turret')

    input.controlledEntityId = 'plaza-coupe'
    expect(detect(input, state, api).targetLabel).toBe('car')
    input.controlledEntityId = 'other-avatar'
    api.setBlocked(true)
    input.target = undefined
    expect(detect(input, state, api, 1).targetLabel).toBeUndefined()
    expect(input.target).toBeUndefined()
    api.setBlocked(false)
    expect(detect(input, state, api).targetLabel).toBe('explorer')
    api.setBlocked(true)
    input.target = undefined
    expect(detect(input, state, api, 1).targetLabel).toBe('explorer')
    input.target = undefined
    expect(detect(input, state, api, 4).targetLabel).toBeUndefined()
    expect(input.target).toBeUndefined()
  })

  it('does not pursue anyone without a player or while manually controlled', () => {
    const input = guard()
    input.controlledEntityId = null
    expect(transformer(key)(input, {}, sensors()).targetLabel).toBeUndefined()
    input.controlledEntityId = 'explorer-player'
    input.isControlled = true
    expect(transformer(key)(input, {}, sensors()).targetLabel).toBeUndefined()
    expect(input.target).toBeUndefined()
  })
})

it('keeps the car interaction inactive while following the explorer', () => {
  const input = guard()
  input.target = { label: 'explorer', pose: { position: [0, 0, -5] } }
  input.modelLookAt = { nodeName: 'Head', position: [0, 0, -5] }
  const state = {}
  expect(transformer('nox-guard-car-lift')(input, state, sensors())).toEqual({})
})

it('wakes near the explorer even when another avatar is controlled', () => {
  const input = { ...guard(), controlledEntityId: 'plaza-coupe' }
  const api = sensors()
  api.positions['plaza-coupe'] = [200, 0, 0]
  const state = {}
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
  const nox = at('myth-landmark-vine-emissary', [0, 6.25, 0])
  const explorer = at('explorer-player', [0, 0.93, -20])
  const car = at('plaza-coupe', [300, 0, 0])
  const floor = { id: 'floor', bodyType: 'static' as const, position: [0, -0.5, 0] as [number, number, number],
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
    expect(physics.getBody(nox.id)!.translation().z).toBeLessThan(-1)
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

it('damages the current player on contact and respawns after a defeat from any attack', () => {
  const script = world.scripts!['explorer-guard-contact']!
  expect(script.event).toBe('onTimer')
  if (script.event !== 'onTimer') throw new Error('Expected timer')
  expect(script.interval).toBe(0.75)
  const run = new Function('ctx', script.source) as (ctx: object) => void
  let damage = 0
  let avatar: string | null = 'plaza-coupe'
  const positions: Record<string, number[]> = {
    'explorer-player': [0, 1, 0],
    'plaza-coupe': [0, 1, 0],
    'myth-landmark-vine-emissary': [4.5, 6, 0],
    'nocturne_district_00147': [100, 4, 0],
  }
  const ctx = {
    entity: { id: 'explorer-player' },
    getCurrentAvatar: () => avatar,
    getPosition: (id: string) => positions[id] ?? null,
    getEntity: (id: string) => world.entities.find(entity => entity.id === id),
    getDamage: () => damage,
    setDamage: (value: number) => { damage = value },
    setPosition: vi.fn(),
    snackbar: vi.fn(),
  }
  run(ctx)
  expect(damage).toBe(10)
  damage = 90
  run(ctx)
  expect(ctx.setPosition).toHaveBeenCalledWith('plaza-coupe', ...world.entities.find(entity => entity.id === 'plaza-coupe')!.position!)
  expect(damage).toBe(0)

  avatar = 'explorer-player'
  run(ctx)
  expect(damage).toBe(10)
  damage = 100
  positions['myth-landmark-vine-emissary'] = [4.5, 100, 0]
  run(ctx)
  expect(ctx.setPosition).toHaveBeenCalledWith('explorer-player', 21, 1.055, 68)
  expect(damage).toBe(0)
  run(ctx)
  expect(damage).toBe(0)
  avatar = null
  run(ctx)
  expect(damage).toBe(0)
})
