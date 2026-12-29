import { describe, expect, it, vi } from 'vitest'
import type { TransformOutput } from '@/types/transformer'
import { applyTransformerPhysicsOutput } from './transformerPhysicsOutput'

type Options = {
  grabbed?: boolean
  suspended?: boolean
  grounded?: boolean
  kinematic?: boolean
  sleepTick?: boolean
}

function runOutput(output: TransformOutput, options: Options = {}) {
  const calls: unknown[][] = []
  const record = (name: string) => vi.fn((...args: unknown[]) => {
    calls.push([name, ...structuredClone(args)])
  })
  const physics = {
    isGrabbed: vi.fn(() => options.grabbed ?? false),
    setCharacterMotion: record('character'),
    setVehicleControl: record('vehicle'),
    clearVehicleControl: record('clearVehicle'),
    applyForceFromTransformer: record('force'),
    applyImpulseFromTransformer: record('impulse'),
    applyTorqueFromTransformer: record('torque'),
    applyRotationFromTransformer: record('rotation'),
    setNextKinematicPose: record('kinematicPose'),
    setPosition: record('position'),
    setRotation: record('setRotation'),
    setLinearVelocity: record('linearVelocity'),
    setAngularVelocity: record('angularVelocity'),
  }
  const result = applyTransformerPhysicsOutput(
    physics as unknown as Parameters<typeof applyTransformerPhysicsOutput>[0],
    { id: 'actor', vehicleSuspension: options.suspended },
    output,
    { isKinematic: options.kinematic ?? false },
    { vehicleSuspension: options.suspended, isGrounded: options.grounded },
    options.sleepTick ?? false,
    [1, 2, 3],
    [0, 0, 0],
  )
  return { calls, physics, result }
}

const activeOutput: TransformOutput = {
  characterMotion: { jump: true, crouch: false },
  vehicleControl: { throttle: 0.5, steering: -0.25, power: 12 },
  force: [1, 0, 0], impulse: [0, 2, 0], torque: [0, 0, 3],
  addRotation: [4, 5, 6],
  setPose: { position: [7, 8, 9], rotation: [0, 1, 0] },
  color: [1, 0, 0],
}

describe('transformer physics output', () => {
  it('applies controls, forces, rotation and a dynamic pose in order', () => {
    const { calls, result, physics } = runOutput(activeOutput)
    expect(physics.isGrabbed).toHaveBeenCalledWith('actor')
    expect(result).toBe(true)
    expect(calls).toEqual([
      ['character', 'actor', { jump: true, crouch: false }],
      ['vehicle', 'actor', { throttle: 0.5, steering: -0.25, power: 12 }],
      ['force', 'actor', [1, 0, 0]], ['impulse', 'actor', [0, 2, 0]], ['torque', 'actor', [0, 0, 3]],
      ['rotation', 'actor', [5, 7, 9]],
      ['position', 'actor', 7, 8, 9], ['setRotation', 'actor', [0, 1, 0]],
      ['linearVelocity', 'actor', 0, 0, 0], ['angularVelocity', 'actor', 0, 0, 0],
    ])
  })

  it('leaves a grabbed body to its socket while allowing visual output', () => {
    const { calls, result } = runOutput(activeOutput, { grabbed: true, suspended: true, sleepTick: true })
    expect(calls).toEqual([])
    expect(result).toBe(true)
  })

  it('clears stale suspended vehicle controls when no control is produced', () => {
    const { calls, result } = runOutput({}, { suspended: true })
    expect(calls).toEqual([['clearVehicle', 'actor']])
    expect(result).toBe(true)
  })

  it('skips visual output on inert sleep ticks after handling controls', () => {
    const { calls, result } = runOutput({
      vehicleControl: { throttle: 0, steering: 0, power: 0 },
      force: [0, 0, 0], torque: [0, 0, 0], addRotation: [0, 0, 0], color: null,
    }, { suspended: true, sleepTick: true })
    expect(calls).toEqual([['vehicle', 'actor', { throttle: 0, steering: 0, power: 0 }]])
    expect(result).toBe(false)
  })

  it('allows active sleep ticks and clears suspended controls before applying forces', () => {
    const { calls, result } = runOutput({ force: [0, 1, 0] }, { suspended: true, sleepTick: true })
    expect(calls).toEqual([['clearVehicle', 'actor'], ['force', 'actor', [0, 1, 0]]])
    expect(result).toBe(true)
  })

  it('does not rotate an airborne suspended vehicle, but rotates it on the ground', () => {
    const output = { addRotation: [0, 2, 0] as [number, number, number], torque: [0, 0, 1] as [number, number, number] }
    expect(runOutput(output, { suspended: true, grounded: false }).calls).toEqual([
      ['clearVehicle', 'actor'], ['torque', 'actor', [0, 0, 1]],
    ])
    expect(runOutput(output, { suspended: true, grounded: true }).calls).toEqual([
      ['clearVehicle', 'actor'], ['torque', 'actor', [0, 0, 1]], ['rotation', 'actor', [1, 4, 3]],
    ])
  })

  it('uses the next kinematic pose without zeroing velocities', () => {
    const { calls, result } = runOutput({ setPose: activeOutput.setPose }, { kinematic: true })
    expect(calls).toEqual([['kinematicPose', 'actor', 7, 8, 9, [0, 1, 0]]])
    expect(result).toBe(true)
  })
})
