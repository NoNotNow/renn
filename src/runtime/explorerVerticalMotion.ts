import * as THREE from 'three'
import { solveTwoBoneContact } from './twoBoneContact'
import { applyLadderContacts, type ExplorerLadder } from './explorerLadderContacts'

export interface ExplorerVerticalInput {
  crouch: number
  airborne: boolean
  verticalSpeed: number
  lateral?: number
  forwardSpeed?: number
  standingJump?: { phase: 'prepare' | 'flight'; progress: number }
  traversal?: boolean
  sitting?: boolean
  seatPose?: { x: number; y: number; z: number; surface: { x: number; y: number; z: number } }
  ladderPhase?: number
  ladder?: ExplorerLadder
  fallHeight?: number
  mantle?: { progress: number; height: number; style?: 'step'; landingTarget?: { x: number; y: number; z: number };
    handTarget?: { x: number; y: number; z: number };
    handTargets?: { left: { x: number; y: number; z: number }; right: { x: number; y: number; z: number } };
    phase?: 'catch' | 'hang' | 'climb'; swing?: number; shimmy?: number }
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
  private wasStandingFlight = false
  private standingLandingTime = 1
  private readonly seatOffset = new THREE.Vector3()
  private hasSeatOffset = false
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
    return new ExplorerVerticalMotion(root, hips, pose(spine), pose(chest), upperArms[0]!, upperArms[1]!,
      legs.map(leg => ({ thigh: pose(leg.thigh!), shin: pose(leg.shin!), foot: pose(leg.foot!) })), arms, head)
  }

  private constructor(
    private readonly root: THREE.Object3D,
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
    this.standingLandingTime = 1
    this.wasStandingFlight = false
    this.landingStrength = this.lastVerticalSpeed = 0
    this.hasSeatOffset = false
  }

  /** Apply before the final foot constraint pass. */
  advance(input: ExplorerVerticalInput, dt: number): void {
    if (!(dt > 0) || !Number.isFinite(dt) || !Number.isFinite(input.crouch) ||
      !Number.isFinite(input.verticalSpeed)) return
    this.restoreBase()
    const mantle = input.mantle && Number.isFinite(input.mantle.progress) && Number.isFinite(input.mantle.height)
      ? input.mantle : undefined
    const ladderPhase = Number.isFinite(input.ladderPhase) ? input.ladderPhase : undefined
    const crossing = input.ladder?.transition
    const crossingProgress = crossing && Number.isFinite(crossing.progress)
      ? THREE.MathUtils.clamp(crossing.kind === 'enter' ? 1 - crossing.progress : crossing.progress, 0, 1) : 0
    const airborne = input.airborne && !mantle && !input.sitting && ladderPhase === undefined
    const jump = !mantle && !input.sitting && ladderPhase === undefined &&
      input.standingJump && Number.isFinite(input.standingJump.progress) ? input.standingJump : undefined
    const jumpProgress = jump ? THREE.MathUtils.clamp(jump.progress, 0, 1) : 0
    const preparing = jump?.phase === 'prepare' && !airborne
    const standingFlight = jump?.phase === 'flight' && airborne
    if (this.wasStandingFlight && !airborne && !mantle && !input.sitting && ladderPhase === undefined) {
      this.standingLandingTime = 0
    }
    this.wasStandingFlight = standingFlight
    const standingLand = !airborne && !jump && this.standingLandingTime < 0.14
      ? 1 - THREE.MathUtils.smoothstep(this.standingLandingTime, 0, 0.14) : 0
    this.standingLandingTime += dt
    if (input.sitting || ladderPhase !== undefined) {
      this.landingTime = 1
      this.landingStrength = 0
      this.runningLeap = false
    }
    const phaseProgress = mantle ? THREE.MathUtils.clamp(mantle.progress, 0, 1) : 0
    const step = mantle?.style === 'step' && mantle.handTarget && mantle.landingTarget
      ? mantle : undefined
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
    this.seated += ((input.sitting ? 1 : 0) - this.seated) *
      (1 - Math.exp(-(input.traversal ? 7 : 14) * Math.min(dt, 0.25)))
    this.ladder = Math.min(approach(this.ladder, ladderPhase === undefined || input.ladder ? 0 : 1),
      1 - THREE.MathUtils.smoothstep(crossingProgress, 0.70, 1))
    // Return to the planted run promptly at touchdown.
    this.air = !airborne && this.runningLeap
      ? this.air * Math.exp(-30 * Math.min(dt, 0.25))
      : approach(this.air, airborne ? 1 : 0)
    this.airPitch = approach(this.airPitch, airborne ? THREE.MathUtils.clamp(input.verticalSpeed / 5, -1, 1) : 0)
    this.lateral = approach(this.lateral, THREE.MathUtils.clamp(input.lateral ?? 0, 0, 1))
    const forwardSpeed = Number.isFinite(input.forwardSpeed) ? input.forwardSpeed! : 0
    if (airborne && !this.wasAirborne) {
      this.runningLeap = !standingFlight && input.verticalSpeed > 0.5 && Math.abs(forwardSpeed) > 2.4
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
        ? (input.traversal ? 2.3 : 1.65) * THREE.MathUtils.clamp(input.fallHeight! / 1.6, 0, 1)
        : (input.traversal ? 1.4 : 1) * THREE.MathUtils.clamp(-this.lastVerticalSpeed / 5, 0, 1)
    }
    this.wasAirborne = airborne
    if (airborne) this.lastVerticalSpeed = input.verticalSpeed
    const landingDuration = input.traversal ? 0.26 : 0.2
    const landing = this.landingTime < landingDuration
      ? Math.sin(Math.PI * this.landingTime / landingDuration) * this.landingStrength : 0
    this.landingTime += dt
    if (!airborne && this.air < 0.005) this.runningLeap = false
    // Load the hips as the arms swing back, then extend through takeoff.
    const jumpLoad = preparing
      ? THREE.MathUtils.smoothstep(jumpProgress, 0, 0.60) *
        (1 - THREE.MathUtils.smoothstep(jumpProgress, 0.60, 1)) : 0
    const crouch = Math.max(this.crouch * (1 - this.air) * (1 - this.seated), jumpLoad)
    this.hips.position.y = this.hipPosition.y - 0.66 * this.seated - 0.18 * crouch -
      0.12 * (mantle ? 0 : this.lateral) * (1 - this.air) * (1 - crouch) * (1 - this.seated) - 0.075 * landing
    if (input.traversal && input.seatPose) {
      const { x, y, z, surface } = input.seatPose
      this.seatOffset.set(surface.x - x, surface.y + 0.085 - y, surface.z - z)
      this.hasSeatOffset = true
    }
    if (this.hasSeatOffset && this.seated > 0.001 && this.hips.parent) {
      // Keep the pelvis over the measured lip while the collision capsule
      // remains outside it. Retain the offset through the stand-up blend.
      const base = this.hips.parent.localToWorld(this.hipPosition.clone())
      const origin = this.root.getWorldPosition(new THREE.Vector3())
      const neutral = base.sub(origin)
      const target = neutral.lerp(this.seatOffset, this.seated).add(origin)
      this.hips.position.copy(this.hips.parent.worldToLocal(target))
    } else if (this.seated <= 0.001 && !input.seatPose) {
      this.hasSeatOffset = false
    }
    const rotate = (pose: Pose, x: number, y = 0, z = 0) => {
      this.angles.set(x, y, z)
      this.offset.setFromEuler(this.angles)
      pose.node.quaternion.copy(pose.rotation).multiply(this.offset)
    }
    // Keep the chest upright while hanging. Lean over only after the pull begins.
    const stepBrace = step ? THREE.MathUtils.smoothstep(progress, 0.015, 0.20) *
      (1 - THREE.MathUtils.smoothstep(progress, 0.57, 0.90)) : 0
    const pull = step ? 0 : mantle?.phase
      ? mantle.phase === 'climb' ? mantleWeight * THREE.MathUtils.smoothstep(phaseProgress, 0.28, 0.7) *
        (1 - THREE.MathUtils.smoothstep(phaseProgress, 0.78, 1)) : 0
      : mantleWeight * (1 - THREE.MathUtils.smoothstep(progress, 0.6, 0.92))
    const pullingUp = input.traversal && mantle?.phase === 'climb' && mantle.handTarget
    // The full capsule has to rise before it can move across the lip. Keep
    // the pelvis tucked until the arms have pressed the chest over the edge.
    const press = pullingUp ? THREE.MathUtils.smoothstep(phaseProgress, 0.18, 0.45) *
      (1 - THREE.MathUtils.smoothstep(phaseProgress, 0.58, 0.95)) : 0
    const hangLean = mantle?.phase ? -0.10 * mantleWeight * hang : 0
    const swing = mantle?.phase === 'hang' && Number.isFinite(mantle.swing)
      ? THREE.MathUtils.clamp(mantle.swing!, -1.2, 1.2) : 0
    this.hips.position.y -= 0.045 * mantleWeight * mantleHeight
    const brace = THREE.MathUtils.smoothstep(crossingProgress, 0.08, 0.45) *
      (1 - THREE.MathUtils.smoothstep(crossingProgress, 0.73, 1))
    const leanBrace = THREE.MathUtils.smoothstep(crossingProgress, 0.08, 0.45) *
      (1 - THREE.MathUtils.smoothstep(crossingProgress, 0.52, 1))
    // Lower the pelvis and lean over the landing while the palms support the crossing.
    // Extend the legs as the leading foot takes weight on the deck. Keeping
    // the pelvis deep here folds the shin through the landing surface.
    this.hips.position.y -= 0.72 * brace * (1 - 0.55 * THREE.MathUtils.smoothstep(crossingProgress, 0.58, 0.82))
    const reachOverDeck = THREE.MathUtils.smoothstep(crossingProgress, 0.48, 0.62) *
      (1 - THREE.MathUtils.smoothstep(crossingProgress, 0.70, 0.90))
    rotate(this.spine, 0.20 * crouch - 0.08 * this.airPitch + 0.16 * landing + 0.38 * pull + 0.62 * press + hangLean + swing + 1.12 * leanBrace + 0.22 * reachOverDeck + 0.92 * stepBrace)
    rotate(this.chest, 0.10 * crouch - 0.04 * this.airPitch + 0.20 * pull + 0.5 * hangLean + 0.30 * leanBrace + 0.24 * stepBrace)
    if (step?.handTarget && stepBrace > 0) {
      // Keep the shoulders over the planted palms as the collision body rises.
      const shoulderY = (this.leftArm.node.getWorldPosition(new THREE.Vector3()).y +
        this.rightArm.node.getWorldPosition(new THREE.Vector3()).y) / 2
      const scale = this.hips.getWorldScale(new THREE.Vector3()).y
      if (scale > 0) this.hips.position.y -= Math.min(0.65, Math.max(0,
        (shoulderY - step.handTarget.y) / scale - 0.12)) * stepBrace *
        THREE.MathUtils.smoothstep(progress, 0.16, 0.32)
    }
    if (pullingUp && press > 0) {
      const shoulder = this.leftArm.node.getWorldPosition(new THREE.Vector3())
      const right = this.rightArm.node.getWorldPosition(new THREE.Vector3())
      const shoulderY = (shoulder.y + right.y) / 2
      const scale = this.hips.getWorldScale(new THREE.Vector3()).y
      const excess = shoulderY - pullingUp.y - 0.32 * scale
      if (excess > 0 && scale > 0) this.hips.position.y -= Math.min(0.94, excess / scale) *
        (1 - THREE.MathUtils.smoothstep(phaseProgress, 0.56, 0.94))
    }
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
    if (preparing || standingFlight || standingLand > 0) {
      for (const arm of [this.leftArm, this.rightArm]) {
        const neutral = this.angles.setFromQuaternion(arm.rotation).x
        const back = THREE.MathUtils.lerp(neutral, 0.95, THREE.MathUtils.smoothstep(jumpProgress, 0, 0.60))
        const swing = THREE.MathUtils.lerp(back, -2.55, THREE.MathUtils.smoothstep(jumpProgress, 0.60, 1))
        const flight = THREE.MathUtils.lerp(-2.55, -0.55, THREE.MathUtils.smoothstep(jumpProgress, 0, 0.82))
        const target = preparing ? swing : standingFlight ? flight : -0.55
        // Retain the normal pose as the landing blend releases.
        const normal = arm.node.quaternion.clone()
        rotate(arm, 0)
        aim(arm, target, 1)
        if (standingLand > 0) arm.node.quaternion.slerp(normal, 1 - standingLand)
      }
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
        // Rest the thighs on the lip and let the lower legs hang down.
        aim(leg.thigh, input.traversal ? -1.52 : -1.85, this.seated)
        aim(leg.shin, input.traversal ? 1.52 : 0.90, this.seated)
        aim(leg.foot, input.traversal ? 0 : 0.95, this.seated)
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
        const stepTuck = step ? THREE.MathUtils.smoothstep(progress, lead ? 0.16 : 0.40, lead ? 0.55 : 0.77) *
          (1 - THREE.MathUtils.smoothstep(progress, lead ? 0.76 : 0.87, 1)) : 0
        const thigh = step
          ? THREE.MathUtils.lerp(lead ? -0.12 : 0.05, lead ? -1.20 : -0.78, stepTuck)
          : THREE.MathUtils.lerp(climbThigh, lead ? -0.15 : 0.12, hang)
        const legWeight = mantleWeight * (step ? THREE.MathUtils.smoothstep(progress, 0.15, 0.29) : 1)
        rotate(leg.thigh, 0)
        rotate(leg.shin, 0)
        rotate(leg.foot, 0)
        aim(leg.thigh, thigh * (1 - 0.4 * stand) + swing - (lead ? 0.4 : 0.55) * press, legWeight)
        const shin = step ? 0.18 + 1.20 * stepTuck
          : THREE.MathUtils.lerp(lead ? 0.65 + 1.05 * tuck : 0.3 + 0.9 * tuck, 0.32, hang)
        aim(leg.shin, shin * (1 - 0.45 * stand) + 0.48 * press, legWeight)
        aim(leg.foot, lead ? -0.25 : 0.65 * (1 - tuck), legWeight)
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
      if (standingFlight || standingLand > 0) {
        const tuck = THREE.MathUtils.smoothstep(jumpProgress, 0, 0.45)
        const reach = THREE.MathUtils.smoothstep(jumpProgress, 0.45, 1)
        const thigh = standingFlight
          ? THREE.MathUtils.lerp(THREE.MathUtils.lerp(-0.12, -0.65, tuck), -1.0, reach) : -1.0
        const shin = standingFlight
          ? THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.22, 1.08, tuck), 0.45, reach) : 0.45
        const foot = standingFlight
          ? THREE.MathUtils.lerp(THREE.MathUtils.lerp(-0.10, 0.25, tuck), -0.05, reach) : -0.05
        rotate(leg.thigh, THREE.MathUtils.lerp(-0.72 * crouch - 0.22 * landing, thigh, standingFlight ? 1 : standingLand))
        rotate(leg.shin, THREE.MathUtils.lerp(1.40 * crouch + 0.44 * landing, shin, standingFlight ? 1 : standingLand))
        rotate(leg.foot, THREE.MathUtils.lerp(-0.68 * crouch - 0.22 * landing, foot, standingFlight ? 1 : standingLand))
        continue
      }
      const thigh = -0.72 * crouch - 0.34 * this.air
      const shin = 1.40 * crouch + 0.72 * this.air
      rotate(leg.thigh, thigh - 0.22 * landing)
      rotate(leg.shin, shin + 0.44 * landing)
      rotate(leg.foot, -(thigh + shin) - 0.22 * landing)
    }
    if (step?.landingTarget && step.handTarget) {
      this.placeStepFeet(step.landingTarget, step.handTarget, step.height, progress)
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
          // A running pose can leave one shoulder lower. Keep the higher
          // grip reachable without stretching either arm or lowering a wrist.
          if (input.traversal && mantle?.phase === 'hang' && mantle.handTargets) {
            const scale = this.hips.getWorldScale(new THREE.Vector3()).y
            let rise = 0
            for (const [index, arm] of this.arms.entries()) {
              if (!arm.fore || !arm.hand) continue
              const shoulder = index === 0 ? left : right
              const grip = index === 0 ? mantle.handTargets.left : mantle.handTargets.right
              const elbow = arm.fore.node.getWorldPosition(new THREE.Vector3())
              const reach = shoulder.distanceTo(elbow) + elbow.distanceTo(arm.hand.node.getWorldPosition(new THREE.Vector3()))
              const horizontal = Math.max(0, Math.hypot(grip.x - shoulder.x, grip.z - shoulder.z) - 0.03 * scale)
              const vertical = Math.sqrt(Math.max(0, reach ** 2 - horizontal ** 2))
              rise = Math.max(rise, grip.y + 0.016 * scale - shoulder.y - vertical)
            }
            if (scale > 0) this.hips.position.y += Math.min(0.10, rise / scale)
          }
          side.normalize()
          const up = new THREE.Vector3(0, 1, 0)
          const forward = side.clone().cross(up).normalize()
          for (const [index, arm] of this.arms.entries()) {
            const handWeight = step
              ? THREE.MathUtils.smoothstep(progress, 0, 0.13) *
                (1 - THREE.MathUtils.smoothstep(progress, index ? 0.62 : 0.57, index ? 0.92 : 0.86))
              : THREE.MathUtils.smoothstep(progress, 0.025, 0.22) *
                (1 - THREE.MathUtils.smoothstep(progress, 0.62, 0.88))
            if (!arm.fore || !arm.hand || handWeight <= 0) continue
            const outward = side.clone().multiplyScalar(index === 0 ? 1 : -1)
            const explicit = index === 0 ? mantle?.handTargets?.left : mantle?.handTargets?.right
            const palm = explicit && [explicit.x, explicit.y, explicit.z].every(Number.isFinite)
              ? new THREE.Vector3(explicit.x, explicit.y, explicit.z)
              : new THREE.Vector3(target.x, target.y, target.z).addScaledVector(outward, Math.min(0.17, span * 0.95))
            // Approach from outside the face before settling the palm onto the top.
            const approach = step ? 1 - THREE.MathUtils.smoothstep(progress, 0, 0.14)
              : mantle?.phase === 'catch' ? 1 - THREE.MathUtils.smoothstep(phaseProgress, 0.25, 0.9) : 0
            palm.addScaledVector(forward, -span * (step ? 1 : 0.4) * approach)
              .addScaledVector(up, span * (step ? 0.45 : 0.2) * approach)
            this.reachHand(arm, palm, outward.clone().add(new THREE.Vector3(0, -0.65, 0)), handWeight,
              forward, index === 0 ? 1 : -1, span)
          }
        }
      }
    }
    if (input.ladder) applyLadderContacts(this.root, input.ladder)
    this.applied = true
  }

  /** Guide each foot onto the deck as weight passes over the braced hands. */
  private placeStepFeet(landing: { x: number; y: number; z: number },
    hand: { x: number; y: number; z: number }, height: number, progress: number): void {
    if (![landing.x, landing.y, landing.z, hand.x, hand.y, hand.z].every(Number.isFinite)) return
    const side = this.leftArm.node.getWorldPosition(new THREE.Vector3())
      .sub(this.rightArm.node.getWorldPosition(new THREE.Vector3())).normalize()
    const up = new THREE.Vector3(0, 1, 0)
    const forward = side.clone().cross(up).normalize()
    if (forward.lengthSq() < 0.5) return
    const flat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, forward))
    for (const [index, leg] of this.legs.entries()) {
      const lead = index === this.mantleLead
      const amount = THREE.MathUtils.smoothstep(progress, lead ? 0.40 : 0.60, lead ? 0.78 : 0.94) *
        (1 - THREE.MathUtils.smoothstep(progress, lead ? 0.88 : 0.96, 1))
      const thigh = leg.thigh.node, shin = leg.shin.node, foot = leg.foot.node
      const scale = Math.abs(foot.getWorldScale(new THREE.Vector3()).x)
      if (!(scale > 1e-5)) continue
      const toeOffset = new THREE.Vector3(0, -0.13, 0.042).multiplyScalar(scale)
      const currentToe = foot.localToWorld(toeOffset.clone())
      const currentRotation = foot.getWorldQuaternion(new THREE.Quaternion())
      const target = new THREE.Vector3(landing.x, landing.y + 0.005 * scale, landing.z)
        .addScaledVector(side, (index === 0 ? 0.13 : -0.13) * scale)
        .addScaledVector(forward, (lead ? 0.08 : -0.09) * scale)
      const toe = currentToe.clone().lerp(target, amount)
      toe.y = Math.max(toe.y, landing.y - height + 0.003 * scale)
      // The toe must pass above the front face before it crosses the lip.
      // The palm anchor sits 0.10 m beyond that face.
      const edge = new THREE.Vector3(hand.x, hand.y, hand.z).addScaledVector(forward, -0.10)
      const clear = THREE.MathUtils.smoothstep(toe.y - landing.y, -0.06 * scale, 0.07 * scale)
      const maxAhead = (-0.08 + 1.2 * clear) * scale
      const ahead = toe.clone().sub(edge).dot(forward)
      if (amount <= 0 && ahead <= maxAhead && currentToe.y >= landing.y - height) continue
      if (ahead > maxAhead) toe.addScaledVector(forward, maxAhead - ahead)
      const rotation = currentRotation.slerp(flat, amount)
      const ankle = toe.sub(toeOffset.applyQuaternion(rotation))
      const start = thigh.getWorldPosition(new THREE.Vector3())
      const joint = shin.getWorldPosition(new THREE.Vector3())
      const end = foot.getWorldPosition(new THREE.Vector3())
      const clearKnee = THREE.MathUtils.smoothstep((start.y + ankle.y) * 0.5 - landing.y, 0, 0.24 * scale)
      const pole = forward.clone().multiplyScalar(THREE.MathUtils.lerp(-0.25, 1, clearKnee))
        .addScaledVector(side, (index === 0 ? 1 : -1) * THREE.MathUtils.lerp(0.45, 0.08, clearKnee))
      const solution = solveTwoBoneContact(start, ankle, pole, start.distanceTo(joint), joint.distanceTo(end))
      if (!solution) continue
      const aimLink = (bone: THREE.Object3D, child: THREE.Object3D, destination: THREE.Vector3) => {
        const origin = bone.getWorldPosition(new THREE.Vector3())
        const current = child.getWorldPosition(new THREE.Vector3()).sub(origin).normalize()
        const desired = destination.clone().sub(origin).normalize()
        const rotation = new THREE.Quaternion().setFromUnitVectors(current, desired)
          .multiply(bone.getWorldQuaternion(new THREE.Quaternion()))
        if (bone.parent) rotation.premultiply(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
        bone.quaternion.copy(rotation)
        bone.updateWorldMatrix(true, true)
      }
      aimLink(thigh, shin, solution.joint)
      aimLink(shin, foot, solution.end)
      if (foot.parent) rotation.premultiply(foot.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
      foot.quaternion.copy(rotation)
    }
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
  private reachHand(arm: Arm, palm: THREE.Vector3, pole: THREE.Vector3, weight: number,
    forward: THREE.Vector3, sideSign: number, span: number): void {
    if (!arm.fore || !arm.hand) return
    const upper = arm.upper.node, fore = arm.fore.node, hand = arm.hand.node
    // The GLB glove is offset from the wrist joint. Place the recessed palm
    // surface on the ledge, with the back of the hand facing upward.
    const up = new THREE.Vector3(0, 1, 0)
    const side = up.clone().cross(forward).normalize()
    const flat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, forward.clone().negate(), up))
    const vertical = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up.clone().negate(), forward.clone().negate()))
    const padOffset = new THREE.Vector3(sideSign * 0.012, -0.035, -0.0136)
      .multiply(hand.getWorldScale(new THREE.Vector3()))
    const wrist = palm.clone().sub(padOffset.clone().applyQuaternion(flat))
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
    // When the target is unreachable, keep the fingers raised until the
    // wrist clears the edge. At contact use the flat orientation exactly.
    const wristY = hand.getWorldPosition(new THREE.Vector3()).y
    const layFlat = THREE.MathUtils.smoothstep(wristY - palm.y, -span * 0.18, 0)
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
