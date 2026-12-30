/**
 * CarTransformer2: WASD drive impulses + optional jump (semantic action `jump`, e.g. Space);
 * addRotation for steering. Physics output requires a supporting contact.
 */

import { BaseTransformer } from '../transformer'
import type { TransformInput, TransformOutput } from '@/types/transformer'
import type { Vec3 } from '@/types/world'
import { clamp } from '@/utils/numberUtils'
import { eulerDeltaAroundAxis } from '@/utils/rotationUtils'
import { getForwardSpeed as getForwardSpeedUtil, scaleVec3 } from '@/utils/vec3'

export interface CarTransformer2Params {
  /** Optionale maximale Vorwärtsgeschwindigkeit durch den Motor in m/s. */
  maxForwardSpeed?: number
  /** Optionale maximale Rückwärtsgeschwindigkeit durch den Motor in m/s. */
  maxReverseSpeed?: number
  /** Motorkraft beziehungsweise Antriebsimpuls. Standard 400. */
  power?: number
  /** Bremskraft bei entgegengesetzter Fahrtrichtung. Standard 800. */
  brakeForce?: number
  /** Yaw per distance per wheel angle (radians per metre). Default 0.1. */
  steeringIntensity?: number
  /** Wheel angle change rate. Default 0.01. */
  steeringSpeed?: number
  /** Sideways grip strength (higher = less sliding). Default 100. */
  lateralGrip?: number
  /** Fraction of lateral grip translated into forward impulse when turning (0–1). Default 0.2. */
  lateralToForwardTransfer?: number
  /**
   * Relative lateral speed (world units) above which `lateralGrip` is scaled by `lateralGripSlipScale`.
   * Default 2. At or below this speed, full grip applies.
   */
  tireGripSlipSpeedThreshold?: number
  /** Grip multiplier when lateral speed exceeds `tireGripSlipSpeedThreshold`. Default 0.3. */
  lateralGripSlipScale?: number
  /** World-space Y impulse applied once per jump press while grounded (Rapier applyImpulse). Default 200. */
  jumpImpulse?: number
}

const DEFAULT_CAR2_PARAMS: Omit<Required<CarTransformer2Params>, 'maxForwardSpeed' | 'maxReverseSpeed' | 'brakeForce'> & {
  brakeForce?: number
} = {
  power: 400,
  steeringIntensity: 0.1,
  steeringSpeed: 0.01,
  lateralGrip: 100,
  lateralToForwardTransfer: 0.2,
  tireGripSlipSpeedThreshold: 2,
  lateralGripSlipScale: 0.3,
  jumpImpulse: 200,
}

/**
 * Below this sideways speed (world units / s), lateral grip and lateral→forward transfer are skipped.
 * Rapier leaves tiny linear-velocity residuals on resting bodies; multiplying them by `lateralGrip`
 * would keep the body awake and make inspector poses jitter. Throttle/brake impulses still apply.
 */
const LATERAL_VELOCITY_DEAD_ZONE = 0.005


export class CarTransformer2 extends BaseTransformer {
  readonly type = 'car2'
  readonly wantsWakeOnAnyInput = true
  wheelAngle: number = 0 // -1 to 1
  private params: CarTransformer2Params & typeof DEFAULT_CAR2_PARAMS
  private jumpHeldPrev = false

  constructor(priority: number = 10, params: Partial<CarTransformer2Params> = {}) {
    super(priority, true)
    this.params = { ...DEFAULT_CAR2_PARAMS, ...params }
  }

  setParams(params: Partial<CarTransformer2Params>): void {
    this.params = { ...this.params, ...params }
  }

  transform(input: TransformInput, deltaTime: number): TransformOutput {
    this.calculateWheelAngle(input)

    const jumpHeld = this.getAction(input, 'jump') > 0
    const jumpRisingEdge = jumpHeld && !this.jumpHeldPrev
    this.jumpHeldPrev = jumpHeld
    const throttle = this.getAction(input, 'throttle') - this.getAction(input, 'brake')
    const speed = this.getForwardSpeed(this.getLinearVelocityRelativeToSupport(input), input)
    // Eine kleine Totzone ermöglicht den anschließenden Richtungswechsel.
    const braking = speed * throttle < 0 && Math.abs(speed) > 0.1
    const drive = braking ? throttle : throttle * this.engineSpeedFactor(speed, throttle) || 0

    if (input.environment.vehicleSuspension) {
      return {
        vehicleControl: {
          throttle: braking ? 0 : drive,
          steering: clamp(this.wheelAngle * this.params.steeringIntensity / 0.1, -1.4, 1.4),
          power: this.params.power,
          brakeForce: braking ? Math.abs(throttle) * this.brakeForce() : 0,
        },
        impulse: jumpRisingEdge && input.environment.isGrounded
          ? [0, this.params.jumpImpulse, 0] : undefined,
      }
    }

    const forwardVector = this.getForwardVector(input.rotation)
    const touching = input.environment.isGrounded ?? input.environment.isTouchingObject === true

    if (!touching) {
      return { earlyExit: false }
    }

    const relativeVelocity = this.getLinearVelocityRelativeToSupport(input)
    let impulse = this.setImpulse(forwardVector, relativeVelocity, drive,
      braking ? this.brakeForce() : this.params.power)
    const ji = this.params.jumpImpulse
    if (jumpRisingEdge && ji > 0) {
      impulse = this.addVec3(impulse, [0, ji, 0])
    }
    const addRotation = this.getRotationDelta(input, deltaTime, this.wheelAngle, relativeVelocity);
    return {
      impulse,
      addRotation,
      earlyExit: false,
    }
  }

  /** Braking strength. Without an explicit `brakeForce`, braking keeps the historical
   * `power` magnitude so existing worlds and vehicles behave exactly as before. */
  private brakeForce(): number {
    return Math.max(0, this.params.brakeForce ?? this.params.power)
  }

  /** Taper engine output over the last 15% of each speed range. Braking
   * against existing motion remains available even above the powered limit. */
  private engineSpeedFactor(speed: number, throttle: number): number {
    if (throttle === 0) return 1
    const limit = throttle > 0 ? this.params.maxForwardSpeed : this.params.maxReverseSpeed
    if (limit === undefined || !Number.isFinite(limit)) return 1
    if (limit <= 0) return 0
    if (speed * throttle <= 0) return 1
    const remaining = clamp((limit - Math.abs(speed)) / (limit * 0.15), 0, 1)
    return remaining * remaining * (3 - 2 * remaining)
  }

  /** Linear velocity minus `environment.supportVelocity` when set; else world `input.velocity`. */
  private getLinearVelocityRelativeToSupport(input: TransformInput): Vec3 {
    const s = input.environment.supportVelocity
    if (!s) return input.velocity
    return [
      input.velocity[0] - s[0],
      input.velocity[1] - s[1],
      input.velocity[2] - s[2],
    ]
  }

  private getRotationDelta(
    input: TransformInput,
    deltaTime: number,
    wheelAngle: number,
    relativeVelocity: Vec3,
  ): Vec3 | undefined {
    if (wheelAngle === 0) return undefined
    const forwardDistance = this.getForwardSpeed(relativeVelocity, input) * deltaTime
    const upVector = this.getUpVector(input.rotation)
    const angleRad = forwardDistance * wheelAngle * this.params.steeringIntensity
    return eulerDeltaAroundAxis(input.rotation, upVector, angleRad)
  }

  private getForwardSpeed(relativeVelocity: Vec3, input: TransformInput): number {
    const forward = this.getForwardVector(input.rotation)
    return getForwardSpeedUtil(relativeVelocity, forward)
  }

  private setImpulse(
    forwardVector: Vec3,
    relativeVelocity: Vec3,
    gasBreakInput: number,
    force: number,
  ): Vec3 {
    const gasBreakForce = scaleVec3(forwardVector, force * gasBreakInput)
    const sideSpeed = this.getSidewaysVelocity(relativeVelocity, forwardVector)
    const magSide = Math.sqrt(
      sideSpeed[0] ** 2 + sideSpeed[1] ** 2 + sideSpeed[2] ** 2,
    )
    if (magSide < LATERAL_VELOCITY_DEAD_ZONE) {
      if (gasBreakInput === 0) {
        return [0, 0, 0]
      }
      return gasBreakForce
    }
    const k = this.params.lateralToForwardTransfer
    const gripMul =
      magSide > this.params.tireGripSlipSpeedThreshold
        ? this.params.lateralGripSlipScale
        : 1
    const effectiveLateralGrip = this.params.lateralGrip * gripMul
    const sideForce = scaleVec3(sideSpeed, -effectiveLateralGrip * (1 - k))
    const forwardFromLateral = scaleVec3(
      forwardVector,
      effectiveLateralGrip * magSide * k,
    )
    return this.addVec3(gasBreakForce, this.addVec3(sideForce, forwardFromLateral))
  }

  private getSidewaysVelocity(velocity: Vec3, forward: Vec3): Vec3 {
    const lenSq = forward[0]**2 + forward[1]**2 + forward[2]**2
    const invLen = lenSq > 1e-10 ? 1 / Math.sqrt(lenSq) : 0
    const fx = forward[0] * invLen
    const fy = forward[1] * invLen
    const fz = forward[2] * invLen
    const dot = velocity[0] * fx + velocity[1] * fy + velocity[2] * fz
    return [
      velocity[0] - dot * fx,
      velocity[1] - dot * fy,
      velocity[2] - dot * fz,
    ]
  }

  private calculateWheelAngle(input: TransformInput): void {
    const steering_angle=this.getAction(input, 'steering_angle')
    const analogSteering = input.analogActions?.steer_left || input.analogActions?.steer_right
    if(steering_angle || analogSteering){
      // Touch steering holds a target angle proportional to pad displacement.
      const target = steering_angle || (this.getAction(input, 'steer_left') - this.getAction(input, 'steer_right'))
      let targetAngle=clamp(target, -1, 1);
      const angleDiff=targetAngle-this.wheelAngle;
      const maxChange=this.params.steeringSpeed;
        if(Math.abs(angleDiff)>maxChange){
            targetAngle=this.wheelAngle+Math.sign(angleDiff)*maxChange;
        }
      this.wheelAngle = clamp(targetAngle, -1,1);
      return;
    }

    const currentVehicleSpeed = this.getForwardSpeed(input.velocity, input);
    const wheelSlowdown = 1 + (currentVehicleSpeed / 50);
    let factor = this.params.steeringSpeed;
    const left = this.getAction(input, 'steer_left')
    const right = this.getAction(input, 'steer_right')

    let force =  left - right;
    if (force === 0) {
      if (this.wheelAngle > 0) force = -1
      else if (this.wheelAngle < 0) force = 1
    }else{
      factor /= wheelSlowdown;
    }
    this.wheelAngle += force * factor
    this.wheelAngle = clamp(this.wheelAngle, -1, 1)
    if (this.wheelAngle < factor && this.wheelAngle > -factor) this.wheelAngle = 0
  }
}
