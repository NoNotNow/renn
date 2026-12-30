import * as THREE from 'three'
import { solveTwoBoneContact } from './twoBoneContact'

export interface ExplorerVerticalInput {
  crouch: number
  airborne: boolean
  verticalSpeed: number
  lateral?: number
  forwardSpeed?: number
  sitting?: boolean
  ladderPhase?: number
  fallHeight?: number
  mantle?: { progress: number; height: number; handTarget?: { x: number; y: number; z: number }; phase?: 'catch' | 'hang' | 'climb'; swing?: number }
}

type Pose = { node: THREE.Object3D; rotation: THREE.Quaternion }
type Leg = { thigh: Pose; shin: Pose; foot: Pose }
type Arm = { upper: Pose; fore?: Pose; sleeve?: Pose; hand?: Pose }

/** Visual posture only. The character controller owns all root movement. */
export class ExplorerVerticalMotion {
  private crouch = 0
  private air = 0
  private airPitch = 0
  private lateral = 0
  private seated = 0
  private ladder = 0
  private wasAirborne = false
  private runningLeap = false
  private wasMantling = false
  private mantleLead = 0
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
    let head: THREE.Object3D | undefined
    root.traverse(node => {
      const rig = node.userData.characterRig
      if (rig?.explorerGait === true && rig.forwardAxis === '+Z') enabled = true
      switch (node.userData.characterRole) {
        case 'spine': spine = node; break
        case 'chest': chest = node; break
        case 'leftUpperArm': leftArm = node; break
        case 'rightUpperArm': rightArm = node; break
        case 'head': head = node; break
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
    const upperArms = [pose(leftArm), pose(rightArm)]
    const arms = ['L', 'R'].map((side, index): Arm => {
      const fore = root.getObjectByName(`Explorer_${side}_Forearm`)
      const sleeve = root.getObjectByName(`Explorer_${side}_ElbowSleeve`)
      const hand = root.getObjectByName(`Explorer_${side}_Hand`)
      return { upper: upperArms[index]!, fore: fore ? pose(fore) : undefined,
        sleeve: sleeve ? pose(sleeve) : undefined, hand: hand ? pose(hand) : undefined }
    })
    return new ExplorerVerticalMotion(hips, pose(spine), pose(chest), upperArms[0]!, upperArms[1]!,
      legs.map(leg => ({ thigh: pose(leg.thigh!), shin: pose(leg.shin!), foot: pose(leg.foot!) })), arms, head)
  }

  private constructor(
    private readonly hips: THREE.Object3D,
    private readonly spine: Pose,
    private readonly chest: Pose,
    private readonly leftArm: Pose,
    private readonly rightArm: Pose,
    private readonly legs: Leg[],
    private readonly arms: Arm[],
    private readonly head?: THREE.Object3D,
  ) {}

  private forEachPose(fn: (pose: Pose) => void): void {
    fn(this.spine); fn(this.chest); fn(this.leftArm); fn(this.rightArm)
    for (const leg of this.legs) { fn(leg.thigh); fn(leg.shin); fn(leg.foot) }
    for (const arm of this.arms) { if (arm.fore) fn(arm.fore); if (arm.sleeve) fn(arm.sleeve); if (arm.hand) fn(arm.hand) }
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
    this.crouch = this.air = this.airPitch = this.lateral = this.seated = this.ladder = 0
    this.wasAirborne = this.runningLeap = this.wasMantling = false
    this.landingTime = 1
    this.landingStrength = this.lastVerticalSpeed = 0
  }

  /** Apply before the final foot constraint pass. */
  advance(input: ExplorerVerticalInput, dt: number): void {
    if (!(dt > 0) || !Number.isFinite(dt) || !Number.isFinite(input.crouch) ||
      !Number.isFinite(input.verticalSpeed)) return
    this.restoreBase()
    const mantle = input.mantle && Number.isFinite(input.mantle.progress) && Number.isFinite(input.mantle.height)
      ? input.mantle : undefined
    const ladderPhase = Number.isFinite(input.ladderPhase) ? input.ladderPhase : undefined
    const airborne = input.airborne && !mantle && !input.sitting && ladderPhase === undefined
    if (input.sitting || ladderPhase !== undefined) {
      this.landingTime = 1
      this.landingStrength = 0
      this.runningLeap = false
    }
    const phaseProgress = mantle ? THREE.MathUtils.clamp(mantle.progress, 0, 1) : 0
    const progress = mantle?.phase === 'catch' ? 0.22 * phaseProgress
      : mantle?.phase === 'hang' ? 0.22 : mantle?.phase === 'climb' ? 0.22 + 0.78 * phaseProgress : phaseProgress
    const hang = mantle?.phase ? 1 - THREE.MathUtils.smoothstep(progress, 0.22, 0.42) : 0
    const mantleWeight = mantle ? THREE.MathUtils.smoothstep(progress, 0, 0.18) *
      (1 - THREE.MathUtils.smoothstep(progress, 0.78, 1)) : 0
    const mantleHeight = mantle ? THREE.MathUtils.smoothstep(mantle.height, 0.35, 1.4) : 0
    if (mantle && !this.wasMantling) {
      const left = this.angles.setFromQuaternion(this.legs[0]!.thigh.rotation).x
      const right = this.angles.setFromQuaternion(this.legs[1]!.thigh.rotation).x
      this.mantleLead = left <= right ? 0 : 1
    }
    this.wasMantling = !!mantle
    const blend = 1 - Math.exp(-14 * Math.min(dt, 0.25))
    const approach = (value: number, target: number) => value + (target - value) * blend
    this.crouch = approach(this.crouch, THREE.MathUtils.clamp(input.crouch, 0, 1))
    this.seated = approach(this.seated, input.sitting ? 1 : 0)
    this.ladder = approach(this.ladder, ladderPhase === undefined ? 0 : 1)
    // Return to the planted run promptly at touchdown.
    this.air = !airborne && this.runningLeap
      ? this.air * Math.exp(-30 * Math.min(dt, 0.25))
      : approach(this.air, airborne ? 1 : 0)
    this.airPitch = approach(this.airPitch, airborne ? THREE.MathUtils.clamp(input.verticalSpeed / 5, -1, 1) : 0)
    this.lateral = approach(this.lateral, THREE.MathUtils.clamp(input.lateral ?? 0, 0, 1))
    const forwardSpeed = Number.isFinite(input.forwardSpeed) ? input.forwardSpeed! : 0
    if (airborne && !this.wasAirborne) {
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
    if (!airborne && this.wasAirborne && !mantle &&
      (this.runningLeap || (Number.isFinite(input.fallHeight) && input.fallHeight! > 0))) {
      this.landingTime = 0
      this.landingStrength = Number.isFinite(input.fallHeight)
        ? 1.65 * THREE.MathUtils.clamp(input.fallHeight! / 1.6, 0, 1)
        : THREE.MathUtils.clamp(-this.lastVerticalSpeed / 5, 0, 1)
    }
    this.wasAirborne = airborne
    if (airborne) this.lastVerticalSpeed = input.verticalSpeed
    const landing = this.landingTime < 0.2
      ? Math.sin(Math.PI * this.landingTime / 0.2) * this.landingStrength : 0
    this.landingTime += dt
    if (!airborne && this.air < 0.005) this.runningLeap = false
    const crouch = this.crouch * (1 - this.air) * (1 - this.seated)
    this.hips.position.y = this.hipPosition.y - 0.66 * this.seated - 0.18 * crouch -
      0.12 * this.lateral * (1 - this.air) * (1 - crouch) * (1 - this.seated) - 0.075 * landing
    const rotate = (pose: Pose, x: number, y = 0, z = 0) => {
      this.angles.set(x, y, z)
      this.offset.setFromEuler(this.angles)
      pose.node.quaternion.copy(pose.rotation).multiply(this.offset)
    }
    // Keep the chest upright while hanging. Lean over only after the pull begins.
    const pull = mantle?.phase
      ? mantle.phase === 'climb' ? mantleWeight * THREE.MathUtils.smoothstep(phaseProgress, 0.28, 0.7) *
        (1 - THREE.MathUtils.smoothstep(phaseProgress, 0.78, 1)) : 0
      : mantleWeight * (1 - THREE.MathUtils.smoothstep(progress, 0.6, 0.92))
    const hangLean = mantle?.phase ? -0.10 * mantleWeight * hang : 0
    const swing = mantle?.phase === 'hang' && Number.isFinite(mantle.swing)
      ? THREE.MathUtils.clamp(mantle.swing!, -1.2, 1.2) : 0
    this.hips.position.y -= 0.045 * mantleWeight * mantleHeight
    rotate(this.spine, 0.20 * crouch - 0.08 * this.airPitch + 0.16 * landing + 0.38 * pull + hangLean + swing)
    rotate(this.chest, 0.10 * crouch - 0.04 * this.airPitch + 0.20 * pull + 0.5 * hangLean)
    if (mantle?.handTarget && this.head) {
      this.keepHeadOutsideLedge(mantle.handTarget, mantleWeight)
    }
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
    const ladderStep = Math.sin(ladderPhase ?? 0)
    if (this.ladder > 0.001) {
      for (const [index, arm] of this.arms.entries()) {
        const step = ladderStep * (index === 0 ? 1 : -1)
        rotate(arm.upper, 0)
        aim(arm.upper, -1.65 + 0.52 * step, this.ladder)
        if (arm.fore) { rotate(arm.fore, 0); aim(arm.fore, -0.5, this.ladder) }
      }
    }
    for (const [index, leg] of this.legs.entries()) {
      if (this.seated > 0.001) {
        rotate(leg.thigh, 0); rotate(leg.shin, 0); rotate(leg.foot, 0)
        // Sit on the ground with knees raised and soles facing down.
        aim(leg.thigh, -1.85, this.seated)
        aim(leg.shin, 0.90, this.seated)
        aim(leg.foot, 0.95, this.seated)
        continue
      }
      if (this.ladder > 0.001) {
        const step = ladderStep * (index === 0 ? 1 : -1)
        rotate(leg.thigh, 0); rotate(leg.shin, 0); rotate(leg.foot, 0)
        aim(leg.thigh, -0.35 - 0.55 * step, this.ladder)
        aim(leg.shin, 0.75 + 0.4 * step, this.ladder)
        aim(leg.foot, 0, this.ladder)
        continue
      }
      if (mantleWeight > 0) {
        const lead = index === this.mantleLead
        const tuck = THREE.MathUtils.smoothstep(progress, 0.30, 0.65)
        const stand = THREE.MathUtils.smoothstep(progress, 0.73, 1)
        const climbThigh = lead ? -0.55 - (0.50 + 0.35 * mantleHeight) * tuck : 0.45 - 0.95 * tuck
        const thigh = THREE.MathUtils.lerp(climbThigh, lead ? -0.15 : 0.12, hang)
        rotate(leg.thigh, 0)
        rotate(leg.shin, 0)
        rotate(leg.foot, 0)
        aim(leg.thigh, thigh * (1 - 0.4 * stand) + swing, mantleWeight)
        const shin = THREE.MathUtils.lerp(lead ? 0.65 + 1.05 * tuck : 0.3 + 0.9 * tuck, 0.32, hang)
        aim(leg.shin, shin * (1 - 0.45 * stand), mantleWeight)
        aim(leg.foot, lead ? -0.25 : 0.65 * (1 - tuck), mantleWeight)
        continue
      }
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
    if (mantleWeight > 0) {
      const push = THREE.MathUtils.smoothstep(progress, 0.34, 0.78)
      for (const arm of this.arms) {
        rotate(arm.upper, 0)
        aim(arm.upper, -2.0 + 1.55 * push, mantleWeight)
      }
      const target = mantle?.handTarget
      if (target && [target.x, target.y, target.z].every(Number.isFinite)) {
        const left = this.arms[0]!.upper.node.getWorldPosition(new THREE.Vector3())
        const right = this.arms[1]!.upper.node.getWorldPosition(new THREE.Vector3())
        const side = left.clone().sub(right)
        const span = side.length()
        if (span > 1e-6) {
          side.normalize()
          const up = new THREE.Vector3(0, 1, 0)
          const forward = side.clone().cross(up).normalize()
          const handWeight = THREE.MathUtils.smoothstep(progress, 0.025, 0.22) *
            (1 - THREE.MathUtils.smoothstep(progress, 0.62, 0.88))
          for (const [index, arm] of this.arms.entries()) {
            if (!arm.fore || !arm.hand || handWeight <= 0) continue
            const outward = side.clone().multiplyScalar(index === 0 ? 1 : -1)
            const wrist = new THREE.Vector3(target.x, target.y + span * 0.16, target.z)
              .addScaledVector(outward, span * 0.32)
            // Approach from outside the face before settling the palm onto the top.
            const approach = mantle?.phase === 'catch' ? 1 - THREE.MathUtils.smoothstep(phaseProgress, 0.25, 0.9) : 0
            wrist.addScaledVector(forward, -span * 0.4 * approach).addScaledVector(up, span * 0.2 * approach)
            this.reachHand(arm, wrist, outward.clone().add(new THREE.Vector3(0, -0.65, 0)), handWeight,
              forward, new THREE.Vector3(target.x, target.y, target.z), span)
          }
        }
      }
    }
    this.applied = true
  }

  /** Limit forward torso lean until the head clears the ledge. */
  private keepHeadOutsideLedge(target: { x: number; y: number; z: number }, weight: number): void {
    if (!this.head || weight <= 0 || ![target.x, target.y, target.z].every(Number.isFinite)) return
    const head = this.head
    const left = this.leftArm.node.getWorldPosition(new THREE.Vector3())
    const right = this.rightArm.node.getWorldPosition(new THREE.Vector3())
    const side = left.sub(right)
    const span = side.length()
    if (span < 1e-6) return
    const up = new THREE.Vector3(0, 1, 0)
    const forward = side.normalize().cross(up).normalize()
    const surface = new THREE.Vector3(target.x, target.y, target.z)
    const radius = span * 0.43
    const penetration = () => {
      const rotation = head.getWorldQuaternion(new THREE.Quaternion())
      const center = head.getWorldPosition(new THREE.Vector3())
        .add(new THREE.Vector3(0, span * 0.35, span * 0.16).applyQuaternion(rotation))
      const aboveLip = Math.max(0, center.y - target.y - span * 0.05)
      if (aboveLip >= radius) return 0
      const extent = Math.sqrt(Math.max(0, radius * radius - aboveLip * aboveLip))
      return center.sub(surface).dot(forward) + extent + 0.06
    }
    if (penetration() <= 0) return
    // Find the smallest backward lean that clears the head, with a continuous
    // allowance for the head passing above the edge.
    const base = this.spine.node.quaternion.clone()
    const axis = new THREE.Vector3(1, 0, 0)
    const setLean = (angle: number) => this.spine.node.quaternion.copy(base)
      .multiply(new THREE.Quaternion().setFromAxisAngle(axis, -angle))
    let low = 0, high = 0.84
    setLean(high)
    if (penetration() > 0) return
    for (let i = 0; i < 8; i++) {
      const mid = (low + high) * 0.5
      setLean(mid)
      if (penetration() > 0) low = mid
      else high = mid
    }
    setLean(high)
  }

  /** Aim the two arm links toward a ledge contact, clamping unreachable targets. */
  private reachHand(arm: Arm, wrist: THREE.Vector3, pole: THREE.Vector3, weight: number,
    forward: THREE.Vector3, surface: THREE.Vector3, span: number): void {
    if (!arm.fore || !arm.hand) return
    const upper = arm.upper.node, fore = arm.fore.node, hand = arm.hand.node
    const shoulder = upper.getWorldPosition(new THREE.Vector3())
    const elbow = fore.getWorldPosition(new THREE.Vector3())
    const currentWrist = hand.getWorldPosition(new THREE.Vector3())
    const solution = solveTwoBoneContact(shoulder, wrist, pole, shoulder.distanceTo(elbow), elbow.distanceTo(currentWrist))
    if (!solution) return
    const aimLink = (bone: THREE.Object3D, child: THREE.Object3D, target: THREE.Vector3, blend: number) => {
      const origin = bone.getWorldPosition(new THREE.Vector3())
      const current = child.getWorldPosition(new THREE.Vector3()).sub(origin).normalize()
      const desired = target.clone().sub(origin).normalize()
      const rotation = new THREE.Quaternion().setFromUnitVectors(current, desired)
        .multiply(bone.getWorldQuaternion(new THREE.Quaternion()))
      if (bone.parent) rotation.premultiply(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
      bone.quaternion.slerp(rotation, blend)
      bone.updateWorldMatrix(true, true)
    }
    aimLink(upper, fore, solution.joint, weight)
    aimLink(fore, hand, solution.end, weight)
    // Keep the wrist outside the face until it has enough clearance over the lip.
    const actual = hand.getWorldPosition(new THREE.Vector3())
    const clearance = THREE.MathUtils.smoothstep(actual.y - surface.y, span * 0.03, span * 0.18)
    const limit = -(0.06 + span * 0.12) * (1 - clearance) + span * 0.12 * clearance
    const intrusion = actual.clone().sub(surface).dot(forward) - limit
    if (intrusion > 0) {
      const shoulderNow = upper.getWorldPosition(new THREE.Vector3())
      const elbowNow = fore.getWorldPosition(new THREE.Vector3())
      const safe = actual.clone().addScaledVector(forward, -intrusion)
      const correction = solveTwoBoneContact(shoulderNow, safe, pole, shoulderNow.distanceTo(elbowNow), elbowNow.distanceTo(actual))
      if (correction) {
        aimLink(upper, fore, correction.joint, 1)
        aimLink(fore, hand, correction.end, 1)
      }
    }
    // Local -Y follows the fingers and local +Z is the back of the hand.
    // Turn the fingers upward below the lip, then forward with the palm down.
    const up = new THREE.Vector3(0, 1, 0)
    const side = up.clone().cross(forward).normalize()
    const flat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, forward.clone().negate(), up))
    const vertical = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up.clone().negate(), forward.clone().negate()))
    const wristY = hand.getWorldPosition(new THREE.Vector3()).y
    const layFlat = THREE.MathUtils.smoothstep(wristY - surface.y, span * 0.015, span * 0.15)
    const desired = vertical.slerp(flat, layFlat)
    if (hand.parent) desired.premultiply(hand.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
    hand.quaternion.slerp(desired, weight)
    if (arm.sleeve) {
      const delta = arm.fore.rotation.clone().invert().multiply(fore.quaternion)
      const half = new THREE.Quaternion().slerp(delta, 0.5)
      arm.sleeve.node.quaternion.copy(arm.sleeve.rotation).multiply(half)
    }
  }
}
