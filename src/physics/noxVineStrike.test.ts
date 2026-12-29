import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

type StrikeParams = { throwUpSpeed: number }
type StrikeInput = {
  entityId: string
  controlledEntityId: string
  position: number[]
  rotation: number[]
  target: { label: string; pose: { position: number[]; rotation: number[] } }
  modelLookAt?: { nodeName: string; position: number[] }
  modelReach?: object
  modelGrab?: { targetId: string }
  modelThrow?: { targetId: string; velocity: number[] }
  grabbedEntityId?: string
}

const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as {
  transformers: Record<string, { code: string; params: StrikeParams }>
}

function strike() {
  const config = world.transformers['nox-vine-strike']
  const transform = new Function(config.code + '; return transform')() as (
    input: StrikeInput, dt: number, params: StrikeParams, state: Record<string, unknown>, api: object,
  ) => object
  const state = {}
  const input: StrikeInput = {
    entityId: 'nox', controlledEntityId: 'explorer-player',
    position: [0, 6, 0], rotation: [0, 0, 0],
    target: { label: 'explorer', pose: { position: [0, 6, -4], rotation: [0, 0, 0] } },
    modelLookAt: { nodeName: 'Head', position: [0, 1, -4] },
  }
  const entities: Record<string, { model?: string; characterRef?: string }> = {
    'explorer-player': { characterRef: 'explorer-fast', model: 'global-explorer-model' },
    'plaza-coupe': { model: 'plaza-coupe' },
    'another-player': { characterRef: 'explorer' },
  }
  const api = {
    getEntity: (id: string) => entities[id],
    getWorldPosition: (id: string) => {
      if (!id) throw new Error('Expected a human id')
      return input.modelLookAt?.position ?? null
    },
  }
  const tick = (dt = 1 / 60) => {
    delete input.modelGrab
    delete input.modelThrow
    delete input.modelReach
    transform(input, dt, config.params, state, api)
  }
  return { input, state, config, tick, entities }
}

describe('Nox vine strike', () => {
  it('winds up, reaches for the current player, pulls them in and releases', () => {
    const { input, config, tick } = strike()
    tick()
    expect(input.modelGrab).toBeUndefined()
    expect(input.modelReach).toBeDefined()
    for (let i = 0; i < 80 && !input.modelGrab; i++) tick()
    expect(input.modelGrab).toMatchObject({
      targetId: 'explorer-player', socketName: 'GrabSocket', allowKinematic: true,
    })
    input.grabbedEntityId = 'explorer-player'
    for (let i = 0; i < 120 && !input.modelThrow; i++) tick()
    expect(input.modelThrow?.targetId).toBe('explorer-player')
    expect(input.modelThrow?.velocity[1]).toBe(config.params.throwUpSpeed)
    expect(input.modelGrab).toBeUndefined()
  })

  it('attacks the human rather than the controlled vehicle, and stops if the human disappears', () => {
    const { input, tick, entities } = strike()
    input.controlledEntityId = 'plaza-coupe'
    tick()
    expect(input.modelReach).toBeDefined()
    for (let i = 0; i < 80 && !input.modelGrab; i++) tick()
    expect(input.modelGrab?.targetId).toBe('explorer-player')
    input.grabbedEntityId = 'explorer-player'
    tick()
    delete entities['explorer-player']
    delete input.modelLookAt
    for (let i = 0; i < 90; i++) {
      tick()
      expect(input.modelGrab).toBeUndefined()
      expect(input.modelThrow).toBeUndefined()
      expect(input.modelReach).toBeUndefined()
    }
  })

  it('does not attack a distant human', () => {
    const { input, tick } = strike()
    input.modelLookAt!.position[2] = -100
    for (let i = 0; i < 90; i++) { tick(); expect(input.modelGrab).toBeUndefined() }
  })

  it('abandons a strike when the controlled human changes before contact', () => {
    const { input, tick } = strike()
    tick(0.2)
    input.controlledEntityId = 'another-player'
    tick()
    expect(input.modelGrab).toBeUndefined()
    expect(input.modelReach).toBeUndefined()
  })
})
