import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as {
  transformers: Record<string, { code: string; params: object }>
}
const config = world.transformers['hauler-guard-grab']

type Input = {
  entityId: string
  controlledEntityId: string | null
  position: number[]
  rotation: number[]
  target?: { label: string }
  grabbedEntityId?: string
  modelGrab?: { targetId?: string }
  modelThrow?: { targetId: string; velocity: number[] }
  modelJoint?: { nodeName: string; yaw: number; pitch: number }
}
const transform = new Function(config.code + '; return transform')() as (
  input: Input, dt: number, params: object, state: object, api: object,
) => object

function scenario() {
  const input: Input = {
    entityId: 'hauler', controlledEntityId: 'explorer-player', position: [0, 4, 0],
    rotation: [0, 0, 0], target: { label: 'explorer' },
  }
  const state = {}
  const positions: Record<string, number[]> = { 'explorer-player': [0, 1, -8], car: [0, 1, -3] }
  const api = {
    getWorldPosition: (id: string) => positions[id] ?? null,
    getEntity: (id: string) => !positions[id] ? undefined : id === 'explorer-player' ? { model: 'global-explorer-model' } : { model: 'car-model' },
    vec: { getForwardVector: () => [0, 0, -1] },
  }
  const tick = () => {
    delete input.modelGrab
    delete input.modelThrow
    delete input.modelJoint
    transform(input, 1 / 60, config.params, state, api)
  }
  return { input, tick, positions }
}

describe('tracked guard attack', () => {
  it('grabs the human, swings the arm and throws them', () => {
    const { input, tick } = scenario()
    tick()
    expect(input.modelGrab?.targetId).toBe('explorer-player')
    input.grabbedEntityId = 'explorer-player'
    const angles: number[] = []
    for (let i = 0; i < 250 && !input.modelThrow; i++) {
      tick()
      if (input.modelJoint?.nodeName === 'Arm') angles.push(input.modelJoint.yaw)
    }
    expect(Math.max(...angles) - Math.min(...angles)).toBeGreaterThan(0.5)
    expect(input.modelThrow?.targetId).toBe('explorer-player')
    expect(input.modelThrow!.velocity[1]).toBeGreaterThan(0)
    expect(Math.hypot(input.modelThrow!.velocity[0], input.modelThrow!.velocity[2])).toBeGreaterThan(0)
  })

  it('never grabs a car or a previous player after control changes', () => {
    const { input, tick, positions } = scenario()
    input.controlledEntityId = 'car'
    input.target = { label: 'car' }
    tick()
    expect(input.modelGrab?.targetId).not.toBe('car')
    input.grabbedEntityId = 'explorer-player'
    delete positions['explorer-player']
    input.controlledEntityId = null
    tick()
    expect(input.modelGrab).toBeUndefined()
    expect(input.modelThrow).toBeUndefined()
  })
})
