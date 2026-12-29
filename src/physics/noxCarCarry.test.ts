import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'

beforeAll(async () => { await initRapier() })

describe('Nox car carry', () => {
  it('abandons the car sequence when the player leaves it', () => {
    const config = readConfig('nox-guard-car-lift')
    const input = frameInput()
    input.controlledEntityId = 'explorer-player'
    const state = { sequence: { phase: 'carry' }, contactTime: 1 }
    const result = compile(config.code)(input, 1 / 60, config.params, state, makeApi(() => [0, 0, -4]))
    expect(result).toEqual({})
    expect(state.sequence).toBeNull()
    expect(input.modelGrab).toBeUndefined()
    expect(input.modelThrow).toBeUndefined()
  })

  it('ignores an empty car and an occupied car outside its territory', () => {
    const config = readConfig('nox-guard-car-lift')
    const transform = compile(config.code)
    const input = frameInput()
    const empty = { ...makeApi(() => [0, 0, -4]), getEntity: () => null }
    transform(input, 1, config.params, {}, empty)
    expect(input.modelGrab).toBeUndefined()
    expect(input.modelReach).toBeUndefined()
    const distant = makeApi(() => [0, 0, -100])
    const result = transform(input, 1, config.params, {}, distant)
    expect(result.setPose).toBeUndefined()
    expect(input.modelGrab).toBeUndefined()
    expect(input.modelReach).toBeUndefined()
  })

  it.each([[100, 0, 0], [0, 20, 0]])(
    'does not lift the controlled car when the explorer is elsewhere at %s, %s, %s',
    (x, y, z) => {
      const config = readConfig('nox-guard-car-lift')
      const input = frameInput()
      const api = makeApi(id => id === 'plaza-coupe' ? [0, 0, -4] : [x, y, z])
      const result = compile(config.code)(input, 1, config.params, {}, api)
      expect(result.setPose).toBeUndefined()
      expect(input.modelGrab).toBeUndefined()
      expect(input.modelReach).toBeUndefined()
    },
  )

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

  it('approaches slowly, waits for contact and asks for a real socket grab', () => {
    const config = readConfig('nox-guard-car-lift')
    const transform = compile(config.code)
    const state = {}
    const input = frameInput()
    let car = [0, 0, -20]
    const api = makeApi(() => car)
    input.modelLookAt = { nodeName: 'Head', position: car }
    transform(input, 0.1, config.params, state, api)
    expect(input.modelGrab).toBeUndefined()
    expect(frameView(input).target?.pose?.position[2]).toBeCloseTo(-20 + config.params.stopDistance)
    expect(input.modelReach).toBeUndefined()
    car = [0, 0, -10]
    transform(input, 0.1, config.params, state, api)
    expect(frameView(input).modelReach?.position).toEqual(car)
    expect(frameView(input).modelReach?.bend).toBeLessThan(1)
    expect(input.modelGrab).toBeUndefined()
    car = [0, 0, -config.params.stopDistance]
    input.velocity = [0, 0, -5]
    transform(input, 0.5, config.params, state, api)
    expect(input.modelGrab).toBeUndefined()
    input.velocity = [0, 0, 0]
    transform(input, config.params.contactSeconds / 2, config.params, state, api)
    expect(input.modelGrab).toBeUndefined()
    transform(input, config.params.contactSeconds / 2, config.params, state, api)
    expect(frameView(input).modelReach?.bend).toBeCloseTo(1)
    expect(input.modelGrab).toEqual({
      targetId: 'plaza-coupe', socketName: 'GrabSocket', reach: config.params.reach, preserveContact: true,
    })
    expect(frameView(input).modelGrab?.reach).toBeLessThan(2)
    delete input.modelGrab
    delete input.modelLookAt
    transform(input, 0.1, config.params, state, api)
    expect(input.modelGrab).toBeUndefined()
  })

  it('locks facing, lifts smoothly, carries, winds up, throws and follows through', () => {
    const config = readConfig('nox-guard-car-lift')
    const transform = compile(config.code)
    const input = frameInput()
    input.grabbedEntityId = 'plaza-coupe'
    const state: { sequence?: { phase: string }; cooldown?: number } = {}
    const api = makeApi(() => [0, 0, -config.params.stopDistance])
    const points: { phase: string; front: number; height: number; travel: number }[] = []
    for (let i = 0; i < 400; i++) {
      const phase = state.sequence?.phase || 'lift'
      delete input.modelGrab
      delete input.modelThrow
      delete input.modelReach
      const result = transform(input, 1 / 60, config.params, state, api)
      const observed = frameView(input)
      expect(result.setPose?.rotation[0]).toBeCloseTo(0)
      expect(result.setPose?.rotation[1]).toBeCloseTo(0)
      expect(result.setPose?.rotation[2]).toBeCloseTo(0)
      if (result.setPose) input.position = result.setPose.position
      if (observed.modelReach) points.push({ phase, front: input.position[2] - observed.modelReach.position[2],
        height: observed.modelReach.position[1], travel: -input.position[2] })
      if (observed.modelThrow) break
      expect(observed.modelGrab?.preserveContact).toBe(true)
      // The physical body orientation may be nudged by the controller. Facing stays locked.
      input.rotation = [0, 1, 0]
    }
    const lift = points.filter(p => p.phase === 'lift')
    expect(lift[0].height).toBeLessThan(0.1)
    expect(lift.at(-1)!.height).toBeCloseTo(config.params.liftHeight)
    expect(lift.every(p => p.travel === 0)).toBe(true)
    const carry = points.filter(p => p.phase === 'carry')
    expect(carry.length).toBeGreaterThan(30)
    expect(carry.at(-1)!.travel).toBeCloseTo(config.params.carryDistance)
    expect(points.filter(p => p.phase === 'windup').at(-1)!.front).toBeCloseTo(config.params.windupFront)
    expect(points.at(-1)!.front).toBeCloseTo(config.params.releaseFront)
    expect(frameView(input).modelThrow?.velocity[0]).toBeCloseTo(0)
    expect(frameView(input).modelThrow?.velocity[1]).toBeCloseTo(config.params.throwUpSpeed)
    expect(frameView(input).modelThrow?.velocity[2]).toBeCloseTo(-config.params.throwSpeed)
    expect(input.modelGrab).toBeUndefined()
    delete input.grabbedEntityId
    delete input.modelThrow
    transform(input, 1 / 60, config.params, state, api)
    expect(input.modelReach).toBeDefined()
    expect(input.modelGrab).toBeUndefined()
    expect(input.modelThrow).toBeUndefined()
    for (let i = 0; i < 80; i++) {
      delete input.modelReach
      transform(input, 1 / 60, config.params, state, api)
    }
    expect(input.modelReach).toBeUndefined()
    // Once recovered, the guard can return to patrol, but pursuit cannot restart yet.
    state.cooldown = config.params.cooldownSeconds - config.params.recoverySeconds - 0.1
    const patrol = { label: 'A' }
    input.target = patrol
    transform(input, 1 / 60, config.params, state, api)
    expect(input.target).toBe(patrol)
    input.target = { label: 'car' }
    transform(input, 1 / 60, config.params, state, api)
    expect(input.target).toBeUndefined()
    expect(input.modelGrab).toBeUndefined()
  })

  it('accelerates, brakes and turns smoothly through controlled and autonomous locomotion', () => {
    const config = readConfig('nox-guard-running')
    const transform = compile(config.code)
    const input = frameInput()
    const state = {}
    const api = makeApi(() => [0, 0, -20])
    input.isControlled = true
    input.actions = { forward: 1 }
    const tick = () => {
      const previous = input.position[2]
      const output = transform(input, 0.1, config.params, state, api)
      if (output.setPose) {
        input.position = output.setPose.position
        input.rotation = output.setPose.rotation
      }
      return (previous - input.position[2]) / 0.1
    }
    expect(tick()).toBeCloseTo(config.params.acceleration * 0.1)
    for (let i = 0; i < 15; i++) tick()
    expect(tick()).toBeCloseTo(config.params.speed)
    input.actions = {}
    expect(tick()).toBeCloseTo(config.params.speed - config.params.deceleration * 0.1)
    for (let i = 0; i < 15; i++) tick()
    expect(tick()).toBeCloseTo(0)
    input.isControlled = false
    const goal = input.position[2] - 14
    input.target = { pose: { position: [0, 0, goal], rotation: [0, 0, 0] }, speed: 19 }
    const speeds = Array.from({ length: 60 }, tick)
    expect(input.position[2]).toBeCloseTo(goal)
    expect(speeds[0]).toBeCloseTo(config.params.acceleration * 0.1)
    expect(Math.max(...speeds)).toBeGreaterThan(speeds[0])
    expect(speeds.at(-1)).toBeCloseTo(0)
    input.target = { pose: { position: input.position, rotation: [0, Math.PI, 0] }, speed: 19 }
    tick()
    expect(Math.abs(input.rotation[1])).toBeLessThan(config.params.turnRate * 0.1)
  })
})

function readConfig(id: string) {
  const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8'))
  const config = world.transformers[id]
  if (id === 'nox-guard-car-lift') config.params = { ...config.params, home: [0, 0, 0], territoryRadius: 35, pursuitRadius: 48, explorerId: 'explorer-player' }
  return config
}

function compile(code: string) {
  return new Function(code + '; return transform')() as (
    input: NoxFrame, dt: number, params: Record<string, number>, state: object, api: ReturnType<typeof makeApi>,
  ) => { setPose?: { position: number[]; rotation: number[] } }
}

function makeApi(getWorldPosition: (id: string) => number[]) {
  return { getWorldPosition, getEntity: (id: string) => id === 'explorer-player'
    ? { characterRef: 'explorer-fast' } : id === 'plaza-coupe' ? { model: 'car' } : null,
    vec: { getForwardVector: (rotation: number[]) =>
    new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(...rotation as [number, number, number])).toArray(),
  } }
}

type NoxFrame = {
  position: number[]
  rotation: number[]
  velocity: number[]
  actions: Record<string, number>
  controlledEntityId: string
  isControlled?: boolean
  grabbedEntityId?: string
  modelLookAt?: { nodeName: string; position: number[] }
  modelReach?: { position: number[]; bend: number }
  modelGrab?: { reach: number; preserveContact?: boolean }
  modelThrow?: { velocity: number[] }
  target?: { label?: string; pose?: { position: number[]; rotation: number[] }; speed?: number }
}

// Transformer calls mutate the frame, which TypeScript cannot infer from the call.
function frameView(input: NoxFrame): NoxFrame { return input }

function frameInput(): NoxFrame {
  return { position: [0, 0, 0], rotation: [0, 0, 0], velocity: [0, 0, 0], actions: {},
    controlledEntityId: 'plaza-coupe' }
}
