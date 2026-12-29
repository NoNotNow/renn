import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

type Vec = [number, number, number]
type Target = { label: string; pose: { position: Vec; rotation: Vec }; speed: number }
type Input = {
  entityId: string
  controlledEntityId: string | null
  isControlled: boolean
  position: Vec
  rotation: Vec
  target?: Target
  modelLookAt?: unknown
}
type Config = { code: string; params: Record<string, unknown> }
const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as {
  transformers: Record<string, Config>
  entities: { id: string; position: Vec }[]
}

const guards = [
  ['myth-landmark-vine-emissary', 'nox-guard-detection'],
  ['nocturne_district_00147', 'hauler-guard-detection'],
  ['baked-visual-nocturne-sentinel-west', 'foundry-car-detection'],
  ['baked-visual-nocturne-sentinel-east', 'additional-robot-guard-chase'],
  ['nocturne_district_00145', 'additional-robot-guard-chase'],
  ['foundry-maintenance-drone-west', 'additional-robot-guard-chase'],
  ['foundry-maintenance-drone-east', 'additional-robot-guard-chase'],
] as const

function scenario(id: string, key: string) {
  const config = world.transformers[key]!
  const home = world.entities.find(e => e.id === id)!.position
  const transform = new Function(`${config.code}; return transform`)() as (
    input: Input, dt: number, params: object, state: object, api: object,
  ) => unknown
  const input: Input = {
    entityId: id, controlledEntityId: 'explorer-player', isControlled: false,
    position: [...home], rotation: [0, 0, 0],
  }
  const state = {}
  const entities: Record<string, object> = {
    'explorer-player': { characterRef: 'explorer-fast' }, 'plaza-coupe': { model: 'car' },
  }
  const positions: Record<string, Vec> = {
    'explorer-player': [home[0], home[1] - 4, home[2] - 10],
    'plaza-coupe': [home[0], home[1] - 4, home[2] - 2],
  }
  const api = {
    getEntity: (key: string) => entities[key],
    getWorldPosition: (key: string) => positions[key] ?? null,
    vec: { getForwardVector: (rotation: Vec) => [-Math.sin(rotation[1]), 0, -Math.cos(rotation[1])] },
  }
  const tick = () => {
    input.target = undefined
    input.modelLookAt = undefined
    transform(input, 1 / 60, config.params, state, api)
    return input.target as Target | undefined
  }
  const placeHuman = (distance: number) => {
    positions['explorer-player'] = [home[0], home[1] - 4, home[2] - distance]
  }
  const placeGuard = (distance: number) => {
    input.position = [home[0], home[1], home[2] - distance]
  }
  return { home, input, state, entities, positions, tick, placeHuman, placeGuard }
}

describe.each(guards)('%s territorial behavior', (id, key) => {
  it('engages nearby humans, returns when they leave, and reacquires after returning', () => {
    const sim = scenario(id, key)
    expect(sim.tick()?.label).toBe('explorer')
    sim.placeGuard(16)
    sim.placeHuman(60)
    const returning = sim.tick()
    expect(returning).toBeDefined()
    expect(returning?.label).not.toBe('explorer')
    expect(Math.abs(returning!.pose.rotation[1])).toBeCloseTo(Math.PI, 5)
    expect(sim.input.modelLookAt).toBeUndefined()
    // A re-entering human does not interrupt the trip home.
    sim.placeHuman(8)
    expect(sim.tick()?.label).not.toBe('explorer')
    sim.placeGuard(0)
    expect(sim.tick()?.label).toBe('explorer')
  })

  it('does not start a pursuit beyond its territory or target an empty car', () => {
    const sim = scenario(id, key)
    sim.placeHuman(100)
    expect(sim.tick()?.label).not.toBe('explorer')
    delete sim.entities['explorer-player']
    expect(sim.tick()?.label).not.toBe('explorer')
    expect(sim.input.modelLookAt).toBeUndefined()
  })

  it('returns if the guard exceeds its pursuit limit and allows manual control', () => {
    const sim = scenario(id, key)
    expect(sim.tick()?.label).toBe('explorer')
    sim.placeGuard(60)
    expect(sim.tick()?.label).not.toBe('explorer')
    sim.input.isControlled = true
    expect(sim.tick()).toBeUndefined()
    expect(sim.input.modelLookAt).toBeUndefined()
  })
})

describe('Nox and the controlled car', () => {
  it.each([[100, 0, 0], [0, 20, 0]])(
    'does not pursue a car when the human is separated by %s, %s, %s',
    (x, y, z) => {
      const sim = scenario('myth-landmark-vine-emissary', 'nox-guard-detection')
      sim.input.controlledEntityId = 'plaza-coupe'
      sim.positions['plaza-coupe'] = [sim.home[0], sim.home[1] - 4, sim.home[2] - 10]
      const car = sim.positions['plaza-coupe']!
      sim.positions['explorer-player'] = [car[0] + x, car[1] + y, car[2] + z]
      const target = sim.tick()
      // A distant human may be pursued on foot, but the car must not be used as its position.
      expect(target?.label).not.toBe('car')
      expect(sim.input.modelLookAt).not.toEqual({ nodeName: 'Head', position: car })
    },
  )
})
