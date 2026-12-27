import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('Nox car carry', () => {
  it('locks facing, lifts in front, carries five metres, then throws', () => {
    const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8'))
    const config = world.transformers['nox-guard-car-lift']
    const transform = new Function('return (' + config.code + ')')() as (
      input: Record<string, any>, dt: number, params: any, state: any, api: any
    ) => { setPose?: { position: number[]; rotation: number[] } }
    const input: Record<string, any> = {
      grabbedEntityId: 'plaza-coupe', position: [0, 0, 0], rotation: [0, 0, 0],
    }
    const state = {}
    const api = { getWorldPosition: () => [0, 0, -9] }
    const first = transform(input, 0.1, config.params, state, api)
    expect(first.setPose?.rotation).toEqual([0, 0, 0])
    expect(input.modelReach.position[2]).toBe(-9)
    expect(input.modelGrab.minForwardDistance).toBe(9)
    input.rotation = [0, 1, 0]
    let result = first
    for (let i = 0; i < 40 && !input.modelThrow; i++) {
      result = transform(input, 0.1, config.params, state, api)
      expect(result.setPose?.rotation).toEqual([0, 0, 0])
      if (result.setPose) input.position = result.setPose.position
    }
    expect(input.position[2]).toBeLessThan(-4.5)
    expect(input.modelThrow.velocity[0]).toBeCloseTo(0)
    expect(input.modelThrow.velocity[1]).toBeCloseTo(14)
    expect(input.modelThrow.velocity[2]).toBeCloseTo(-32)
  })
})
