import RAPIER from '@dimforge/rapier3d-compat'
import { describe, expect, it, vi } from 'vitest'
import { stepRaycastVehicle } from './raycastVehicleStep'
import { VEHICLE_INSTABILITY_SECONDS, VEHICLE_RECOVERY_SECONDS } from './vehicleRecoveryState'

type StepArgs = Parameters<typeof stepRaycastVehicle>
type Options = {
  contacts?: boolean[]
  rotation?: { x: number; y: number; z: number; w: number }
  angular?: { x: number; y: number; z: number }
  sleeping?: boolean
  blocked?: boolean
  contactNormal?: [number, number, number]
  control?: { throttle: number; steering: number; power: number; brakeForce?: number }
  overturnedTime?: number
  instabilityTime?: number
  hungUpTime?: number
  hungUpCooldown?: number
}

function fixture(options: Options = {}) {
  const wheelContacts = options.contacts ?? [true, true, true, true]
  const controller = {
    wheelIsInContact: vi.fn((i: number) => wheelContacts[i] ?? false),
    wheelGroundObject: vi.fn(() => ({ friction: () => 0.5 })),
    setWheelFrictionSlip: vi.fn(),
    setWheelSideFrictionStiffness: vi.fn(),
    setWheelEngineForce: vi.fn(),
    setWheelBrake: vi.fn(),
    setWheelSteering: vi.fn(),
    updateVehicle: vi.fn(),
  }
  const body = {
    rotation: vi.fn(() => options.rotation ?? { x: 0, y: 0, z: 0, w: 1 }),
    translation: vi.fn(() => ({ x: 2, y: 3, z: 4 })),
    linvel: vi.fn(() => ({ x: 0, y: 0, z: 0 })),
    angvel: vi.fn(() => options.angular ?? { x: 0, y: 0, z: 0 }),
    isSleeping: vi.fn(() => options.sleeping ?? false),
    mass: vi.fn(() => 10),
    setTranslation: vi.fn(), setRotation: vi.fn(), setLinvel: vi.fn(), setAngvel: vi.fn(),
    applyImpulse: vi.fn(),
  }
  const world = {
    gravity: { x: 0, y: -10, z: 0 },
    castShape: vi.fn(() => options.blocked ? {} : null),
    intersectionWithShape: vi.fn(() => options.blocked ? {} : null),
  }
  const contacts = {
    getContactSummary: vi.fn(() => options.contactNormal ? [{ normal: options.contactNormal }] : []),
  }
  const vehicle = {
    controller,
    entity: { id: 'car', shape: { type: 'box', width: 2, height: 1, depth: 4 } },
    tireFriction: 0.5,
    control: options.control,
    overturnedTime: options.overturnedTime,
    instabilityTime: options.instabilityTime,
    hungUpTime: options.hungUpTime,
    hungUpCooldown: options.hungUpCooldown,
  }
  const colliders = new Map([['car', { shape: {} }]])
  const step = (dt = 0.1) => stepRaycastVehicle(
    world as unknown as StepArgs[0], body as unknown as StepArgs[1],
    vehicle as unknown as StepArgs[2], 'car', dt,
    colliders as unknown as StepArgs[5], contacts as unknown as StepArgs[6],
  )
  return { body, world, controller, vehicle, contacts, step }
}

describe('fixed-step raycast vehicle policy', () => {
  it('rights a persistently tilted chassis only after finding a clear target', () => {
    const f = fixture({
      rotation: { x: 0, y: 0, z: 1, w: 0 }, contactNormal: [1, 0, 0],
      overturnedTime: VEHICLE_RECOVERY_SECONDS - 0.05,
    })
    f.step()
    expect(f.body.setTranslation).toHaveBeenCalledWith({ x: 2, y: 4.4, z: 4 }, true)
    expect(f.body.setRotation).toHaveBeenCalledOnce()
    expect(f.body.setLinvel).toHaveBeenCalledWith({ x: 0, y: 0, z: 0 }, true)
    expect(f.body.setAngvel).toHaveBeenCalledWith({ x: 0, y: 0, z: 0 }, true)
    expect(f.vehicle.overturnedTime).toBe(0)
    expect(f.vehicle.instabilityTime).toBe(0)
    expect(f.controller.updateVehicle).not.toHaveBeenCalled()
    expect(f.body.setTranslation.mock.invocationCallOrder[0]).toBeLessThan(f.body.setRotation.mock.invocationCallOrder[0]!)
  })

  it('keeps recovery evidence for a retry when all targets are blocked', () => {
    const f = fixture({
      rotation: { x: 0, y: 0, z: 1, w: 0 }, contactNormal: [1, 0, 0], blocked: true,
      overturnedTime: VEHICLE_RECOVERY_SECONDS - 0.05,
    })
    f.step()
    expect(f.world.castShape.mock.calls.length).toBeGreaterThan(1)
    expect(f.body.setTranslation).not.toHaveBeenCalled()
    expect(f.body.setRotation).not.toHaveBeenCalled()
    expect(f.vehicle.overturnedTime).toBeCloseTo(VEHICLE_RECOVERY_SECONDS - 0.3)
    expect(f.controller.updateVehicle).not.toHaveBeenCalled()
  })

  it('recovers sustained side rocking even while upright', () => {
    const f = fixture({ angular: { x: 2, y: 0, z: 0 }, contactNormal: [1, 0, 0],
      instabilityTime: VEHICLE_INSTABILITY_SECONDS - 0.05 })
    f.step()
    expect(f.body.setTranslation).toHaveBeenCalledOnce()
    expect(f.vehicle.instabilityTime).toBe(0)
    expect(f.controller.updateVehicle).not.toHaveBeenCalled()
  })

  it('skips wheel forces on tilted or sleeping chassis', () => {
    for (const options of [
      { rotation: { x: 0, y: 0, z: 1, w: 0 } },
      { sleeping: true },
    ]) {
      const f = fixture(options)
      f.step()
      expect(f.controller.wheelIsInContact).not.toHaveBeenCalled()
      expect(f.controller.updateVehicle).not.toHaveBeenCalled()
      expect(f.body.applyImpulse).not.toHaveBeenCalled()
    }
  })

  it('shares and caps traction on contacting wheels and steers from the front', () => {
    const f = fixture({ contacts: [true, false, true, false], control: { throttle: 1, steering: 0.8, power: 200 } })
    f.step()
    expect(f.controller.setWheelEngineForce.mock.calls).toEqual([[0, -60], [1, -0], [2, -60], [3, -0]])
    expect(f.controller.setWheelSteering.mock.calls).toEqual([[0, 0.4], [1, 0.4], [2, 0], [3, 0]])
    for (let i = 0; i < 4; i++) {
      expect(f.controller.setWheelFrictionSlip).toHaveBeenCalledWith(i, 1.2)
      expect(f.controller.setWheelSideFrictionStiffness).toHaveBeenCalledWith(i, 1)
      expect(f.controller.setWheelBrake).toHaveBeenCalledWith(i, 0)
    }
    expect(f.controller.updateVehicle).toHaveBeenCalledWith(0.1, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS)
  })

  it('uses rear steering without front contact and caps brake and coasting impulses', () => {
    const braking = fixture({ contacts: [false, false, true, true], control: { throttle: 0, steering: 0.8, power: 0, brakeForce: 200 } })
    braking.step()
    expect(braking.controller.setWheelSteering.mock.calls).toEqual([[0, 0.4], [1, 0.4], [2, -0.4], [3, -0.4]])
    expect(braking.controller.setWheelBrake.mock.calls).toEqual([[0, 0], [1, 0], [2, 6], [3, 6]])
    const coasting = fixture({ contacts: [false, false, true, true] })
    coasting.step()
    expect(coasting.controller.setWheelBrake.mock.calls).toEqual([[0, 0], [1, 0], [2, 0.2], [3, 0.2]])
  })

  it('damps pitch and roll after wheel updates only during partial contact', () => {
    const angular = { x: 2, y: 3, z: 4 }
    const partial = fixture({ contacts: [true, false, true, false], angular })
    partial.step()
    const d = Math.exp(-0.3)
    const [damped, wake] = partial.body.setAngvel.mock.calls[0]! as [{ x: number; y: number; z: number }, boolean]
    expect(damped.x).toBeCloseTo(2 * d)
    expect(damped.y).toBeCloseTo(3)
    expect(damped.z).toBeCloseTo(4 * d)
    expect(wake).toBe(false)
    expect(partial.controller.updateVehicle.mock.invocationCallOrder[0]).toBeLessThan(partial.body.setAngvel.mock.invocationCallOrder[0]!)
    for (const contacts of [[false, false, false, false], [true, true, true, true]]) {
      const f = fixture({ contacts, angular })
      f.step()
      expect(f.body.setAngvel).not.toHaveBeenCalled()
      expect(f.controller.updateVehicle).toHaveBeenCalledOnce()
    }
  })

  it('nudges a hung chassis once after sustained throttle and respects cooldown', () => {
    const f = fixture({ contacts: [false, false, false, false], contactNormal: [1, 0, 0],
      control: { throttle: 1, steering: 0, power: 100 }, hungUpTime: 1.45 })
    f.step()
    expect(f.body.applyImpulse).toHaveBeenCalledWith({ x: 0, y: 15, z: 0 }, true)
    expect(f.vehicle.hungUpTime).toBe(0)
    expect(f.vehicle.hungUpCooldown).toBe(2)
    f.step()
    expect(f.body.applyImpulse).toHaveBeenCalledOnce()
    expect(f.vehicle.hungUpCooldown).toBeCloseTo(1.9)
  })
})
