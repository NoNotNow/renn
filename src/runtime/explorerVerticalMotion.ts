import * as THREE from 'three'

export interface ExplorerVerticalInput {
  crouch: number
  airborne: boolean
  verticalSpeed: number
  lateral?: number
  forwardSpeed?: number
}

type Pose = { node: THREE.Object3D; rotation: THREE.Quaternion }
type Leg = { thigh: Pose; shin: Pose; foot: Pose }

/** Visual posture only. The character controller owns all root movement. */
export class ExplorerVerticalMotion {
  private crouch = 0
  private air = 0
  private airPitch = 0
  private lateral = 0
  private wasAirborne = false
  private runningLeap = false
  private leadLeg = 0
  private leapDirection = 1
  private lastVerticalSpeed = 0
  private landingTime = 1
  private landingStrength = 0
  private applied = false
  private readonly hipPosition = new THREE.Vector3()
  private readonly offset = new THREE.Quaternion()
  private readonly angles = new THREE.Euler()

  static create(root: THREE.Object3D): ExplorerVerticalMotion | null {
    let enabled = false
    let spine: THREE.Object3D | undefined
    let chest: THREE.Object3D | undefined
    let leftArm: THREE.Object3D | undefined
    let rightArm: THREE.Object3D | undefined
    root.traverse(node => {
      const rig = node.userData.characterRig
      if (rig?.explorerGait === true && rig.forwardAxis === '+Z') enabled = true
      switch (node.userData.characterRole) {
        case 'spine': spine = node; break
        case 'chest': chest = node; break
        case 'leftUpperArm': leftArm = node; break
        case 'rightUpperArm': rightArm = node; break
      }
    })
    const hips = root.getObjectByName('Explorer_Hips')
    const legs = ['L', 'R'].map(side => ({
      thigh: root.getObjectByName(`Explorer_${side}_Thigh`),
      shin: root.getObjectByName(`Explorer_${side}_Shin`),
      foot: root.getObjectByName(`Explorer_${side}_Foot`),
    }))
    if (!enabled || !hips || !spine || !chest || !leftArm || !rightArm ||
      legs.some(leg => !leg.thigh || !leg.shin || !leg.foot)) return null
    const pose = (node: THREE.Object3D): Pose => ({ node, rotation: node.quaternion.clone() })
    return new ExplorerVerticalMotion(hips, pose(spine), pose(chest), pose(leftArm), pose(rightArm),
      legs.map(leg => ({ thigh: pose(leg.thigh!), shin: pose(leg.shin!), foot: pose(leg.foot!) })))
  }

  private constructor(
    private readonly hips: THREE.Object3D,
    private readonly spine: Pose,
    private readonly chest: Pose,
    private readonly leftArm: Pose,
    private readonly rightArm: Pose,
    private readonly legs: Leg[],
  ) {}

  private forEachPose(fn: (pose: Pose) => void): void {
    fn(this.spine); fn(this.chest); fn(this.leftArm); fn(this.rightArm)
    for (const leg of this.legs) { fn(leg.thigh); fn(leg.shin); fn(leg.foot) }
  }

  /** Restore before the steering layer, braking layer and mixer are restored. */
  restoreBase(): void {
    if (!this.applied) return
    this.hips.position.copy(this.hipPosition)
    this.forEachPose(pose => pose.node.quaternion.copy(pose.rotation))
    this.applied = false
  }

  /** Capture the pose after steering, before posture offsets. */
  captureBase(): void {
    this.hipPosition.copy(this.hips.position)
    this.forEachPose(pose => pose.rotation.copy(pose.node.quaternion))
  }

  reset(): void {
    this.restoreBase()
    this.crouch = this.air = this.airPitch = this.lateral = 0
    this.wasAirborne = this.runningLeap = false
    this.landingTime = 1
    this.landingStrength = this.lastVerticalSpeed = 0
  }

  /** Apply before the final foot constraint pass. */
  advance(input: ExplorerVerticalInput, dt: number): void {
    if (!(dt > 0) || !Number.isFinite(dt) || !Number.isFinite(input.crouch) ||
      !Number.isFinite(input.verticalSpeed)) return
    this.restoreBase()
    const blend = 1 - Math.exp(-14 * Math.min(dt, 0.25))
    const approach = (value: number, target: number) => value + (target - value) * blend
    this.crouch = approach(this.crouch, THREE.MathUtils.clamp(input.crouch, 0, 1))
    // Return to the planted run promptly at touchdown.
    this.air = !input.airborne && this.runningLeap
      ? this.air * Math.exp(-30 * Math.min(dt, 0.25))
      : approach(this.air, input.airborne ? 1 : 0)
    this.airPitch = approach(this.airPitch, input.airborne ? THREE.MathUtils.clamp(input.verticalSpeed / 5, -1, 1) : 0)
    this.lateral = approach(this.lateral, THREE.MathUtils.clamp(input.lateral ?? 0, 0, 1))
    const forwardSpeed = Number.isFinite(input.forwardSpeed) ? input.forwardSpeed! : 0
    if (input.airborne && !this.wasAirborne) {
      this.runningLeap = input.verticalSpeed > 0.5 && Math.abs(forwardSpeed) > 2.4
      this.landingTime = 1
      if (this.runningLeap) {
        this.leapDirection = Math.sign(forwardSpeed)
        const left = this.angles.setFromQuaternion(this.legs[0]!.thigh.rotation).x
        const right = this.angles.setFromQuaternion(this.legs[1]!.thigh.rotation).x
        // Keep the leg already travelling forward as the lead throughout flight.
        this.leadLeg = (left - right) * this.leapDirection <= 0 ? 0 : 1
      }
    }
    if (!input.airborne && this.wasAirborne && this.runningLeap) {
      this.landingTime = 0
      this.landingStrength = THREE.MathUtils.clamp(-this.lastVerticalSpeed / 5, 0, 1)
    }
    this.wasAirborne = input.airborne
    if (input.airborne) this.lastVerticalSpeed = input.verticalSpeed
    const landing = this.landingTime < 0.2
      ? Math.sin(Math.PI * this.landingTime / 0.2) * this.landingStrength : 0
    this.landingTime += dt
    if (!input.airborne && this.air < 0.005) this.runningLeap = false
    const crouch = this.crouch * (1 - this.air)
    this.hips.position.y = this.hipPosition.y - 0.18 * crouch - 0.12 * this.lateral * (1 - this.air) * (1 - crouch) - 0.075 * landing
    const rotate = (pose: Pose, x: number, y = 0, z = 0) => {
      this.angles.set(x, y, z)
      this.offset.setFromEuler(this.angles)
      pose.node.quaternion.copy(pose.rotation).multiply(this.offset)
    }
    rotate(this.spine, 0.20 * crouch - 0.08 * this.airPitch + 0.16 * landing)
    rotate(this.chest, 0.10 * crouch - 0.04 * this.airPitch)
    const aim = (pose: Pose, x: number, weight: number) => {
      this.angles.setFromQuaternion(pose.rotation)
      this.angles.x = x
      this.offset.setFromEuler(this.angles)
      pose.node.quaternion.slerp(this.offset, weight)
    }
    if (this.runningLeap) {
      for (const [index, arm] of [this.leftArm, this.rightArm].entries()) {
        const lead = index === this.leadLeg
        rotate(arm, -0.22 * crouch)
        aim(arm, (lead ? 0.65 : -0.95) * this.leapDirection, this.air)
      }
    } else {
      rotate(this.leftArm, -0.22 * crouch + 0.35 * this.airPitch, 0, 0.18 * this.air)
      rotate(this.rightArm, -0.22 * crouch + 0.35 * this.airPitch, 0, -0.18 * this.air)
    }
    for (const [index, leg] of this.legs.entries()) {
      if (this.runningLeap) {
        const lead = index === this.leadLeg
        const descent = THREE.MathUtils.clamp(-this.airPitch, 0, 1)
        rotate(leg.thigh, -0.22 * landing)
        rotate(leg.shin, 0.44 * landing)
        rotate(leg.foot, -0.22 * landing)
        aim(leg.thigh, (lead ? -0.95 + 0.12 * descent : 0.48 - 0.36 * descent) * this.leapDirection, this.air)
        aim(leg.shin, lead ? 0.85 - 0.50 * descent : 0.25 + 0.85 * descent, this.air)
        aim(leg.foot, lead ? -0.12 : 0.70 - 0.25 * descent, this.air)
        continue
      }
      const thigh = -0.72 * crouch - 0.34 * this.air
      const shin = 1.40 * crouch + 0.72 * this.air
      rotate(leg.thigh, thigh - 0.22 * landing)
      rotate(leg.shin, shin + 0.44 * landing)
      rotate(leg.foot, -(thigh + shin) - 0.22 * landing)
    }
    this.applied = true
  }
}
