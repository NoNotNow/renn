import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { KinematicMovementTransformer } from '@/transformers/presets/kinematicMovementTransformer'
import { CustomCodeTransformer } from '@/transformers/customCodeTransformer'
import { createMockTransformInput } from '@/test/helpers/transformer'
import type { TransformerConfig } from '@/types/transformer'

const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as {
  scripts: Record<string, { source: string }>
  transformers: Record<string, TransformerConfig>
  entities: { id: string; position?: [number, number, number]; scripts?: string[] }[]
}
const sentinel = 'baked-visual-nocturne-sentinel-west'
const attackId = 'foundry-sentinel-fist-strike'

function makeAttack() {
  const walker = new CustomCodeTransformer(world.transformers['foundry-walker-movement']!)
  const home = [435, 7.3, -195]
  const positions: Record<string, number[]> = {
    [sentinel]: [0, 7.3, 0],
    'explorer-player': [3.1, 1, -2.33],
    'plaza-coupe': [3.1, 1, -2.33],
    other: [20, 1, 0],
  }
  let player: string | null = 'explorer-player'
  let humanExists = true
  let damage = 0
  const fist = [438.1, 1, -197.33]
  const getPosition = (id: string) => positions[id]
    ? positions[id]!.map((v, i) => v + home[i] - (i === 1 ? 7.3 : 0)) : null
  const ctx = {
    entity: { id: sentinel },
    dt: 0,
    getCurrentAvatar: () => player,
    getEntity: (id: string) => id === 'explorer-player'
      ? humanExists ? { id, characterRef: 'explorer-fast' } : null
      : id === 'plaza-coupe' ? { id, model: 'plaza-coupe' }
      : id === 'other' ? { id, model: 'global-explorer-model' } : null,
    getPosition,
    getModelPoint: () => fist,
    getColliderPointDistance: (id: string, point: number[]) => {
      const target = getPosition(id)
      return target ? Math.hypot(...point.map((v, i) => v - target[i]!)) : null
    },
    applyImpact: vi.fn(),
    getForwardVector: () => [0, 0, -1],
    getDamage: () => damage,
    setDamage: vi.fn((value: number) => { damage = value }),
    setTransformerParam: (id: string, type: string, name: string, value: unknown) => {
      expect(id).toBe(sentinel)
      expect(type).toBe('custom')
      walker.setParams({ [name]: value })
    },
  }
  const source = readFileSync('scripts/foundry-sentinel-strike.js', 'utf8')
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
    expect(windup?.find(j => j.nodeName === 'R_Elbow')?.pitch).toBeCloseTo(-1.65)
    expect(windup?.find(j => j.nodeName === 'Waist')?.pitch).toBeCloseTo(-0.15)
    const strike = attack.step(0.25)
    expect(strike?.find(j => j.nodeName === 'R_Shoulder')?.pitch).toBeCloseTo(-1.15)
    expect(strike?.find(j => j.nodeName === 'R_Elbow')?.pitch).toBeCloseTo(0)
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

  it('keeps the elbow bent during windup and early approach, then extends it', () => {
    const attack = makeAttack()
    const windup = attack.step(.65)
    const approach = attack.step(.10)
    const extension = attack.step(.15)
    const elbow = (joints: typeof windup) => joints?.find(j => j.nodeName === 'R_Elbow')?.pitch
    expect(elbow(windup)).toBeCloseTo(-1.65)
    expect(elbow(approach)!).toBeLessThan(-1.3)
    expect(elbow(extension)).toBeCloseTo(0)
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

  it('strikes the driven car and ignores an empty car', () => {
    const attack = makeAttack()
    attack.setPlayer('plaza-coupe')
    attack.step(1)
    expect(attack.ctx.applyImpact).toHaveBeenCalledTimes(1)
    expect(attack.ctx.setDamage).not.toHaveBeenCalled()
    const empty = makeAttack()
    empty.setPlayer(null)
    empty.removeHuman()
    empty.step(1)
    expect(empty.ctx.applyImpact).not.toHaveBeenCalled()
    expect(empty.ctx.setDamage).not.toHaveBeenCalled()
  })

  it('transfers the strike to a loose object that intercepts the fist', () => {
    const attack = makeAttack()
    Object.assign(attack.ctx, {
      entities: [{ id: 'crate', bodyType: 'dynamic' }],
      getColliderPointDistance: (id: string) => id === 'crate' ? .1 : 2,
    })
    attack.step(1)
    expect(attack.ctx.applyImpact).toHaveBeenCalledWith('crate', [0, -1800, -3000], expect.any(Array))
    expect(attack.ctx.setDamage).not.toHaveBeenCalled()
  })

  it('turns toward a nearby human gradually through the movement stage', () => {
    const config = world.transformers['foundry-car-detection']!
    const detect = new Function(`${config.code}; return transform`)() as (
      input: object, dt: number, params: object, state: object, api: object,
    ) => unknown
    const home = { position: world.entities.find(entity => entity.id === sentinel)!.position! }
    const input = createMockTransformInput({
      entityId: sentinel, controlledEntityId: 'explorer-player',
      position: [...home.position], rotation: [0, 0, 0],
    })
    let player = [home.position[0] + 8, home.position[1] - 6, home.position[2]]
    const api = {
      getEntity: () => ({ characterRef: 'explorer-fast' }),
      getWorldPosition: () => player,
      vec: { getForwardVector: () => [0, 0, -1] },
    }
    const state = {}
    const movement = new KinematicMovementTransformer(8, { maxRotationRate: 1.3 })
    detect(input, 1 / 60, config.params!, state, api)
    expect(input.target?.label).toBe('explorer')
    const pose = movement.transform(input, 1 / 60).setPose!
    expect(Math.abs(pose.rotation[1])).toBeLessThanOrEqual(1.3 / 60 + 1e-6)
    expect(Math.abs(pose.rotation[1])).toBeGreaterThan(0)
    player = [home.position[0], home.position[1] - 6, home.position[2] - 500]
    detect(input, 1 / 60, config.params!, state, api)
    expect(input.target?.label).toBeUndefined()
  })
})
