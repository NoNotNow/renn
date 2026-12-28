import * as THREE from 'three'
import { heelPivot, toePivot, sampleFootRoll } from './explorerFootRoll.mjs'
import { solveTwoBoneKnee, wrapGaitPhase } from './explorerGaitMath'

export type SupportPose = { position: THREE.Vector3; rotation: THREE.Quaternion }
export type FootGround = {
  point: THREE.Vector3
  normal: THREE.Vector3
  support?: () => SupportPose | null
}
export type FootGroundQuery = (sole: THREE.Vector3) => FootGround | null

type Leg = {
  thigh: THREE.Object3D
  shin: THREE.Object3D
  foot: THREE.Object3D
  toe?: THREE.Object3D
  neutral: THREE.Vector3
  anchor: FootTarget | null
  swing: { from: FootTarget; to: FootTarget; elapsed: number; duration: number } | null
}

type FootTarget = FootGround & {
  rotation: THREE.Quaternion
  local?: { point: THREE.Vector3; normal: THREE.Vector3; rotation: THREE.Quaternion }
}

const SOLE = new THREE.Vector3(0, -0.13, 0.042)
const FORWARD = new THREE.Vector3(0, 0, 1)

/** World-space sole constraints for the generated explorer rig. */
export class ExplorerFootPlant {
  private readonly base = new Map<THREE.Object3D, THREE.Quaternion>()
  private previous: { position: THREE.Vector3; heading: number } | null = null
  private stepping = false
  private straightTime = 0
  private crouching = false
  private stanceFraction = 0.6
  private rollStrength = 0

  static create(root: THREE.Object3D): ExplorerFootPlant | null {
    let enabled = false
    root.traverse(node => { if (node.userData.characterRig?.explorerGait === true) enabled = true })
    if (!enabled) return null
    const legs: Leg[] = []
    for (const side of ['L', 'R']) {
      const thigh = root.getObjectByName(`Explorer_${side}_Thigh`)
      const shin = root.getObjectByName(`Explorer_${side}_Shin`)
      const foot = root.getObjectByName(`Explorer_${side}_Foot`)
      if (!thigh || !shin || !foot || shin.parent !== thigh || foot.parent !== shin) return null
      foot.updateWorldMatrix(true, false)
      const neutral = root.worldToLocal(new THREE.Vector3(0, -0.13, 0.042).applyMatrix4(foot.matrixWorld))
      legs.push({ thigh, shin, foot, toe: root.getObjectByName(`Explorer_${side}_Toe`) ?? undefined, neutral, anchor: null, swing: null })
    }
    return new ExplorerFootPlant(root, legs)
  }

  private constructor(private readonly root: THREE.Object3D, private readonly legs: Leg[]) {}

  /** Restore additive rotations before evaluating the next animation frame. */
  reset(): void {
    for (const [bone, rotation] of this.base) bone.quaternion.copy(rotation)
    this.base.clear()
  }

  /** Drop contacts on teleports, animation overrides and discontinuities. */
  clear(): void {
    this.reset()
    for (const leg of this.legs) { leg.anchor = null; leg.swing = null }
    this.previous = null
    this.stepping = false
    this.straightTime = 0
    this.crouching = false
  }

  private target(point: THREE.Vector3, forward: THREE.Vector3, groundQuery: FootGroundQuery): FootTarget | null {
    const hit = groundQuery(point)
    if (!hit || !hit.normal.toArray().every(Number.isFinite) || hit.normal.lengthSq() < 1e-8 ||
      !hit.point.toArray().every(Number.isFinite)) return null
    const normal = hit.normal.clone().normalize()
    const tangent = forward.clone().addScaledVector(normal, -forward.dot(normal))
    if (tangent.lengthSq() < 1e-8) return null
    tangent.normalize()
    const right = new THREE.Vector3().crossVectors(normal, tangent).normalize()
    const rotation = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(right, normal, tangent))
    const target: FootTarget = { point: hit.point.clone(), normal, rotation }
    const support = hit.support?.()
    if (support && hit.support) {
      const inverse = support.rotation.clone().invert()
      target.support = hit.support
      target.local = {
        point: hit.point.clone().sub(support.position).applyQuaternion(inverse),
        normal: normal.clone().applyQuaternion(inverse),
        rotation: inverse.clone().multiply(rotation),
      }
    }
    return target
  }

  /** Reconstruct a planted sole in the support's current frame. */
  private resolve(target: FootTarget | null): FootTarget | null {
    if (!target?.support || !target.local) return target
    const support = target.support()
    if (!support) return null
    return {
      point: target.local.point.clone().applyQuaternion(support.rotation).add(support.position),
      normal: target.local.normal.clone().applyQuaternion(support.rotation),
      rotation: support.rotation.clone().multiply(target.local.rotation),
    }
  }

  /** Advance contact state once per physics step, before applying the pose. */
  advance(phase: number, weight: number, groundQuery: FootGroundQuery, dt: number,
    posture?: { crouch: number; airborne: boolean }, stanceFraction = 0.6, rollStrength = 0): void {
    if (!Number.isFinite(phase) || !(dt > 0) || !Number.isFinite(dt)) return
    if (posture?.airborne) { this.clear(); return }
    this.stanceFraction = stanceFraction
    this.rollStrength = THREE.MathUtils.clamp(rollStrength, 0, 1)
    this.crouching = (posture?.crouch ?? 0) > 0.01
    const rotation = this.root.getWorldQuaternion(new THREE.Quaternion())
    const forward = FORWARD.clone().applyQuaternion(rotation)
    forward.y = 0
    if (forward.lengthSq() < 1e-8) return
    forward.normalize()
    const heading = Math.atan2(forward.x, forward.z)
    const position = this.root.getWorldPosition(new THREE.Vector3())
    const previous = this.previous
    const delta = previous ? position.clone().sub(previous.position) : new THREE.Vector3()
    const yaw = previous ? Math.atan2(Math.sin(heading - previous.heading), Math.cos(heading - previous.heading)) : 0
    if (previous && (delta.length() > 2 || dt > 0.25)) {
      for (const leg of this.legs) { leg.anchor = null; leg.swing = null }
      this.stepping = false
    }
    this.previous = { position, heading }
    const right = new THREE.Vector3(forward.z, 0, -forward.x)
    const scale = this.root.getWorldScale(new THREE.Vector3()).x
    const unit = Math.max(1e-4, Math.abs(scale))
    // Measure travel in the middle of the turn. Using only the final heading
    // makes a curved forward path look like a small sideways step.
    const midpointForward = forward.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw * 0.5)
    const midpointRight = new THREE.Vector3(midpointForward.z, 0, -midpointForward.x)
    const forwardTravel = Math.abs(delta.dot(midpointForward))
    const lateralTravel = Math.abs(delta.dot(midpointRight))
    const walkingForward = weight >= 0.5 && forwardTravel > 0.05 * dt * unit && forwardTravel >= lateralTravel
    if (walkingForward && this.stepping) {
      // Hand contacts back to the distance-driven walk once. Its phase already
      // advances with travel, including through the turn.
      this.stepping = false
      for (const leg of this.legs) { leg.anchor = null; leg.swing = null }
    }
    const steering = Math.abs(delta.dot(right)) / (dt * unit) > 0.025 || Math.abs(yaw) / dt > 0.04
    this.straightTime = steering ? 0 : this.straightTime + dt
    if (!walkingForward && (steering || this.crouching)) this.stepping = true
    // Finish the current step before returning to the authored straight gait.
    if (this.stepping && !this.crouching && this.straightTime > 0.3 && !this.legs.some(leg => leg.swing)) {
      this.stepping = false
      for (const leg of this.legs) leg.anchor = null
    }
    if (this.stepping) {
      this.advanceSteps(forward, delta, yaw, dt, unit, groundQuery, !steering && !this.crouching && this.straightTime > 0.3)
      return
    }
    if (!(weight > 0)) {
      for (const leg of this.legs) leg.anchor = null
      return
    }
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i]
      if (leg.anchor && !this.resolve(leg.anchor)) leg.anchor = null
      const cycle = wrapGaitPhase(phase - i * 0.5)
      const offset = Math.min(cycle, 1 - cycle)
      if (offset >= THREE.MathUtils.clamp(stanceFraction, 0, 1) / 2) {
        leg.anchor = null
        continue
      }
      if (!leg.anchor) {
        leg.foot.updateWorldMatrix(true, false)
        const roll = sampleFootRoll(cycle, stanceFraction, this.rollStrength)
        const pivot = new THREE.Vector3().fromArray(roll.pitch >= 0 ? toePivot : heelPivot)
        const sole = (this.rollStrength > 0 && leg.toe ? pivot : SOLE).clone().applyMatrix4(leg.foot.matrixWorld)
        leg.anchor = this.target(sole, forward, groundQuery)
        if (leg.anchor && this.rollStrength > 0 && leg.toe) {
          const offset = pivot.sub(SOLE).multiply(leg.foot.getWorldScale(new THREE.Vector3())).applyQuaternion(leg.anchor.rotation)
          leg.anchor.point.sub(offset)
          if (leg.anchor.local && leg.anchor.support) {
            const support = leg.anchor.support()
            if (support) leg.anchor.local.point.copy(leg.anchor.point).sub(support.position).applyQuaternion(support.rotation.clone().invert())
          }
        }
      }
    }
  }

  /** Reposition one foot at a time when the resolved root turns or travels sideways. */
  private advanceSteps(forward: THREE.Vector3, delta: THREE.Vector3, yaw: number, dt: number,
    unit: number, groundQuery: FootGroundQuery, finishOnly: boolean): void {
    let swinging = false
    for (const leg of this.legs) {
      if (leg.anchor && !this.resolve(leg.anchor)) leg.anchor = null
      if (leg.swing && (!this.resolve(leg.swing.from) || !this.resolve(leg.swing.to))) leg.swing = null
      if (!leg.anchor && !leg.swing) {
        leg.foot.updateWorldMatrix(true, false)
        const sole = SOLE.clone().applyMatrix4(leg.foot.matrixWorld)
        leg.anchor = this.target(sole, forward, groundQuery)
      }
      if (leg.swing) {
        leg.swing.elapsed = Math.min(leg.swing.duration, leg.swing.elapsed + dt)
        if (leg.swing.elapsed >= leg.swing.duration) {
          leg.anchor = leg.swing.to
          leg.swing = null
        } else swinging = true
      }
    }
    // Allow an in-flight pivot step to finish without scheduling another one.
    // The following tick can then return to the authored gait or idle.
    if (swinging || finishOnly) return
    const speed = Math.hypot(delta.x, delta.z) / (dt * unit)
    const angularSpeed = Math.abs(yaw) / dt
    if (speed < 0.01 && angularSpeed < 0.01) return
    // At higher speeds, shorten steps before the planted leg runs out of reach.
    const duration = THREE.MathUtils.clamp(Math.min(0.21, 0.24 / Math.max(speed, 0.01),
      0.65 / Math.max(angularSpeed, 0.01)), 0.035, 0.21)
    const lead = duration * 1.35
    const projectedDelta = delta.clone().multiplyScalar(lead / dt)
    const predictedTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw * lead / dt)
    const futureForward = forward.clone().applyQuaternion(predictedTurn)
    const origin = this.root.getWorldPosition(new THREE.Vector3())
    let best: { leg: Leg; score: number; point: THREE.Vector3 } | null = null
    for (const leg of this.legs) {
      const anchor = this.resolve(leg.anchor)
      if (!anchor) continue
      const neutral = this.root.localToWorld(leg.neutral.clone())
      const offset = neutral.clone().sub(anchor.point)
      offset.y = 0
      const plantedForward = FORWARD.clone().applyQuaternion(anchor.rotation)
      plantedForward.y = 0
      plantedForward.normalize()
      const angle = Math.acos(THREE.MathUtils.clamp(plantedForward.dot(forward), -1, 1))
      const score = Math.max(offset.length() / (Math.min(0.085, Math.max(0.035, speed * duration * 0.38)) * unit), angle / 0.25)
      if (score <= 1 || (best && score <= best.score)) continue
      const point = neutral.sub(origin).applyQuaternion(predictedTurn).add(origin).add(projectedDelta)
      best = { leg, score, point }
    }
    if (!best || !best.leg.anchor) return
    const target = this.target(best.point, futureForward, groundQuery)
    if (!target) return
    best.leg.swing = { from: best.leg.anchor, to: target, elapsed: 0, duration }
    best.leg.anchor = null
  }

  /** Reproject stored contacts onto the sampled pose. Safe to repeat during rendering. */
  apply(phase: number, weight: number, _groundQuery: FootGroundQuery): void {
    if (!Number.isFinite(phase)) return
    const pole = FORWARD.clone().applyQuaternion(this.root.getWorldQuaternion(new THREE.Quaternion()))
    for (const [i, leg] of this.legs.entries()) {
      let target = this.resolve(leg.anchor)
      if (leg.swing) {
        const from = this.resolve(leg.swing.from), to = this.resolve(leg.swing.to)
        if (!from || !to) continue
        const t = THREE.MathUtils.clamp(leg.swing.elapsed / leg.swing.duration, 0, 1)
        const blend = t * t * t * (10 + t * (-15 + t * 6))
        const normal = from.normal.clone().lerp(to.normal, blend).normalize()
        const point = from.point.clone().lerp(to.point, blend)
        const scale = Math.abs(this.root.getWorldScale(new THREE.Vector3()).x)
        point.addScaledVector(normal, 0.105 * scale * Math.sin(Math.PI * t) ** 2)
        target = { point, normal, rotation: from.rotation.clone().slerp(to.rotation, blend) }
      }
      if (!target) continue
      // Roll around the active ground point while retaining its support-space anchor.
      const roll = sampleFootRoll(wrapGaitPhase(phase - i * 0.5), this.stanceFraction,
        !this.stepping && leg.anchor && leg.toe ? this.rollStrength : 0)
      const footRotation = target.rotation.clone().multiply(new THREE.Quaternion()
        .setFromAxisAngle(new THREE.Vector3(1, 0, 0), roll.pitch))
      const scale = leg.foot.getWorldScale(new THREE.Vector3())
      const pivot = new THREE.Vector3().fromArray(roll.pitch >= 0 ? toePivot : heelPivot)
      const contact = target.point.clone().add(pivot.clone().sub(SOLE).multiply(scale).applyQuaternion(target.rotation))
      const ankle = contact.sub(pivot.multiply(scale).applyQuaternion(footRotation))
      const hip = leg.thigh.getWorldPosition(new THREE.Vector3())
      const knee = leg.shin.getWorldPosition(new THREE.Vector3())
      const oldAnkle = leg.foot.getWorldPosition(new THREE.Vector3())
      const a = hip.distanceTo(knee)
      const b = knee.distanceTo(oldAnkle)
      const solution = solveTwoBoneKnee(hip, ankle, pole, a, b)
      if (!solution) continue
      // A planted sole stays fixed throughout stance. Fade only for unreachable targets.
      const reachError = solution.ankle.distanceTo(ankle)
      const strength = (this.stepping || weight > 0.999 ? 1 : THREE.MathUtils.clamp(weight, 0, 1)) *
        (1 - THREE.MathUtils.smoothstep(reachError, 0.005, 0.08))
      if (strength <= 0) continue
      const aim = (bone: THREE.Object3D, child: THREE.Object3D, target: THREE.Vector3) => {
        const origin = bone.getWorldPosition(new THREE.Vector3())
        const current = child.getWorldPosition(new THREE.Vector3()).sub(origin).normalize()
        const desired = target.clone().sub(origin).normalize()
        const rotation = new THREE.Quaternion().setFromUnitVectors(current, desired)
          .multiply(bone.getWorldQuaternion(new THREE.Quaternion()))
        if (bone.parent) rotation.premultiply(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
        const original = bone.quaternion.clone()
        this.base.set(bone, original)
        bone.quaternion.slerp(rotation, strength)
        bone.updateWorldMatrix(false, true)
      }
      aim(leg.thigh, leg.shin, solution.knee)
      aim(leg.shin, leg.foot, solution.ankle)
      const localFoot = footRotation.clone()
      if (leg.foot.parent) localFoot.premultiply(leg.foot.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
      this.base.set(leg.foot, leg.foot.quaternion.clone())
      leg.foot.quaternion.slerp(localFoot, strength)
      leg.foot.updateWorldMatrix(false, true)
      if (leg.toe && !this.stepping && leg.anchor && this.rollStrength > 0) {
        this.base.set(leg.toe, leg.toe.quaternion.clone())
        const toeRotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), roll.toe)
        leg.toe.quaternion.slerp(toeRotation, strength)
        leg.toe.updateWorldMatrix(false, true)
      }
    }
  }
}
