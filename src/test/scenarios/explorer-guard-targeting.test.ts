import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { createTransformerChain } from '@/transformers/transformerRegistry'
import type { EntityWorldPoseGetter } from '@/types/transformer'
import type { RennWorld } from '@/types/world'

const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld

type GuardInput = {
  entityId: string
  isControlled: boolean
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
  return { entityId: 'guard', isControlled: false, position: [0, 0, 0], rotation: [0, 0, 0] }
}

function sensors() {
  const positions: Record<string, number[]> = {
    'plaza-coupe': [0, 0, -40], 'explorer-player': [0, 0, -10],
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

describe.each(['nox-guard-detection', 'hauler-guard-detection'])('%s', (key) => {
  it('selects the explorer or car and remembers the last visible position', () => {
    const detect = transformer(key)
    const input = guard(), state = {}, api = sensors()
    expect(detect(input, state, api).targetLabel).toBe('explorer')
    expect(input.target?.label).toBe('explorer')
    expect(input.target?.pose.position[2]).toBeLessThan(0)
    if (key === 'nox-guard-detection') expect(input.modelLookAt?.nodeName).toBe('Head')
    else expect(input.modelLookAt).toBeUndefined()

    api.positions['plaza-coupe'] = [0, 0, -3]
    expect(detect(input, state, api).targetLabel).toBe('car')
    api.setBlocked(true)
    input.target = undefined
    input.modelLookAt = undefined
    expect(detect(input, state, api, 1).targetLabel).toBe('car')
    input.target = undefined
    expect(detect(input, state, api, 4).targetLabel).toBeUndefined()
    expect(input.target).toBeUndefined()
  })

  it('does not pursue while the guard is manually controlled', () => {
    const input = guard()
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
    characterController: { maxStepHeight: 0.3, maxSlopeAngle: Math.PI / 4, snapToGroundDistance: 0.2, gravityScale: 0 },
  })
  const nox = at('myth-landmark-vine-emissary', [0, 0, 0])
  const explorer = at('explorer-player', [0, 0, -20])
  const car = at('plaza-coupe', [300, 0, 0])
  const entities = [nox, explorer, car]
  const testWorld: RennWorld = {
    version: '1.0', world: { gravity: [0, 0, 0] }, entities, transformers: world.transformers,
  }
  const loaded = entities.map(entity => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    mesh.position.fromArray(entity.position!)
    return { entity, mesh }
  })
  const controlled = { current: explorer.id as string | null }
  const physics = await createPhysicsWorld(testWorld, loaded)
  const registry = RenderItemRegistry.create(loaded, physics, () => null, controlled, world.transformers)
  const configs = ['nox-guard-detection', 'guard-wake', 'nox-guard-running'].map(id => world.transformers![id]!)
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
