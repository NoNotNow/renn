import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { applyInputMapping } from '@/input/inputMapping'
import type { InputMapping, RawInput, RawKeyboardState } from '@/types/transformer'

const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8'))

const ENTITY_ID = 'nocturne_district_00147'

interface JointPose {
  nodeName: string
  yaw: number
  pitch: number
}

interface GrabRequest {
  targetId?: string
  socketName: string
  reach: number
  nearest?: boolean
}

interface ThrowRequest {
  targetId: string
  velocity: number[]
}

interface StageInput {
  position: number[]
  rotation: number[]
  velocity: number[]
  angularVelocity: number[]
  actions: Record<string, number>
  environment?: { vehicleSuspension?: boolean; isGrounded?: boolean }
  entityId?: string
  isControlled?: boolean
  grabbedEntityId?: string
  modelJoint?: JointPose
  modelGrab?: GrabRequest
  modelThrow?: ThrowRequest
}

interface StageState {
  yaw?: number
  pitch?: number
  manualGrab?: string | null
}

type StageParams = Record<string, number | string>

interface StageOutput {
  force?: number[]
  addRotation?: number[]
  vehicleControl?: { throttle: number; steering: number; power: number }
}

function keys(held: Partial<RawKeyboardState>): RawInput {
  return {
    keys: {
      w: false, a: false, s: false, d: false, space: false, shift: false,
      arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false,
      ...held,
    },
    wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
  }
}

function actions(held: Partial<RawKeyboardState>): Record<string, number> {
  return applyInputMapping(keys(held), world.transformers['hauler-guard-input'].inputMapping as InputMapping)
}

const api = {
  clamp: (value: number, min: number, max: number) => Math.min(max, Math.max(min, value)),
  getWorldPosition: () => null,
  eulerDeltaAroundAxis: (rotation: number[], axis: number[], angle: number) => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation as [number, number, number]))
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(...axis as [number, number, number]), angle,
    ))
    return new THREE.Euler().setFromQuaternion(q).toArray()
  },
  vec: {
    getForwardVector: (rotation: number[]) =>
      new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(...rotation as [number, number, number])).toArray(),
    getUpVector: (rotation: number[]) =>
      new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(...rotation as [number, number, number])).toArray(),
    getForwardSpeed: (velocity: number[], forward: number[]) =>
      velocity[0] * forward[0] + velocity[1] * forward[1] + velocity[2] * forward[2],
    scale: (v: number[], s: number) => [v[0] * s, v[1] * s, v[2] * s],
  },
}

type StageApi = typeof api

type CompiledTransform = (
  input: StageInput, dt: number, params: StageParams, state: StageState, api: StageApi,
) => StageOutput

function compile(code: string): CompiledTransform {
  return new Function('return (' + code + ')')() as CompiledTransform
}

function frameInput(overrides: Partial<StageInput> = {}): StageInput {
  return {
    position: [0, 0, 0], rotation: [0, 0, 0], velocity: [0, 0, 0], angularVelocity: [0, 0, 0],
    actions: {}, entityId: ENTITY_ID, environment: { vehicleSuspension: false }, ...overrides,
  }
}

describe('hauler guard manual controls', () => {
  it('wires the input stage and the manual arm stage into the guard chain', () => {
    const entity = world.entities.find((entry: { id: string }) => entry.id === ENTITY_ID)
    expect(entity.transformers).toContain('hauler-guard-input')
    expect(entity.transformers).toContain('hauler-guard-manual-arm')
    expect(world.transformers['hauler-guard-input'].inputMapping.keyboard).toMatchObject({
      w: 'forward', s: 'backward', a: 'turn_left', d: 'turn_right',
      shift: 'boost', space: 'grip',
      arrowUp: 'arm_up', arrowDown: 'arm_down', arrowLeft: 'arm_left', arrowRight: 'arm_right',
    })
  })

  it('targets the authored speed and 3x with shift, capped by its acceleration', () => {
    const config = world.transformers['hauler-guard-drive']
    const transform = compile(config.code)
    const state: StageState = {}
    const push = (held: Partial<RawKeyboardState>, forwardSpeed: number) => {
      const input = frameInput({ isControlled: true, velocity: [0, 0, -forwardSpeed] })
      input.actions = actions(held)
      return transform(input, 1 / 60, config.params, state, api).force?.[2] ?? 0
    }
    expect(config.params.boostMultiplier).toBe(3)
    // Forward force points along -Z, so accelerating is negative and braking is positive.
    expect(push({ w: true }, config.params.speed)).toBe(0)
    expect(push({ w: true }, config.params.speed * 3)).toBeGreaterThan(0)
    // With shift it still accelerates at the base speed and only stops at three times it.
    expect(push({ w: true, shift: true }, config.params.speed)).toBeLessThan(0)
    expect(push({ w: true, shift: true }, config.params.speed * 3)).toBe(0)
    // Force is capped at mass * accel (the chain applies one step of force).
    expect(push({ w: true, shift: true }, 0)).toBeCloseTo(-config.params.mass * config.params.accel)
    // Reverse is symmetric.
    expect(push({ s: true }, 0)).toBeCloseTo(config.params.mass * config.params.accel)
  })

  it('drives the wheels through the suspension controller once it is suspended', () => {
    const config = world.transformers['hauler-guard-drive']
    const transform = compile(config.code)
    const state: StageState = {}
    const push = (held: Partial<RawKeyboardState>, forwardSpeed: number) => {
      const input = frameInput({
        isControlled: true,
        velocity: [0, 0, -forwardSpeed],
        environment: { vehicleSuspension: true },
      })
      input.actions = actions(held)
      return transform(input, 1 / 60, config.params, state, api)
    }
    // A suspended chassis is driven by throttle and steering, never by force.
    expect(push({ w: true }, 0).force).toBeUndefined()
    expect(push({ w: true }, 0).vehicleControl).toEqual({
      throttle: 1, steering: 0, power: config.params.mass * config.params.accel,
    })
    // At the authored speed it coasts, and shift only stops pushing at three times it.
    expect(push({ w: true }, config.params.speed).vehicleControl).toBeUndefined()
    expect(push({ w: true, shift: true }, config.params.speed).vehicleControl!.throttle).toBeGreaterThan(0.5)
    expect(push({ w: true, shift: true }, config.params.speed * 3).vehicleControl).toBeUndefined()
    // Reverse throttles backwards, and a and d steer the front wheels.
    expect(push({ s: true }, 0).vehicleControl!.throttle).toBe(-1)
    expect(push({ w: true, a: true }, 0).vehicleControl!.steering).toBeCloseTo(config.params.steering)
    expect(push({ w: true, d: true }, 0).vehicleControl!.steering).toBeCloseTo(-config.params.steering)
  })

  it('aims the boom with the arrows, clamps it, and keeps it where it was released', () => {
    const config = world.transformers['hauler-guard-manual-arm']
    const transform = compile(config.code)
    const input = frameInput({ isControlled: true })
    const state: StageState = {}
    input.actions = actions({ arrowLeft: true, arrowUp: true })
    transform(input, 0.5, config.params, state, api)
    // Left swings toward local +X; up raises the boom, which is a negative pitch about local X.
    const first = input.modelJoint!
    expect(first.nodeName).toBe('Arm')
    expect(first.yaw).toBeCloseTo(config.params.yawRate * 0.5)
    expect(first.pitch).toBeCloseTo(-config.params.pitchRate * 0.5)

    for (let i = 0; i < 40; i++) transform(input, 0.1, config.params, state, api)
    expect(input.modelJoint!.yaw).toBeCloseTo(config.params.yawLimit)
    expect(input.modelJoint!.pitch).toBeCloseTo(-config.params.pitchLimit)

    input.modelJoint = undefined
    input.actions = actions({ arrowRight: true, arrowDown: true })
    transform(input, 0.1, config.params, state, api)
    expect(input.modelJoint!.yaw).toBeLessThan(config.params.yawLimit)
    expect(input.modelJoint!.pitch).toBeGreaterThan(-config.params.pitchLimit)

    // Releasing the keys leaves the arm where the player put it.
    const held = { yaw: input.modelJoint!.yaw, pitch: input.modelJoint!.pitch }
    delete input.modelJoint
    input.actions = actions({})
    transform(input, 0.1, config.params, state, api)
    expect(state.yaw).toBeCloseTo(held.yaw)
    expect(state.pitch).toBeCloseTo(held.pitch)
    expect(input.modelJoint).toEqual({ nodeName: 'Arm', yaw: state.yaw, pitch: state.pitch })

    // Losing the avatar returns the boom to its authored pose.
    input.isControlled = false
    input.actions = actions({})
    delete input.modelJoint
    transform(input, 0.1, config.params, state, api)
    expect(state.yaw).toBe(0)
    expect(state.pitch).toBe(0)
    expect(input.modelJoint).toBeUndefined()
  })

  it('closes the claw on the nearest body while space is held and lets go when it is released', () => {
    const config = world.transformers['hauler-guard-manual-arm']
    const transform = compile(config.code)
    const input = frameInput({ isControlled: true })
    const state: StageState = {}
    input.actions = actions({ space: true })
    delete input.modelGrab
    transform(input, 0.1, config.params, state, api)
    expect(input.modelGrab).toEqual({
      socketName: config.params.socketName, reach: config.params.reach, nearest: true,
    })

    // The runtime reports the socket grab; every later frame keeps the same body anchored.
    input.grabbedEntityId = 'plaza-coupe'
    delete input.modelGrab
    transform(input, 0.1, config.params, state, api)
    expect(input.modelGrab).toEqual({
      targetId: 'plaza-coupe', socketName: config.params.socketName, reach: config.params.reach,
    })
    expect(state.manualGrab).toBe('plaza-coupe')

    input.actions = actions({})
    delete input.modelGrab
    transform(input, 0.1, config.params, state, api)
    expect(input.modelThrow).toEqual({ targetId: 'plaza-coupe', velocity: [0, 0, 0] })

    delete input.modelThrow
    delete input.grabbedEntityId
    transform(input, 0.1, config.params, state, api)
    expect(input.modelThrow).toBeUndefined()
    expect(input.modelGrab).toBeUndefined()
  })

  it('drops a grab the player left held, and grips nothing while the guard drives itself', () => {
    const config = world.transformers['hauler-guard-manual-arm']
    const transform = compile(config.code)
    const input = frameInput({ isControlled: true })
    const state: StageState = {}
    input.actions = actions({ space: true })
    input.grabbedEntityId = 'plaza-coupe'
    transform(input, 0.1, config.params, state, api)

    input.isControlled = false
    input.actions = actions({ space: true })
    delete input.modelGrab
    delete input.modelThrow
    transform(input, 0.1, config.params, state, api)
    expect(input.modelThrow).toEqual({ targetId: 'plaza-coupe', velocity: [0, 0, 0] })
    expect(input.modelGrab).toBeUndefined()
    expect(input.modelJoint).toBeUndefined()
  })
})
