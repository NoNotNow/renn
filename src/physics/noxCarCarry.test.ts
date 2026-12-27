import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'

beforeAll(async () => { await initRapier() })

describe('Nox car carry', () => {
  it('throws the car at least 150 metres on level ground under world gravity', () => {
    const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8'))
    const params = world.transformers['nox-guard-car-lift'].params
    const physics = new PhysicsWorld(world.world.gravity)
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    try {
      physics.addEntity({
        id: 'car', bodyType: 'dynamic', position: [0, 0, 0],
        shape: { type: 'box', width: 1, height: 1, depth: 1 },
      }, mesh)
      physics.setLinearVelocity('car', params.throwSpeed, params.throwUpSpeed, 0)
      let position = physics.getBody('car')!.translation()
      for (let i = 0; i < 600; i++) {
        physics.step(1 / 60)
        position = physics.getBody('car')!.translation()
        if (position.y <= 0) break
      }
      expect(position.x).toBeGreaterThanOrEqual(150)
    } finally { physics.dispose(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose() }
  })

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
    expect(input.modelReach.position[2]).toBe(-config.params.frontDistance)
    expect(input.modelGrab.minForwardDistance).toBe(config.params.frontDistance)
    input.rotation = [0, 1, 0]
    let result = first
    for (let i = 0; i < 40 && !input.modelThrow; i++) {
      result = transform(input, 0.1, config.params, state, api)
      expect(result.setPose?.rotation).toEqual([0, 0, 0])
      if (result.setPose) input.position = result.setPose.position
    }
    expect(input.position[2]).toBeLessThan(-4.5)
    expect(input.modelThrow.velocity[0]).toBeCloseTo(0)
    expect(input.modelThrow.velocity[1]).toBeCloseTo(config.params.throwUpSpeed)
    expect(input.modelThrow.velocity[2]).toBeCloseTo(-config.params.throwSpeed)
    // Level-ground ballistic range under this world's gravity, allowing 40% for drag.
    const gravity = Math.abs(world.world.gravity[1])
    const range = config.params.throwSpeed * 2 * config.params.throwUpSpeed / gravity
    expect(range * 0.6).toBeGreaterThanOrEqual(150)
  })
})
