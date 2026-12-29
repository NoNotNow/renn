import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { EXPLORER_FAST } from '@/globalCharacters/explorer'
import { KinematicMovementTransformer } from '@/transformers/presets/kinematicMovementTransformer'
import { createMockTransformInput } from '@/test/helpers/transformer'
import type { TransformInput } from '@/types/transformer'

type Vec = [number, number, number]
type Entity = { id: string; model?: string; characterRef?: string; bodyType?: string; scripts?: string[]; transformers?: string[] }
type Config = { code?: string; params: Record<string, unknown> }
const authored = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as {
  entities: Entity[]; transformers: Record<string, Config>; scripts: Record<string, { source: string }>
}
const robotIds = [
  'baked-visual-nocturne-sentinel-east', 'nocturne_district_00145',
  'foundry-maintenance-drone-west', 'foundry-maintenance-drone-east',
]
const installed = {
  move: 'additional-robot-guard-chase', steer: 'additional-robot-guard-movement',
  attack: 'additional-robot-guard-contact', transformers: authored.transformers,
  source: authored.scripts['additional-robot-guard-contact']!.source,
  entities: authored.entities.filter(entity => robotIds.includes(entity.id)),
}

function simulation(id: string) {
  const home = authored.entities.find(entity => entity.id === id) as Entity & { position: Vec }
  const [x, y, z] = home.position
  const positions: Record<string, Vec> = {
    [id]: [x, y, z], 'explorer-player': [x, y - 6, z - 2], 'plaza-coupe': [x, y - 6, z],
  }
  const placeHuman = (distance: number) => { positions['explorer-player'] = [x, y - 6, z - distance] }
  const entities: Record<string, Entity> = {
    [id]: { id }, 'explorer-player': { id: 'explorer-player', characterRef: 'explorer-fast' },
    'plaza-coupe': { id: 'plaza-coupe', model: 'plaza-coupe' },
  }
  let active: string | null = 'explorer-player'
  let damage = 0
  let motion: unknown
  const ctx = {
    entity: { id }, dt: 0, getCurrentAvatar: () => active,
    getEntity: (key: string) => entities[key] ?? null,
    getPosition: (key: string) => positions[key] ?? null,
    getForwardVector: () => new THREE.Vector3(0, 0, -1)
      .applyEuler(new THREE.Euler(...input.rotation)).toArray(),
    getDamage: () => damage,
    setDamage: vi.fn((v: number) => { damage = v }),
    setTransformerParam: (_id: string, _type: string, _name: string, value: unknown) => { motion = value },
  }
  const update = new Function('ctx', installed.source) as (ctx: object) => void
  const move = new Function(installed.transformers[installed.move]!.code + '; return transform')() as
    (input: object, dt: number, params: object, state: object, api: object) => unknown
  const steering = new KinematicMovementTransformer(8, { maxRotationRate: 2.4 })
  const input = createMockTransformInput({ entityId: id, position: positions[id]!, rotation: [0, 0, 0] })
  const state = {}
  function step(dt: number) {
    ctx.dt = dt
    update(ctx)
    input.position = positions[id]!
    input.controlledEntityId = active
    input.target = undefined
    move(input, dt, { ...installed.transformers[installed.move]!.params, explorerId: 'explorer-player', attackMotion: motion }, state, {
      getEntity: ctx.getEntity, getWorldPosition: ctx.getPosition,
      vec: { getForwardVector: (rotation: Vec) => new THREE.Vector3(0, 0, -1)
        .applyEuler(new THREE.Euler(...rotation)).toArray() },
    })
    const pose = steering.transform(input, dt).setPose
    if (pose) { positions[id] = pose.position; input.rotation = pose.rotation }
    return input.target as TransformInput['target']
  }
  return { ctx, positions, entities, step, home: [x, y, z] as Vec, placeHuman, setActive: (v: string | null) => { active = v } }
}

describe('Additional Self Hunt robot guards', () => {
  it('ships an attack behavior for every robot in the example world', () => {
    const robots = authored.entities.filter(entity => [
      'global-foundry-sentinel', 'global-surveyor', 'global-tracked-hauler', 'global-maintenance-drone',
    ].includes(entity.model ?? ''))
    expect(robots).toHaveLength(6)
    for (const robot of robots) {
      const hasAttack = robot.scripts?.some(id =>
        (id === installed.attack || id === 'foundry-sentinel-fist-strike') && !!authored.scripts[id]) ||
        robot.transformers?.includes('hauler-guard-grab')
      expect(hasAttack, robot.id).toBe(true)
    }
    expect(installed.transformers[installed.move]?.code).toContain('resolveHuman')
  })

  it('installs only on the four requested robots with kinematic movement and attack scripts', () => {
    expect(installed.entities).toHaveLength(4)
    for (const entity of installed.entities) {
      expect(entity.bodyType).toBe('kinematic')
      expect(entity.transformers).toContain(installed.move)
      expect(entity.transformers).toContain(installed.steer)
      expect(entity.scripts).toContain(entity.id === 'baked-visual-nocturne-sentinel-east'
        ? 'foundry-sentinel-fist-strike' : installed.attack)
    }
  })

  for (const id of robotIds.filter(id => id !== 'baked-visual-nocturne-sentinel-east')) {
    it(`${id} follows and hits the human once per attack`, () => {
      const sim = simulation(id)
      sim.placeHuman(20)
      const target = sim.step(1 / 60)
      expect(target?.label).toBe('explorer')
      for (let frame = 0; frame < 360 && !sim.ctx.setDamage.mock.calls.length; frame++) sim.step(1 / 60)
      expect(sim.positions[id]![2]).toBeLessThan(sim.home[2] - 5)
      expect(sim.ctx.setDamage).toHaveBeenCalledTimes(1)
      for (let frame = 0; frame < 15; frame++) sim.step(1 / 60)
      expect(sim.ctx.setDamage).toHaveBeenCalledTimes(1)
    })

    it(`${id} ignores an empty car and cancels when the human disappears`, () => {
      const sim = simulation(id)
      sim.setActive('plaza-coupe')
      sim.placeHuman(20)
      expect(sim.step(0.1)?.pose.position[2]).toBeLessThan(sim.home[2] - 10)
      delete sim.entities['explorer-player']
      expect(sim.step(1)).toBeUndefined()
      expect(sim.ctx.setDamage).not.toHaveBeenCalled()
    })
  }

  it('drones descend toward the human during the strike', () => {
    const sim = simulation('foundry-maintenance-drone-west')
    sim.positions['foundry-maintenance-drone-west'] = [sim.home[0], sim.home[1] - 0.5, sim.home[2]]
    for (let frame = 0; frame < 48; frame++) sim.step(1 / 60)
    expect(sim.positions['foundry-maintenance-drone-west']![1]).toBeLessThan(sim.home[1] - 2)
    expect(sim.ctx.setDamage).toHaveBeenCalledTimes(1)
  })

  for (const id of ['foundry-maintenance-drone-west', 'foundry-maintenance-drone-east']) {
    it(`lets the running explorer escape ${id}`, () => {
      const sim = simulation(id)
      const runSpeed = EXPLORER_FAST.transformers['explorer-fast-walking']!.params!.runSpeed as number
      sim.placeHuman(20)
      const initialDistance = 20
      const dt = 1 / 60
      for (let frame = 0; frame < 120; frame++) {
        sim.positions['explorer-player']![2] -= runSpeed * dt
        const target = sim.step(dt)
        expect(target?.speed).toBeLessThan(runSpeed)
      }
      expect(Math.abs(sim.positions[id]![2] - sim.positions['explorer-player']![2])).toBeGreaterThan(initialDistance + 3)
      expect(sim.ctx.setDamage).not.toHaveBeenCalled()
    })
  }
})
