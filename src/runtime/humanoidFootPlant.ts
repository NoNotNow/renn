import * as THREE from 'three'
import { solveTwoBoneContact } from './twoBoneContact'
import type { FootGroundQuery, FootGround } from './explorerFootPlant'

type Contact = {
  point: THREE.Vector3
  rotation: THREE.Quaternion
  support?: FootGround['support']
  localPoint?: THREE.Vector3
  localRotation?: THREE.Quaternion
}
type Leg = {
  hip: THREE.Object3D; knee: THREE.Object3D; ankle: THREE.Object3D
  sole: THREE.Vector3; nominal: THREE.Vector3; relativeRotation: THREE.Quaternion
  restHip: THREE.Vector3
  contact: Contact | null
}
type Swing = { leg: number; from: Contact; to: Contact; elapsed: number; duration: number }
type GaitConfig = {
  stride: number; lift: number; maxDrop: number
  maxSwingDuration?: number
  alternateSteps?: boolean
  footYawScale?: number
  walkSpeed?: [number, number]; body?: string
  shoulders?: string[]; elbows?: string[]; waist?: string
  legs: { hip: string; knee: string; ankle: string; sole: number[] }[]
}

const up = new THREE.Vector3(0, 1, 0)
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/** Optional, rigid-link humanoid planting. Dimensions in the metadata use the authored rig's units. */
export class HumanoidFootPlant {
  private previous: THREE.Vector3 | null = null
  private previousYaw = 0
  private velocity = new THREE.Vector3()
  private yawVelocity = 0
  private swing: Swing | null = null
  private lastLeg = 1
  private drop = 0
  private strikeCrouch: { target: THREE.Vector3; weight: number } | null = null
  private weight = 1
  private readonly restPelvis: THREE.Vector3
  private readonly body: THREE.Object3D | undefined
  private readonly restBodyPosition: THREE.Vector3 | undefined
  private readonly restBodyRotation: THREE.Quaternion | undefined
  private readonly shoulders: (THREE.Object3D | undefined)[]
  private readonly elbows: (THREE.Object3D | undefined)[]
  private readonly waist: THREE.Object3D | undefined
  private readonly upperRest = new Map<THREE.Object3D, THREE.Quaternion>()
  private targets: Contact[] | null = null
  private base: { node: THREE.Object3D; position: THREE.Vector3; rotation: THREE.Quaternion }[] = []

  static create(root: THREE.Object3D): HumanoidFootPlant | null {
    const candidates: THREE.Object3D[] = []
    root.traverse(node => {
      if (node.userData.rennHumanoidGait) candidates.push(node)
    })
    const pelvis = candidates[0]
    const config = pelvis?.userData.rennHumanoidGait as GaitConfig | undefined
    if (!pelvis || !config || !finite(config.stride) || config.stride <= 0 ||
      !finite(config.lift) || config.lift < 0 || !finite(config.maxDrop) || config.maxDrop < 0 ||
      !Array.isArray(config.legs) || config.legs.length !== 2) return null
    root.updateWorldMatrix(true, true)
    const rootRotation = root.getWorldQuaternion(new THREE.Quaternion()).invert()
    const legs: Leg[] = []
    for (const spec of config.legs) {
      if (!Array.isArray(spec.sole) || spec.sole.length !== 3 || !spec.sole.every(finite)) return null
      const hip = root.getObjectByName(spec.hip), knee = root.getObjectByName(spec.knee), ankle = root.getObjectByName(spec.ankle)
      if (!hip || !knee || !ankle || hip.parent !== pelvis || knee.parent !== hip || ankle.parent !== knee) return null
      const sole = new THREE.Vector3(...spec.sole as [number, number, number])
      const nominal = root.worldToLocal(ankle.localToWorld(sole.clone()))
      const relativeRotation = rootRotation.clone().multiply(ankle.getWorldQuaternion(new THREE.Quaternion()))
      legs.push({ hip, knee, ankle, sole, nominal, relativeRotation, restHip: hip.position.clone(), contact: null })
    }
    return new HumanoidFootPlant(root, pelvis, legs, config)
  }

  private constructor(
    private readonly root: THREE.Object3D,
    private readonly pelvis: THREE.Object3D,
    private readonly legs: Leg[],
    private readonly config: GaitConfig,
  ) {
    this.restPelvis = pelvis.position.clone()
    this.body = config.body ? root.getObjectByName(config.body) : undefined
    this.restBodyPosition = this.body?.position.clone()
    this.restBodyRotation = this.body?.quaternion.clone()
    this.shoulders = (config.shoulders ?? []).map(name => root.getObjectByName(name))
    this.elbows = (config.elbows ?? []).map(name => root.getObjectByName(name))
    this.waist = config.waist ? root.getObjectByName(config.waist) : undefined
    for (const node of [...this.shoulders, ...this.elbows, this.waist]) {
      if (node) this.upperRest.set(node, node.quaternion.clone())
    }
  }

  reset(): void {
    this.restorePose()
    this.targets = null
    this.base = []
    this.previous = null
    this.velocity.set(0, 0, 0)
    this.yawVelocity = 0
    this.swing = null
    this.lastLeg = 1
    this.drop = 0
    this.weight = 1
    for (const leg of this.legs) leg.contact = null
    this.pelvis.position.copy(this.restPelvis)
  }

  /** Request a crouch for low strike targets while retaining planted soles. */
  setStrikeCrouch(target: THREE.Vector3 | null, weight: number): void {
    this.strikeCrouch = target && weight > 0 ? { target: target.clone(), weight } : null
  }

  /** Remove the last IK pose before evaluating another physics or display pose. */
  restorePose(): void {
    for (const { node, position, rotation } of this.base) {
      node.position.copy(position)
      node.quaternion.copy(rotation)
    }
  }

  /** Restore the display correction before the next authored physics pose. */
  beginPhysicsStep(): void {
    this.restorePose()
    this.base = []
    this.targets = null
  }

  /** Reproject the last physics contacts onto an interpolated display root. */
  reproject(): boolean {
    if (!this.targets || !this.base.length) return false
    const targets = this.targets.map(target => this.resolve(target))
    if (targets.some(target => !target)) return false
    this.restorePose()
    this.applyTargets(targets as Contact[], Math.abs(this.pelvis.getWorldScale(new THREE.Vector3()).y))
    return true
  }

  /** Whether reprojecting replaces this joint's pose. */
  controls(node: THREE.Object3D): boolean {
    return this.base.some(entry => entry.node === node)
  }

  private resolve(contact: Contact | null): Contact | null {
    if (!contact?.support || !contact.localPoint || !contact.localRotation) return contact
    const support = contact.support()
    if (!support) return null
    return {
      point: contact.localPoint.clone().applyQuaternion(support.rotation).add(support.position),
      rotation: support.rotation.clone().multiply(contact.localRotation),
    }
  }

  private surface(point: THREE.Vector3, rotation: THREE.Quaternion, query: FootGroundQuery): Contact | null {
    const hit = query(point)
    if (!hit || !hit.point.toArray().every(Number.isFinite) || !hit.normal.toArray().every(Number.isFinite) ||
      hit.normal.lengthSq() < 1e-8) return null
    const normal = hit.normal.clone().normalize()
    const aligned = new THREE.Quaternion().setFromUnitVectors(up.clone().applyQuaternion(rotation), normal).multiply(rotation)
    const contact: Contact = { point: hit.point.clone(), rotation: aligned }
    const support = hit.support?.()
    if (support && hit.support) {
      const inverse = support.rotation.clone().invert()
      contact.support = hit.support
      contact.localPoint = hit.point.clone().sub(support.position).applyQuaternion(inverse)
      contact.localRotation = inverse.clone().multiply(aligned)
    }
    return contact
  }

  /** Return false when no surface is available, so the caller can retain its authored gait. */
  advance(position: THREE.Vector3, dt: number, query?: FootGroundQuery): boolean {
    if (!query || !Number.isFinite(dt) || dt <= 0) { this.reset(); return false }
    this.pelvis.position.copy(this.restPelvis)
    this.root.updateWorldMatrix(true, false)
    const rootRotation = this.root.getWorldQuaternion(new THREE.Quaternion())
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(rootRotation)
    const yaw = Math.atan2(forward.x, forward.z)
    const unit = Math.abs(this.pelvis.getWorldScale(new THREE.Vector3()).y)
    if (!(unit > 1e-6)) { this.reset(); return false }
    const delta = this.previous ? position.clone().sub(this.previous) : new THREE.Vector3()
    const turn = this.previous ? Math.atan2(Math.sin(yaw - this.previousYaw), Math.cos(yaw - this.previousYaw)) : 0
    if (this.previous && (delta.length() > Math.max(2, unit * 1.5) || dt > 0.25 || Math.abs(turn) > Math.PI / 2)) {
      this.reset()
      delta.set(0, 0, 0)
    }
    delta.y = 0
    const blend = 1 - Math.exp(-14 * Math.min(dt, 0.25))
    this.velocity.lerp(delta.divideScalar(dt), blend)
    this.yawVelocity += (turn / dt - this.yawVelocity) * blend
    this.previous = position.clone()
    this.previousYaw = yaw

    // Rigs with a separate run cycle can opt into contact solving only at
    // walking speeds. Keep measuring velocity while the original run plays.
    const window = this.config.walkSpeed
    this.weight = window && window.length === 2 && finite(window[0]) && finite(window[1]) && window[1] > window[0]
      ? 1 - THREE.MathUtils.smoothstep(this.velocity.length() / unit, window[0], window[1]) : 1
    if (this.weight <= 0.0001) {
      for (const leg of this.legs) leg.contact = null
      this.swing = null
      this.drop = 0
      return false
    }

    const nominal = this.legs.map(leg => ({
      point: this.root.localToWorld(leg.nominal.clone()),
      rotation: rootRotation.clone().multiply(leg.relativeRotation),
    }))
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i]!
      if (!leg.contact) leg.contact = this.surface(nominal[i]!.point, nominal[i]!.rotation, query)
    }
    if (this.legs.some(leg => !this.resolve(leg.contact))) { this.reset(); return false }

    if (this.swing) {
      this.swing.elapsed += dt
      if (this.swing.elapsed >= this.swing.duration) {
        this.legs[this.swing.leg]!.contact = this.swing.to
        this.lastLeg = this.swing.leg
        this.swing = null
      }
    }
    if (!this.swing) {
      const speed = this.velocity.length()
      const turnSpeed = Math.abs(this.yawVelocity) * unit * 0.7
      const effectiveSpeed = Math.max(speed, turnSpeed)
      const stride = this.config.stride * unit
      const threshold = stride * (effectiveSpeed < 0.07 * unit ? 0.065 : 0.15)
      const errors = this.legs.map((leg, i) => {
        const contact = this.resolve(leg.contact)!
        const d = contact.point.clone().sub(nominal[i]!.point)
        d.y = 0
        const angular = contact.rotation.angleTo(nominal[i]!.rotation)
        return Math.max(d.length(), angular * unit * 0.4)
      })
      const mostDisplaced = errors[0]! > errors[1]! + 1e-4 * unit ? 0 :
        errors[1]! > errors[0]! + 1e-4 * unit ? 1 : 1 - this.lastLeg
      // Some rigs use a continuous alternating walk. Choosing the most
      // displaced foot can otherwise lift the same foot twice in succession.
      const preferred = this.config.alternateSteps && effectiveSpeed >= 0.07 * unit
        ? 1 - this.lastLeg : mostDisplaced
      if (errors[mostDisplaced]! > threshold) {
        let duration = effectiveSpeed < 0.07 * unit ? 0.22 :
          THREE.MathUtils.clamp(stride * 0.24 / effectiveSpeed, 0.12,
            finite(this.config.maxSwingDuration) && this.config.maxSwingDuration >= 0.12
              ? this.config.maxSwingDuration : 0.62)
        if (this.config.alternateSteps && Math.abs(this.yawVelocity) > 0.01) {
          // A slow straight-walk cadence leaves a planted foot behind the
          // body during a tight turn. Shorten the swing without changing
          // the forward stride length.
          duration = Math.min(duration, Math.max(0.12, 0.30 / Math.abs(this.yawVelocity)))
        }
        const leadTime = effectiveSpeed < 0.07 * unit ? 0 : duration + stride * 0.2 / effectiveSpeed
        const yawAhead = this.config.alternateSteps
          ? THREE.MathUtils.clamp(this.yawVelocity * leadTime, -0.65, 0.65) : this.yawVelocity * leadTime
        const yawLead = new THREE.Quaternion().setFromAxisAngle(up, yawAhead)
        const origin = this.root.getWorldPosition(new THREE.Vector3())
        const predicted = nominal[preferred]!.point.clone().sub(origin).applyQuaternion(yawLead)
          .add(origin).addScaledVector(this.velocity, leadTime)
        const rotation = yawLead.clone().multiply(nominal[preferred]!.rotation)
        const from = this.legs[preferred]!.contact
        const resolvedFrom = this.resolve(from)
        if (resolvedFrom) {
          // Limit the yaw travelled by the sole during each swing. Preserve
          // its ground normal and its landing position on sloped surfaces.
          const oldForward = new THREE.Vector3(0, 0, 1).applyQuaternion(resolvedFrom.rotation)
          const newForward = new THREE.Vector3(0, 0, 1).applyQuaternion(rotation)
          oldForward.y = newForward.y = 0
          oldForward.normalize()
          newForward.normalize()
          const yaw = Math.atan2(up.dot(oldForward.clone().cross(newForward)), oldForward.dot(newForward))
          const scale = this.config.footYawScale
          if (finite(scale) && scale >= 0 && scale < 1) {
            rotation.premultiply(new THREE.Quaternion().setFromAxisAngle(up, (scale - 1) * yaw))
          }
          const step = predicted.clone().sub(resolvedFrom.point)
          step.y = 0
          const radial = nominal[preferred]!.point.clone().sub(origin)
          const travel = this.velocity.clone().add(new THREE.Vector3().crossVectors(up, radial).multiplyScalar(this.yawVelocity))
          travel.y = 0
          // An alternating foot can still be ahead of its next landing
          // during braking. Wait for a meaningful step in the travel direction.
          const settleTurn = effectiveSpeed < 0.07 * unit && Math.abs(yaw) > 0.4
          const meaningful = !this.config.alternateSteps || settleTurn || (step.length() > stride * 0.065 &&
            (effectiveSpeed < 0.07 * unit || travel.lengthSq() < 1e-8 ||
              step.dot(travel.normalize()) > stride * 0.065))
          const to = meaningful ? this.surface(predicted, rotation, query) : null
          if (to && from) this.swing = { leg: preferred, from, to, elapsed: 0, duration }
        }
      }
    }

    const targets = this.legs.map(leg => leg.contact!)
    if (this.swing) {
      const { leg, from, to, elapsed, duration } = this.swing
      const a = this.resolve(from), b = this.resolve(to)
      if (a && b) {
        const t = THREE.MathUtils.clamp(elapsed / duration, 0, 1)
        const eased = t * t * (3 - 2 * t)
        const point = a.point.clone().lerp(b.point, eased).addScaledVector(up, this.config.lift * unit * Math.sin(Math.PI * t) ** 2)
        const rotation = a.rotation.clone().slerp(b.rotation, eased)
        const pitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.16 * Math.sin(2 * Math.PI * t) * Math.sin(Math.PI * t))
        rotation.multiply(pitch)
        targets[leg] = { point, rotation }
      }
    }

    // Keep the uncorrected pose so rendering can reproject without accumulating IK.
    this.base = [...new Set([this.pelvis, ...(this.body ? [this.body] : []),
      ...this.legs.flatMap(leg => [leg.hip, leg.knee, leg.ankle]),
      ...this.upperRest.keys()])]
      .map(node => ({ node, position: node.position.clone(), rotation: node.quaternion.clone() }))
    this.targets = targets
    this.applyTargets(targets.map(target => this.resolve(target)!), unit, dt)
    return true
  }

  private applyTargets(targets: Contact[], unit: number, dt?: number): void {
    // The run solver may have shifted individual hips and the torso to its
    // own ground plane. Start the walking solve from the authored hierarchy.
    for (const leg of this.legs) leg.hip.position.copy(leg.restHip)
    if (this.body && this.restBodyPosition && this.restBodyRotation) {
      this.body.position.copy(this.restBodyPosition)
      this.body.quaternion.copy(this.restBodyRotation)
    }

    // Lower the common pelvis only as much as required to keep both legs reachable.
    let required = 0
    const ankles = this.legs.map((leg, i) => {
      const target = targets[i]!
      const scale = leg.ankle.getWorldScale(new THREE.Vector3())
      return target.point.clone().sub(leg.sole.clone().multiply(scale).applyQuaternion(target.rotation))
    })
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i]!
      const hip = leg.hip.getWorldPosition(new THREE.Vector3())
      const knee = leg.knee.getWorldPosition(new THREE.Vector3())
      const ankle = leg.ankle.getWorldPosition(new THREE.Vector3())
      const reach = hip.distanceTo(knee) + knee.distanceTo(ankle) - unit * 0.002
      const horizontal = Math.hypot(hip.x - ankles[i]!.x, hip.z - ankles[i]!.z)
      const vertical = Math.sqrt(Math.max(0, reach * reach - horizontal * horizontal))
      required = Math.max(required, hip.y - ankles[i]!.y - vertical)
    }
    const groundY = Math.min(...targets.map(target => target.point.y))
    const crouch = this.strikeCrouch
      ? unit * 0.85 * this.strikeCrouch.weight *
        (1 - THREE.MathUtils.smoothstep(this.strikeCrouch.target.y - groundY, 0, unit * 1.1)) : 0
    const drop = Math.max(crouch, Math.min(this.config.maxDrop * unit,
      Math.max(required, dt === undefined ? this.drop : this.drop * Math.exp(-8 * dt))))
    if (dt !== undefined) this.drop = drop
    if (drop > 0) {
      const parent = this.pelvis.parent
      if (parent) {
        const world = this.pelvis.getWorldPosition(new THREE.Vector3()).addScaledVector(up, -drop)
        this.pelvis.position.copy(parent.worldToLocal(world))
      }
    }
    this.pelvis.updateWorldMatrix(true, false)
    const pole = new THREE.Vector3(0, 0, 1).applyQuaternion(this.pelvis.getWorldQuaternion(new THREE.Quaternion()))
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i]!, target = targets[i]!
      const hip = leg.hip.getWorldPosition(new THREE.Vector3())
      const knee = leg.knee.getWorldPosition(new THREE.Vector3())
      const ankle = leg.ankle.getWorldPosition(new THREE.Vector3())
      const solution = solveTwoBoneContact(hip, ankles[i]!, pole, hip.distanceTo(knee), knee.distanceTo(ankle))
      if (!solution) continue
      const aim = (bone: THREE.Object3D, child: THREE.Object3D, point: THREE.Vector3) => {
        const origin = bone.getWorldPosition(new THREE.Vector3())
        const current = child.getWorldPosition(new THREE.Vector3()).sub(origin).normalize()
        const desired = point.clone().sub(origin).normalize()
        const rotation = new THREE.Quaternion().setFromUnitVectors(current, desired)
          .multiply(bone.getWorldQuaternion(new THREE.Quaternion()))
        if (bone.parent) rotation.premultiply(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
        bone.quaternion.copy(rotation)
        bone.updateWorldMatrix(false, false)
      }
      aim(leg.hip, leg.knee, solution.joint)
      aim(leg.knee, leg.ankle, solution.end)
      const rotation = target.rotation.clone()
      if (leg.ankle.parent) rotation.premultiply(leg.ankle.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
      leg.ankle.quaternion.copy(rotation)
      leg.ankle.updateWorldMatrix(false, false)
    }
    if (this.upperRest.size) {
      const forward = new THREE.Vector3(0, 0, 1)
        .applyQuaternion(this.pelvis.getWorldQuaternion(new THREE.Quaternion()))
      const swing = targets.map((target, i) => {
        const neutral = this.root.localToWorld(this.legs[i]!.nominal.clone())
        return THREE.MathUtils.clamp(target.point.clone().sub(neutral).dot(forward) /
          Math.max(1e-6, unit * this.config.stride * 0.22), -1, 1)
      })
      const pitchAxis = new THREE.Vector3(1, 0, 0)
      const yawAxis = new THREE.Vector3(0, 1, 0)
      const pose = (node: THREE.Object3D | undefined, axis: THREE.Vector3, angle: number) => {
        const rest = node && this.upperRest.get(node)
        if (node && rest) node.quaternion.copy(rest).multiply(new THREE.Quaternion().setFromAxisAngle(axis, angle))
      }
      for (let i = 0; i < 2; i++) {
        const phase = swing[i] ?? 0
        pose(this.shoulders[i], pitchAxis, 0.38 * phase)
        pose(this.elbows[i], pitchAxis, -0.10 * Math.abs(phase) - 0.04 * Math.max(0, -phase))
      }
      pose(this.waist, yawAxis, 0.12 * ((swing[0] ?? 0) - (swing[1] ?? 0)) * 0.5)
    }
    if (this.weight < 1) {
      for (const { node, position, rotation } of this.base) {
        node.position.lerpVectors(position, node.position, this.weight)
        node.quaternion.slerp(rotation, 1 - this.weight)
      }
    }
  }
}
