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
    input: StrikeInput, dt: number, params: StrikeParams, state: Record<string, unknown>,
  ) => object
  const state = {}
  const input: StrikeInput = {
    entityId: 'nox', controlledEntityId: 'explorer-player',
    position: [0, 6, 0], rotation: [0, 0, 0],
    target: { label: 'explorer', pose: { position: [0, 6, -4], rotation: [0, 0, 0] } },
    modelLookAt: { nodeName: 'Head', position: [0, 1, -4] },
  }
  const tick = (dt = 1 / 60) => {
    delete input.modelGrab
    delete input.modelThrow
    delete input.modelReach
    transform(input, dt, config.params, state)
  }
  return { input, state, config, tick }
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

  it('does not attack a different avatar after control changes or a distant player', () => {
    const { input, tick } = strike()
    input.controlledEntityId = 'plaza-coupe'
    input.target.label = 'car'
    for (let i = 0; i < 90; i++) { tick(); expect(input.modelGrab).toBeUndefined() }
    input.controlledEntityId = 'explorer-player'
    input.target.label = 'explorer'
    input.modelLookAt!.position[2] = -100
    for (let i = 0; i < 90; i++) { tick(); expect(input.modelGrab).toBeUndefined() }
  })

  it('abandons a strike when the player changes before contact', () => {
    const { input, tick } = strike()
    tick(0.2)
    input.controlledEntityId = 'another-player'
    delete input.modelLookAt
    for (let i = 0; i < 90; i++) { tick(); expect(input.modelGrab).toBeUndefined() }
  })
})
