import * as THREE from 'three'
import { heelPivot, toePivot, sampleFootRoll } from './explorerFootRoll.mjs'
import { wrapGaitPhase } from './explorerGaitMath'
import { solveTwoBoneContact } from './twoBoneContact'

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
  swing: { from: FootTarget; to: FootTarget; elapsed: number; duration: number; lift?: number } | null
  lastPose?: FootTarget
  previousPose?: FootTarget
  velocity?: THREE.Vector3
  pivotPitch?: number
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
  private pelvisBase: { node: THREE.Object3D; position: THREE.Vector3 } | null = null
  private previous: { position: THREE.Vector3; heading: number } | null = null
  private stepping = false
  private straightTime = 0
  private crouching = false
  private stanceFraction = 0.6
  private rollStrength = 0
  private traversal = false
  private lateral: { direction: number; phase: number; nextStep: number; lead: number } | null = null
  private settlingLateral = false
  private settlingForward = false
  private microStepping = false
  private microNeutral: THREE.Vector3[] | null = null
  private previousForwardSpeed = 0
  private traversalStrideTime = 0
  private frameTime = 1 / 60
  private supportFrame: SupportPose | null = null
  private handoff: { from: (FootTarget | null)[]; velocity: THREE.Vector3[]; elapsed: number } | null = null
  private pivot: { foot: number; angle: number; pitch: number; toe: FootTarget } | null = null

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
    if (this.pelvisBase) {
      this.pelvisBase.node.position.copy(this.pelvisBase.position)
      this.pelvisBase = null
    }
    for (const [bone, rotation] of this.base) bone.quaternion.copy(rotation)
    this.base.clear()
  }

  /** Drop contacts on teleports, animation overrides and discontinuities. */
  clear(): void {
    this.reset()
    for (const leg of this.legs) {
      leg.anchor = null; leg.swing = null
      leg.lastPose = leg.previousPose = undefined
      leg.velocity = undefined
      leg.pivotPitch = 0
    }
    this.previous = null
    this.stepping = false
    this.traversal = false
    this.straightTime = 0
    this.crouching = false
    this.lateral = null
    this.settlingLateral = false
    this.settlingForward = false
    this.microStepping = false
    this.microNeutral = null
    this.previousForwardSpeed = 0
    this.traversalStrideTime = 0
    this.supportFrame = null
    this.handoff = null
    this.pivot = null
  }

  /** Translate a contact in its own frame, including on moving supports. */
  private shiftContact(target: FootTarget, offset: THREE.Vector3): FootTarget {
    const shifted = { ...target, point: target.point.clone().add(offset) }
    if (target.local) {
      const support = target.support?.()
      if (support) shifted.local = { ...target.local,
        point: shifted.point.clone().sub(support.position).applyQuaternion(support.rotation.clone().invert()) }
    }
    return shifted
  }

  private target(point: THREE.Vector3, forward: THREE.Vector3, groundQuery: FootGroundQuery): FootTarget | null {
    const valid = (hit: FootGround | null): hit is FootGround => !!hit &&
      hit.normal.toArray().every(Number.isFinite) && hit.normal.lengthSq() > 1e-8 &&
      hit.point.toArray().every(Number.isFinite)
    let hit = groundQuery(point)
    if (!valid(hit)) return null
    // Keep the sole on its center tread. If its edge would enter a higher
    // riser, move the contact back onto the tread just far enough to clear it.
    const direction = forward.clone()
    direction.y = 0
    if (this.traversal && direction.lengthSq() > 1e-8) {
      direction.normalize()
      const unit = Math.max(1e-4, Math.abs(this.legs[0]!.foot.getWorldScale(new THREE.Vector3()).x))
      let center = hit.point.clone()
      for (const edge of [-0.12, 0.046]) {
        const sample = groundQuery(center.clone().addScaledVector(direction, edge * unit))
        if (!valid(sample) || sample.normal.y < 0.3) continue
        const heightAtCenter = sample.point.y - (sample.normal.x * (center.x - sample.point.x) +
          sample.normal.z * (center.z - sample.point.z)) / sample.normal.y
        if (heightAtCenter <= center.y + 0.025 * unit) continue
        let low = 0, high = 1
        for (let i = 0; i < 10; i++) {
          const t = (low + high) / 2
          const probe = groundQuery(center.clone().addScaledVector(direction, edge * unit * t))
          if (!valid(probe) || probe.point.y > center.y + 0.025 * unit) high = t
          else low = t
        }
        const shifted = center.clone().addScaledVector(direction, -edge * unit * (1 - low) -
          Math.sign(edge) * 0.004 * unit)
        const replacement = groundQuery(shifted)
        if (valid(replacement) && Math.abs(replacement.point.y - center.y) < 0.025 * unit) {
          hit = replacement
          center = replacement.point.clone()
        }
      }
    }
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
      if (!this.supportFrame) this.supportFrame = {
        position: support.position.clone(), rotation: support.rotation.clone(),
      }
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

  /** Advance contacts and record the applied pose once per authoritative physics step. */
  advanceAndApply(phase: number, weight: number, groundQuery: FootGroundQuery, dt: number,
    posture?: { crouch: number; airborne: boolean; traversal?: boolean }, stanceFraction = 0.6, rollStrength = 0): void {
    this.advance(phase, weight, groundQuery, dt, posture, stanceFraction, rollStrength)
    this.apply(phase, weight, true)
  }

  /** Advance contact state once per physics step, before applying the pose. */
  private advance(phase: number, weight: number, groundQuery: FootGroundQuery, dt: number,
    posture?: { crouch: number; airborne: boolean; traversal?: boolean }, stanceFraction = 0.6, rollStrength = 0): void {
    if (!Number.isFinite(phase) || !(dt > 0) || !Number.isFinite(dt)) return
    this.frameTime = Math.min(dt, 0.03)
    for (const leg of this.legs) {
      leg.pivotPitch = (leg.pivotPitch ?? 0) * Math.exp(-18 * dt)
      if (leg.lastPose && leg.previousPose) {
        leg.velocity = leg.lastPose.point.clone().sub(leg.previousPose.point).divideScalar(dt).clampLength(0, 6)
      }
      leg.previousPose = leg.lastPose
    }
    if (this.handoff) {
      this.handoff.elapsed += dt
      if (this.handoff.elapsed >= 0.18) this.handoff = null
    }
    if (posture?.airborne) { this.clear(); return }
    this.traversal = posture?.traversal === true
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
    let delta = previous ? position.clone().sub(previous.position) : new THREE.Vector3()
    let yaw = previous ? Math.atan2(Math.sin(heading - previous.heading), Math.cos(heading - previous.heading)) : 0
    const supportQuery = this.legs.map(leg => leg.anchor?.support ?? leg.swing?.to.support).find(Boolean)
    const support = supportQuery?.()
    if (previous && support && this.supportFrame) {
      const change = support.rotation.clone().multiply(this.supportFrame.rotation.clone().invert())
      const carried = previous.position.clone().sub(this.supportFrame.position).applyQuaternion(change).add(support.position)
      delta = position.clone().sub(carried)
      const carriedForward = FORWARD.clone().applyQuaternion(
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), previous.heading)
      ).applyQuaternion(change)
      yaw = Math.atan2(Math.sin(heading - Math.atan2(carriedForward.x, carriedForward.z)),
        Math.cos(heading - Math.atan2(carriedForward.x, carriedForward.z)))
    }
    this.supportFrame = support ? { position: support.position.clone(), rotation: support.rotation.clone() } : null
    if (previous && (delta.length() > 2 || dt > 0.25)) {
      for (const leg of this.legs) { leg.anchor = null; leg.swing = null; leg.pivotPitch = 0 }
      this.stepping = false
      this.pivot = null
      this.handoff = null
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
    const forwardSpeed = forwardTravel / (dt * unit)
    const wasForwardSpeed = this.previousForwardSpeed
    this.previousForwardSpeed = forwardSpeed
    const walkingForward = weight >= 0.5 && forwardTravel > 0.05 * dt * unit && forwardTravel >= lateralTravel
    const signedLateral = delta.dot(midpointRight)
    const planarSpeed = Math.hypot(forwardTravel, lateralTravel) / (dt * unit)
    this.traversalStrideTime = this.traversal && walkingForward && forwardSpeed > 0.65
      ? 0.3 : Math.max(0, this.traversalStrideTime - dt)
    const traversalWalk = this.traversal && walkingForward && this.traversalStrideTime > 0
    // A capsule briefly slows at every riser. Keep the distance-driven
    // stance through those interruptions instead of restarting a stop/step
    // handoff on each tread.
    if (traversalWalk && !this.lateral && !this.settlingLateral && !this.pivot) {
      this.handoff = null
      if (this.microStepping || this.settlingForward) {
        this.microStepping = this.settlingForward = this.stepping = false
        this.microNeutral = null
        for (const leg of this.legs) { leg.anchor = null; leg.swing = null }
      }
    }
    const yawRate = yaw / dt
    // A turn in place uses the ball of one foot as its centre of rotation.
    // Larger turns reposition the free foot and transfer support to it.
    if (planarSpeed < 0.12 && weight < 0.5 && !this.crouching && Math.abs(yawRate) > 0.04 && !this.pivot) {
      const index = yawRate > 0 ? 0 : 1
      for (const leg of this.legs) {
        const pose = leg.lastPose
        const direction = pose ? FORWARD.clone().applyQuaternion(pose.rotation) : forward
        leg.anchor = pose ? this.target(pose.point, direction, groundQuery) : null
        leg.swing = null
      }
      const anchor = this.legs[index]!.anchor
      if (anchor) {
        const offset = new THREE.Vector3().fromArray(toePivot).sub(SOLE).multiplyScalar(unit)
          .applyQuaternion(anchor.rotation)
        this.pivot = { foot: index, angle: 0, pitch: 0,
          toe: this.shiftContact(anchor, offset) }
        this.handoff = null
        this.stepping = true
      }
    }
    if (this.pivot && (planarSpeed >= 0.12 || this.crouching)) {
      this.beginHandoff()
      this.pivot = null
      this.stepping = false
      for (const leg of this.legs) { leg.anchor = null; leg.swing = null }
    }
    if (this.pivot) {
      const pivot = this.pivot
      const toe = this.resolve(pivot.toe)
      if (!toe) { this.pivot = null; this.stepping = false }
      else {
        const turn = Math.abs(yawRate) > 0.04
        pivot.pitch = THREE.MathUtils.lerp(pivot.pitch, turn ? 0.42 : 0, 1 - Math.exp(-18 * dt))
        pivot.angle += yaw
        // Once the free foot has landed, it can become the next support.
        const other = 1 - pivot.foot
        const next = this.legs[other]!.anchor
        if (Math.abs(pivot.angle) > 0.8 && next && !this.legs[other]!.swing) {
          this.legs[pivot.foot]!.pivotPitch = pivot.pitch
          pivot.pitch = this.legs[other]!.pivotPitch ?? 0
          const offset = new THREE.Vector3().fromArray(toePivot).sub(SOLE).multiplyScalar(unit)
            .applyQuaternion(next.rotation)
          pivot.foot = other
          pivot.toe = this.shiftContact(next, offset)
          pivot.angle = 0
        }
        const activeToe = this.resolve(pivot.toe)
        if (activeToe) {
          const facing = turn ? forward : FORWARD.clone().applyQuaternion(activeToe.rotation)
          const oriented = this.target(activeToe.point, facing, groundQuery)
          if (oriented) {
            pivot.toe = oriented
            const offset = new THREE.Vector3().fromArray(toePivot).sub(SOLE).multiplyScalar(unit)
              .applyQuaternion(oriented.rotation).negate()
            this.legs[pivot.foot]!.anchor = this.shiftContact(oriented, offset)
          }
        }
        this.advanceSteps(forward, delta, yaw, dt, unit, groundQuery, !turn, false, pivot.foot)
        if (!turn && pivot.pitch < 0.01 && !this.legs.some(leg => leg.swing)) {
          this.pivot = null
          this.straightTime = 0
          this.settlingLateral = true
        }
        return
      }
    }
    // At a nudge, use short adjustments around the current support rather than
    // starting a full stride. The resolved displacement determines the target.
    if (!traversalWalk && !this.crouching && (!this.stepping || this.lateral) && planarSpeed > 0.005 && planarSpeed < 0.55) {
      this.beginHandoff()
      // Preserve the actual standing footprint for very small moves.
      this.microNeutral = this.lateral ? null : this.legs.map(leg => {
        const point = leg.lastPose?.point.clone().sub(delta) ??
          this.root.localToWorld(leg.neutral.clone()).sub(delta)
        return this.root.worldToLocal(point)
      })
      this.lateral = null
      this.settlingLateral = false
      this.microStepping = this.stepping = true
      for (const leg of this.legs) {
        const from = leg.lastPose
        leg.anchor = from ? this.target(from.point, forward, groundQuery) : null
        leg.swing = null
      }
    }
    if (this.microStepping) {
      if (planarSpeed > 0.75 || this.crouching || Math.abs(yaw) / dt > 0.15) {
        this.beginHandoff()
        this.microStepping = this.stepping = false
        this.microNeutral = null
        for (const leg of this.legs) { leg.anchor = null; leg.swing = null }
      } else {
        if (planarSpeed > 0.005) this.advanceSteps(forward, delta, yaw, dt, unit, groundQuery, false, true)
        else this.advanceLateralSettle(forward, dt, groundQuery)
        return
      }
    }
    const lateralGait = lateralTravel > 0.05 * dt * unit &&
      lateralTravel > forwardTravel * (this.lateral ? 0.85 : 1.15)
    if (lateralGait && !this.crouching) {
      this.settlingForward = false
      this.stepping = true
      this.advanceLateral(forward, right, signedLateral, lateralTravel / (dt * unit), unit, groundQuery)
      return
    }
    if (!traversalWalk && !this.stepping && !this.crouching && forwardSpeed < 0.85 && forwardSpeed < wasForwardSpeed &&
      wasForwardSpeed > 0.05 && forwardTravel >= lateralTravel) {
      this.beginHandoff()
      this.settlingForward = this.stepping = true
      for (const leg of this.legs) {
        const from = leg.lastPose
        if (!from) continue
        const target = this.target(this.root.localToWorld(leg.neutral.clone()), forward, groundQuery)
        if (!target) continue
        if (from.point.y - target.point.y > 0.025) {
          leg.anchor = null
          leg.swing = { from, to: target, elapsed: 0, duration: 0.20 }
        } else {
          leg.anchor = this.target(from.point, forward, groundQuery)
          leg.swing = null
        }
      }
    }
    if (this.settlingForward) {
      if (forwardSpeed > 1.05 || (forwardSpeed > 0.12 && forwardSpeed > wasForwardSpeed + 0.002) ||
        this.crouching || Math.abs(yaw) / dt > 0.04) {
        this.beginHandoff()
        this.settlingForward = this.stepping = false
        for (const leg of this.legs) { leg.anchor = null; leg.swing = null }
      } else {
        this.advanceLateralSettle(forward, dt, groundQuery)
        return
      }
    }
    if (walkingForward && (this.lateral || this.settlingLateral)) {
      this.beginHandoff()
    }
    if (this.lateral) {
      if (!walkingForward) this.beginHandoff()
      this.lateral = null
      this.settlingLateral = true
      for (const leg of this.legs) {
        if (!leg.swing) continue
        const progress = leg.swing.elapsed / leg.swing.duration
        leg.swing.duration = 0.22
        leg.swing.elapsed = progress * 0.22
      }
    }
    if (this.settlingLateral && !walkingForward && Math.abs(yaw) / dt < 0.04 && !this.crouching) {
      this.advanceLateralSettle(forward, dt, groundQuery)
      return
    }
    if (this.settlingLateral) {
      this.settlingLateral = false
    }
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

  /** Alternate the leading and following foot by distance traveled across the body. */
  private advanceLateral(forward: THREE.Vector3, right: THREE.Vector3, travel: number,
    speed: number, unit: number, groundQuery: FootGroundQuery): void {
    const direction = Math.sign(travel)
    const stride = THREE.MathUtils.lerp(0.55, 0.82, THREE.MathUtils.smoothstep(speed, 0.9, 2.52))
    const across = right.clone().multiplyScalar(direction)
    if (!this.lateral || this.lateral.direction !== direction) {
      this.beginHandoff()
      // Start from the current soles, including when reversing mid-step.
      for (const leg of this.legs) {
        const current = this.currentTarget(leg)
        if (current) leg.anchor = current
        else {
          leg.foot.updateWorldMatrix(true, false)
          leg.anchor = this.target(SOLE.clone().applyMatrix4(leg.foot.matrixWorld), forward, groundQuery)
        }
        leg.swing = null
      }
      this.settlingLateral = false
      const lead = this.legs[0]!.neutral.clone().sub(this.legs[1]!.neutral)
      const worldLead = this.root.localToWorld(lead).sub(this.root.getWorldPosition(new THREE.Vector3()))
      this.lateral = { direction, phase: 0, nextStep: 0, lead: worldLead.dot(across) > 0 ? 0 : 1 }
    }
    const state = this.lateral
    const end = state.phase + Math.abs(travel) / (stride * unit)
    const swingFraction = 0.48
    const advanceSwings = (amount: number) => {
      for (const leg of this.legs) {
        if (!leg.swing) continue
        leg.swing.elapsed = Math.min(leg.swing.duration, leg.swing.elapsed + amount)
        if (leg.swing.elapsed >= leg.swing.duration) {
          leg.anchor = leg.swing.to
          leg.swing = null
        }
      }
    }
    while (state.nextStep <= end) {
      const boundary = Math.max(state.phase, state.nextStep)
      advanceSwings(boundary - state.phase)
      state.phase = boundary
      const index = Math.round(state.nextStep * 2) % 2 === 0 ? state.lead : 1 - state.lead
      const leg = this.legs[index]!
      if (leg.anchor && !leg.swing) {
        // Land ahead of the moving pelvis, with room between the feet at double support.
        const spread = THREE.MathUtils.lerp(0.065, 0.14, THREE.MathUtils.smoothstep(speed, 0.9, 2.52))
        const side = index === state.lead ? 1 : -1
        // The target is centered over the following stance interval.
        const landingLead = swingFraction + (1 - swingFraction) * 0.5
        const point = this.root.localToWorld(leg.neutral.clone())
          .addScaledVector(across, (stride * landingLead + side * spread) * unit)
        const target = this.target(point, forward, groundQuery)
        if (target) {
          leg.swing = { from: leg.anchor, to: target, elapsed: 0, duration: swingFraction }
          leg.anchor = null
        }
      }
      state.nextStep += 0.5
    }
    advanceSwings(end - state.phase)
    state.phase = end
    // Reforecast early in the swing as speed changes. Freeze the landing
    // target near the ground so the sole can come to rest before contact.
    for (const [index, leg] of this.legs.entries()) {
      if (!leg.swing) continue
      const progress = leg.swing.elapsed / leg.swing.duration
      if (progress >= 0.65) continue
      const spread = THREE.MathUtils.lerp(0.065, 0.14, THREE.MathUtils.smoothstep(speed, 0.9, 2.52))
      const side = index === state.lead ? 1 : -1
      const lead = (swingFraction - leg.swing.elapsed + (1 - swingFraction) * 0.5) * stride
      const point = this.root.localToWorld(leg.neutral.clone()).addScaledVector(across, (lead + side * spread) * unit)
      const difference = point.clone().sub(leg.swing.to.point)
      difference.y = 0
      if (difference.length() < 0.02 * unit) continue
      const target = this.target(point, forward, groundQuery)
      if (target) {
        const blend = 1 - THREE.MathUtils.smoothstep(progress, 0.35, 0.65)
        leg.swing.to.point.lerp(target.point, blend * 0.35)
        leg.swing.to.normal.lerp(target.normal, blend * 0.35).normalize()
        leg.swing.to.rotation.slerp(target.rotation, blend * 0.35)
        const support = leg.swing.to.support?.()
        if (support && leg.swing.to.local) {
          const inverse = support.rotation.clone().invert()
          leg.swing.to.local.point.copy(leg.swing.to.point).sub(support.position).applyQuaternion(inverse)
          leg.swing.to.local.normal.copy(leg.swing.to.normal).applyQuaternion(inverse)
          leg.swing.to.local.rotation.copy(inverse).multiply(leg.swing.to.rotation)
        }
      }
    }
  }

  /** Carry the current foot motion into a newly requested direction. */
  private beginHandoff(): void {
    this.handoff = {
      from: this.legs.map(leg => leg.lastPose ?? this.currentTarget(leg)),
      velocity: this.legs.map(leg => leg.velocity?.clone() ?? new THREE.Vector3()),
      elapsed: this.frameTime,
    }
  }

  private currentTarget(leg: Leg): FootTarget | null {
    if (!leg.swing) return this.resolve(leg.anchor)
    const from = this.resolve(leg.swing.from), to = this.resolve(leg.swing.to)
    if (!from || !to) return null
    const t = THREE.MathUtils.clamp(leg.swing.elapsed / leg.swing.duration, 0, 1)
    const blend = t * t * t * (10 + t * (-15 + t * 6))
    const normal = from.normal.clone().lerp(to.normal, blend).normalize()
    const point = from.point.clone().lerp(to.point, blend)
    const scale = Math.abs(this.root.getWorldScale(new THREE.Vector3()).x)
    const lift = Math.sin(Math.PI * t)
    const liftHeight = leg.swing.lift ?? 0.075
    point.addScaledVector(normal, liftHeight * scale * lift ** 3)
    const rotation = from.rotation.clone().slerp(to.rotation, blend)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0),
        0.12 * Math.min(1, liftHeight / 0.075) * Math.sin(2 * Math.PI * t) * lift ** 2))
    return { point, normal, rotation }
  }

  private advanceLateralSettle(forward: THREE.Vector3, dt: number, groundQuery: FootGroundQuery): void {
    for (const leg of this.legs) {
      if (!leg.swing) continue
      leg.swing.elapsed = Math.min(leg.swing.duration, leg.swing.elapsed + dt)
      if (leg.swing.elapsed >= leg.swing.duration) {
        leg.anchor = leg.swing.to
        leg.swing = null
      }
    }
    if (this.legs.some(leg => leg.swing)) return
    let best: { leg: Leg; target: FootTarget; distance: number } | null = null
    for (const [index, leg] of this.legs.entries()) {
      const anchor = this.resolve(leg.anchor)
      const neutral = this.microStepping ? this.microNeutral?.[index] ?? leg.neutral : leg.neutral
      const target = this.target(this.root.localToWorld(neutral.clone()), forward, groundQuery)
      if (!anchor || !target) continue
      const distance = anchor.point.distanceTo(target.point)
      if (distance > 0.035 && (!best || distance > best.distance)) best = { leg, target, distance }
    }
    if (best?.leg.anchor) {
      const scale = Math.max(1e-4, Math.abs(this.root.getWorldScale(new THREE.Vector3()).x))
      best.leg.swing = { from: best.leg.anchor, to: best.target, elapsed: 0, duration: 0.22,
        lift: Math.min(0.075, best.distance / scale * 0.22) }
      best.leg.anchor = null
    }
  }

  /** Reposition one foot at a time when the resolved root turns or travels sideways. */
  private advanceSteps(forward: THREE.Vector3, delta: THREE.Vector3, yaw: number, dt: number,
    unit: number, groundQuery: FootGroundQuery, finishOnly: boolean, small = false, pivotFoot = -1): void {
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
    const lead = small ? duration * 0.5 : duration * 1.35
    const projectedDelta = delta.clone().multiplyScalar(lead / dt)
    const predictedTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw * lead / dt)
    const futureForward = forward.clone().applyQuaternion(predictedTurn)
    const origin = this.root.getWorldPosition(new THREE.Vector3())
    let best: { leg: Leg; score: number; point: THREE.Vector3 } | null = null
    for (const [index, leg] of this.legs.entries()) {
      if (index === pivotFoot) continue
      const anchor = this.resolve(leg.anchor)
      if (!anchor) continue
      const reference = small ? this.microNeutral?.[index] ?? leg.neutral : leg.neutral
      const neutral = this.root.localToWorld(reference.clone())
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
    const lift = small ? Math.min(0.075, best.leg.anchor.point.distanceTo(target.point) / unit * 0.22) : undefined
    best.leg.swing = { from: best.leg.anchor, to: target, elapsed: 0, duration, lift }
    best.leg.anchor = null
  }

  /** Reproject stored contacts onto the display pose without recording physics history. */
  reproject(phase: number, weight: number): void {
    this.reset()
    this.apply(phase, weight, false)
  }

  private apply(phase: number, weight: number, recordPose: boolean): void {
    if (!Number.isFinite(phase)) return
    // On a stair the controller's capsule can sit a little above a reachable
    // stance. Lower the visual pelvis only as much as the planted leg needs.
    if (this.traversal && weight > 0.5 && !this.handoff) {
      const pelvis = this.root.getObjectByName('Explorer_Hips')
      if (pelvis?.parent) {
        let drop = 0
        for (const leg of this.legs) {
          const anchor = this.resolve(leg.anchor)
          if (!anchor || leg.swing) continue
          const scale = leg.foot.getWorldScale(new THREE.Vector3())
          const ankle = anchor.point.clone().sub(SOLE.clone().multiply(scale).applyQuaternion(anchor.rotation))
          const hip = leg.thigh.getWorldPosition(new THREE.Vector3())
          const knee = leg.shin.getWorldPosition(new THREE.Vector3())
          const foot = leg.foot.getWorldPosition(new THREE.Vector3())
          const reach = hip.distanceTo(knee) + knee.distanceTo(foot) - 0.001
          const horizontalSq = (hip.x - ankle.x) ** 2 + (hip.z - ankle.z) ** 2
          if (reach <= 0 || horizontalSq >= reach * reach) continue
          drop = Math.max(drop, hip.y - ankle.y - Math.sqrt(reach * reach - horizontalSq))
        }
        const unit = Math.abs(this.legs[0]!.foot.getWorldScale(new THREE.Vector3()).x)
        // A running stance releases the trailing foot. Pulling the pelvis
        // down to its old tread until toe-off causes a full-riser snap.
        drop = Math.min(drop, 0.35 * unit) * (1 - this.rollStrength)
        if (drop > 1e-5) {
          this.pelvisBase = { node: pelvis, position: pelvis.position.clone() }
          const position = pelvis.getWorldPosition(new THREE.Vector3())
          position.y -= drop
          pelvis.position.copy(pelvis.parent.worldToLocal(position))
          pelvis.updateWorldMatrix(false, true)
        }
      }
    }
    const pole = FORWARD.clone().applyQuaternion(this.root.getWorldQuaternion(new THREE.Quaternion()))
    for (const [i, leg] of this.legs.entries()) {
      let target = this.resolve(leg.anchor)
      if (leg.swing) {
        target = this.currentTarget(leg)
      }
      if (this.handoff?.from[i]) {
        const from = this.resolve(this.handoff.from[i]!)
        if (from) {
          if (!target) {
            leg.foot.updateWorldMatrix(true, false)
            target = { point: SOLE.clone().applyMatrix4(leg.foot.matrixWorld),
              normal: new THREE.Vector3(0, 1, 0), rotation: leg.foot.getWorldQuaternion(new THREE.Quaternion()) }
          }
          const elapsed = this.handoff.elapsed
          const t = THREE.MathUtils.smoothstep(elapsed, 0, 0.18)
          const carried = from.point.clone().addScaledVector(this.handoff.velocity[i]!,
            elapsed * Math.exp(-elapsed / 0.075))
          target = { point: carried.lerp(target.point, t),
            normal: from.normal.clone().lerp(target.normal, t).normalize(),
            rotation: from.rotation.clone().slerp(target.rotation, t) }
        }
      }
      const remember = () => {
        if (!recordPose) return
        leg.foot.updateWorldMatrix(true, false)
        leg.lastPose = { point: SOLE.clone().applyMatrix4(leg.foot.matrixWorld),
          normal: new THREE.Vector3(0, 1, 0), rotation: leg.foot.getWorldQuaternion(new THREE.Quaternion()) }
      }
      if (!target) { remember(); continue }
      // Roll around the active ground point while retaining its support-space anchor.
      const roll = sampleFootRoll(wrapGaitPhase(phase - i * 0.5), this.stanceFraction,
        !this.stepping && leg.anchor && leg.toe ? this.rollStrength : 0)
      if (this.pivot?.foot === i) {
        roll.pitch = this.pivot.pitch
        roll.toe = -roll.pitch
      } else if ((leg.pivotPitch ?? 0) > 0.001) {
        roll.pitch = leg.pivotPitch!
        roll.toe = -roll.pitch
      }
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
      const solution = solveTwoBoneContact(hip, ankle, pole, a, b)
      if (!solution) { remember(); continue }
      // A planted sole stays fixed throughout stance. Fade only for unreachable targets.
      const reachError = solution.end.distanceTo(ankle)
      const strength = this.traversal && leg.anchor && !leg.swing && weight > 0.5 ||
        this.settlingForward || this.settlingLateral || this.handoff || this.stepping ? 1 :
        (weight > 0.999 ? 1 : THREE.MathUtils.clamp(weight, 0, 1)) *
        (1 - THREE.MathUtils.smoothstep(reachError, 0.005, 0.08))
      if (strength <= 0) { remember(); continue }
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
      aim(leg.thigh, leg.shin, solution.joint)
      aim(leg.shin, leg.foot, solution.end)
      const localFoot = footRotation.clone()
      if (leg.foot.parent) localFoot.premultiply(leg.foot.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
      this.base.set(leg.foot, leg.foot.quaternion.clone())
      leg.foot.quaternion.slerp(localFoot, strength)
      leg.foot.updateWorldMatrix(false, true)
      if (leg.toe && ((!this.stepping && this.rollStrength > 0) || this.pivot?.foot === i ||
        (leg.pivotPitch ?? 0) > 0.001) && leg.anchor) {
        this.base.set(leg.toe, leg.toe.quaternion.clone())
        const toeRotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), roll.toe)
        leg.toe.quaternion.slerp(toeRotation, strength)
        leg.toe.updateWorldMatrix(false, true)
      }
      remember()
    }
  }
}
