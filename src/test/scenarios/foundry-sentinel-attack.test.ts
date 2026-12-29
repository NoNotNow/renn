import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { CustomCodeTransformer } from '@/transformers/customCodeTransformer'
import { createMockTransformInput } from '@/test/helpers/transformer'
import type { TransformerConfig } from '@/types/transformer'

const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as {
  scripts: Record<string, { source: string }>
  transformers: Record<string, TransformerConfig>
  entities: { id: string; scripts?: string[] }[]
}
const sentinel = 'baked-visual-nocturne-sentinel-west'
const attackId = 'foundry-sentinel-fist-strike'

function makeAttack() {
  const walker = new CustomCodeTransformer(world.transformers['foundry-walker-movement']!)
  const positions: Record<string, number[]> = {
    [sentinel]: [0, 7.3, 0],
    'explorer-player': [3.1, 1, -2.33],
    'plaza-coupe': [3.1, 1, -2.33],
    other: [20, 1, 0],
  }
  let player: string | null = 'explorer-player'
  let humanExists = true
  let damage = 0
  const ctx = {
    entity: { id: sentinel },
    dt: 0,
    getCurrentAvatar: () => player,
    getEntity: (id: string) => id === 'explorer-player'
      ? humanExists ? { id, characterRef: 'explorer-fast' } : null
      : id === 'plaza-coupe' ? { id, model: 'plaza-coupe' }
      : id === 'other' ? { id, model: 'global-explorer-model' } : null,
    getPosition: (id: string) => positions[id] ?? null,
    getForwardVector: () => [0, 0, -1],
    getDamage: () => damage,
    setDamage: vi.fn((value: number) => { damage = value }),
    setTransformerParam: (id: string, type: string, name: string, value: unknown) => {
      expect(id).toBe(sentinel)
      expect(type).toBe('custom')
      walker.setParams({ [name]: value })
    },
  }
  const source = execFileSync('python3', ['-c',
    "import runpy; print(runpy.run_path('scripts/update-foundry-sentinel.py')['ATTACK_CODE'])",
  ], { encoding: 'utf8' })
  const update = new Function('ctx', source) as (ctx: object) => void
  function step(dt: number) {
    ctx.dt = dt
    update(ctx)
    const input = createMockTransformInput({ entityId: sentinel })
    walker.transform(input, dt)
    return input.modelJoints
  }
  return { ctx, positions, step, setPlayer: (id: string | null) => { player = id },
    removeHuman: () => { humanExists = false } }
}

describe('Foundry sentinel fist strike', () => {
  it('winds the fist overhead, swings down and hits once per attack', () => {
    expect(world.entities.find(e => e.id === sentinel)?.scripts).toContain(attackId)
    const attack = makeAttack()
    const windup = attack.step(0.65)
    expect(windup?.find(j => j.nodeName === 'R_Shoulder')?.pitch).toBeCloseTo(-2.7)
    expect(windup?.find(j => j.nodeName === 'Waist')?.pitch).toBeCloseTo(-0.15)
    const strike = attack.step(0.25)
    expect(strike?.find(j => j.nodeName === 'R_Shoulder')?.pitch).toBeCloseTo(-1.15)
    expect(strike?.find(j => j.nodeName === 'Waist')?.pitch).toBeCloseTo(1.15)
    expect(attack.ctx.setDamage).toHaveBeenCalledTimes(1)
    attack.step(0.2)
    expect(attack.ctx.setDamage).toHaveBeenCalledTimes(1)
    attack.step(0.9)
    attack.step(0.9)
    expect(attack.ctx.setDamage).toHaveBeenCalledTimes(2)
  })

  it('does not hit a player who moves away or changes during the swing', () => {
    const attack = makeAttack()
    attack.step(0.65)
    attack.positions['explorer-player'] = [0, 1, -12]
    attack.step(0.25)
    expect(attack.ctx.setDamage).not.toHaveBeenCalled()
    attack.positions['explorer-player'] = [3.1, 1, -2.33]
    attack.setPlayer('other')
    attack.step(0.9)
    expect(attack.ctx.setDamage).not.toHaveBeenCalled()
  })

  it('cannot hit itself or a player behind it or on another level', () => {
    const attack = makeAttack()
    attack.positions['explorer-player'] = [0, 1, -12]
    attack.setPlayer(sentinel)
    attack.step(1)
    attack.setPlayer('explorer-player')
    attack.positions['explorer-player'] = [0, 1, 4]
    attack.step(1)
    attack.positions['explorer-player'] = [0, 12, -4]
    attack.step(1)
    expect(attack.ctx.setDamage).not.toHaveBeenCalled()
  })

  it('misses a player on the opposite side of the robot', () => {
    const attack = makeAttack()
    attack.step(0.65)
    attack.positions['explorer-player'] = [-3.1, 1, -2.33]
    attack.step(0.25)
    expect(attack.ctx.setDamage).not.toHaveBeenCalled()
  })

  it('strikes the seated human while the car is controlled, and never an empty car', () => {
    const attack = makeAttack()
    attack.setPlayer('plaza-coupe')
    attack.positions['explorer-player'] = [0, 1, -12]
    attack.step(1)
    expect(attack.ctx.setDamage).not.toHaveBeenCalled()
    attack.positions['explorer-player'] = [3.1, 1, -2.33]
    attack.step(1)
    expect(attack.ctx.setDamage).toHaveBeenCalledTimes(1)
    const empty = makeAttack()
    empty.setPlayer('plaza-coupe')
    empty.removeHuman()
    empty.step(1)
    expect(empty.ctx.setDamage).not.toHaveBeenCalled()
  })

  it('turns the right fist toward a nearby player before striking', () => {
    const config = world.transformers['foundry-car-detection']!
    const detect = new Function(`${config.code}; return transform`)() as (
      input: object, dt: number, params: object, state: object, api: object,
    ) => unknown
    const input = {
      entityId: sentinel, controlledEntityId: 'explorer', isControlled: false,
      position: [0, 7.3, 0], rotation: [0, 0, 0],
      target: undefined as { pose: { rotation: number[] } } | undefined,
    }
    let player = [0, 1, -4]
    const api = {
      getEntity: () => ({ characterRef: 'explorer-fast' }),
      getWorldPosition: () => player,
      raycast: () => ({ hit: false }),
      vec: { getForwardVector: () => [0, 0, -1] },
    }
    detect(input, 1 / 60, config.params!, {}, api)
    expect(input.target?.pose.rotation[1]).toBeCloseTo(0.93)
    player = [0, 1, -20]
    detect(input, 1 / 60, config.params!, {}, api)
    expect(input.target?.pose.rotation[1]).toBeCloseTo(0)
  })
})
