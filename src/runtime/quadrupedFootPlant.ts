import * as THREE from 'three'
import { solveTwoBoneContact } from './twoBoneContact'
import type { FootGround, FootGroundQuery } from './explorerFootPlant'

type Contact = {
  point: THREE.Vector3
  rotation: THREE.Quaternion
  support?: FootGround['support']
  localPoint?: THREE.Vector3
  localRotation?: THREE.Quaternion
}
type Leg = {
  hip: THREE.Object3D; knee: THREE.Object3D; foot: THREE.Object3D
  sole: THREE.Vector3; nominal: THREE.Vector3; rotation: THREE.Quaternion
  hipRest: THREE.Quaternion; kneeRest: THREE.Quaternion
  pole: THREE.Vector3; touchdown: number; contact: Contact | null
  swing: { from: Contact; to: Contact; elapsed: number; duration: number; lift: number } | null
}
type Config = {
  stride: number; lift: number; maxDrop: number
  maxNodeAngularSpeed?: number
  maxBodyLinearSpeed?: number
  legs: { hip: string; knee: string; foot: string; sole: number[]; touchdown: number }[]
}
type Pose = { node: THREE.Object3D; position: THREE.Vector3; rotation: THREE.Quaternion }
const up = new THREE.Vector3(0, 1, 0)
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/** Opt-in four-beat walking rig. Contacts are kept in world space throughout stance. */
export class QuadrupedFootPlant {
  private previous: THREE.Vector3 | null = null
  private previousYaw = 0
  private phase = 0
  private strength = 0
  private drop = 0
  private moving = false
  private stoppedTime = 0
  private readonly velocityEstimate = new THREE.Vector3()
  private yawEstimate = 0
  private readonly lean = new THREE.Vector2()
  private base: Pose[] = []
  private targets: Contact[] | null = null
  private readonly lastPose = new Map<THREE.Object3D, Pose>()
  private readonly stepStart = new Map<THREE.Object3D, Pose>()
  private stepDt = 0
  private readonly restPosition: THREE.Vector3
  private readonly restRotation: THREE.Quaternion

  static create(root: THREE.Object3D): QuadrupedFootPlant | null {
    let body: THREE.Object3D | undefined
    root.traverse(node => { if (!body && node.userData.rennQuadrupedGait) body = node })
    const config = body?.userData.rennQuadrupedGait as Config | undefined
    if (!body || !config || !finite(config.stride) || config.stride <= 0 ||
      !finite(config.lift) || config.lift < 0 || !finite(config.maxDrop) || config.maxDrop < 0 ||
      !Array.isArray(config.legs) || config.legs.length !== 4) return null
    root.updateWorldMatrix(true, true)
    const inverse = body.getWorldQuaternion(new THREE.Quaternion()).invert()
    const legs: Leg[] = []
    for (const spec of config.legs) {
      const hip = root.getObjectByName(spec.hip), knee = root.getObjectByName(spec.knee), foot = root.getObjectByName(spec.foot)
      if (!hip || !knee || !foot || hip.parent !== body || knee.parent !== hip || foot.parent !== knee ||
        !Array.isArray(spec.sole) || spec.sole.length !== 3 || !spec.sole.every(finite) ||
        !finite(spec.touchdown) || spec.touchdown < 0 || spec.touchdown >= 1) return null
      const sole = new THREE.Vector3(...spec.sole as [number, number, number])
      const hipPoint = hip.getWorldPosition(new THREE.Vector3())
      const axis = foot.getWorldPosition(new THREE.Vector3()).sub(hipPoint).normalize()
      const pole = knee.getWorldPosition(new THREE.Vector3()).sub(hipPoint)
      pole.addScaledVector(axis, -pole.dot(axis)).normalize().applyQuaternion(inverse)
      legs.push({
        hip, knee, foot, sole, pole, touchdown: spec.touchdown, contact: null, swing: null,
        hipRest: hip.quaternion.clone(), kneeRest: knee.quaternion.clone(),
        nominal: body.worldToLocal(foot.localToWorld(sole.clone())),
        rotation: inverse.clone().multiply(foot.getWorldQuaternion(new THREE.Quaternion())),
      })
    }
    return new QuadrupedFootPlant(body, legs, config)
  }

  private constructor(private readonly body: THREE.Object3D, private readonly legs: Leg[], private readonly config: Config) {
    this.restPosition = body.position.clone()
    this.restRotation = body.quaternion.clone()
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

  private restorePose(): void {
    for (const { node, position, rotation } of this.base) {
      node.position.copy(position)
      node.quaternion.copy(rotation)
    }
  }

  beginPhysicsStep(): void {
    this.restorePose()
    this.base = []
    this.targets = null
  }

  reset(): void {
    this.beginPhysicsStep()
    this.body.position.copy(this.restPosition)
    this.body.quaternion.copy(this.restRotation)
    this.previous = null
    this.phase = this.strength = this.drop = 0
    this.moving = false
    this.stoppedTime = 0
    this.velocityEstimate.set(0, 0, 0)
    this.yawEstimate = 0
    this.lean.set(0, 0)
    this.lastPose.clear()
    this.stepStart.clear()
    this.stepDt = 0
    for (const leg of this.legs) { leg.contact = null; leg.swing = null }
  }

  controls(node: THREE.Object3D): boolean { return this.base.some(pose => pose.node === node) }

  reproject(): boolean {
    if (!this.targets || !this.base.length) return false
    const targets = this.targets.map(target => this.resolve(target))
    if (targets.some(target => !target)) return false
    this.restorePose()
    this.apply(targets as Contact[])
    return true
  }

  advance(position: THREE.Vector3, dt: number, query?: FootGroundQuery): boolean {
    if (!query || !finite(dt) || dt <= 0) { this.reset(); return false }
    this.body.position.copy(this.restPosition)
    this.body.quaternion.copy(this.restRotation)
    this.body.updateWorldMatrix(true, true)
    const scale = Math.abs(this.body.getWorldScale(new THREE.Vector3()).y)
    if (!(scale > 1e-6)) { this.reset(); return false }
    const rotation = this.body.getWorldQuaternion(new THREE.Quaternion())
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(rotation)
    const yaw = Math.atan2(forward.x, forward.z)
    const delta = this.previous ? position.clone().sub(this.previous) : new THREE.Vector3()
    let turn = this.previous ? Math.atan2(Math.sin(yaw - this.previousYaw), Math.cos(yaw - this.previousYaw)) : 0
    if (this.previous && (delta.length() > Math.max(2, scale * 1.5) || dt > .25 || Math.abs(turn) > Math.PI / 2)) {
      this.reset()
      delta.set(0, 0, 0)
      turn = 0
    }
    this.previous = position.clone()
    this.previousYaw = yaw
    delta.y = 0
    const velocity = delta.divideScalar(dt)
    const yawRate = turn / dt
    // Landing predictions use a filtered velocity so small changes in the
    // controller's speed do not abruptly redirect an airborne foot.
    const predictionBlend = 1 - Math.exp(-12 * dt)
    this.velocityEstimate.lerp(velocity, predictionBlend)
    this.yawEstimate += (yawRate - this.yawEstimate) * predictionBlend
    // Bank into a turn and shift gently with acceleration. Filter the
    // response so releasing a key cannot snap the chassis upright.
    const localVelocity = velocity.clone().applyQuaternion(rotation.clone().invert())
    const forwardSpeed = localVelocity.z / scale
    const pitchTarget = THREE.MathUtils.clamp((forwardSpeed - this.velocityEstimate.clone()
      .applyQuaternion(rotation.clone().invert()).z / scale) * .10, -.035, .035)
    const bankTarget = THREE.MathUtils.clamp(-this.yawEstimate * forwardSpeed * .035, -.04, .04)
    this.lean.lerp(new THREE.Vector2(pitchTarget, bankTarget), 1 - Math.exp(-7 * dt))
    const speed = Math.max(velocity.length(), Math.abs(yawRate) * scale * .85)
    this.strength += (THREE.MathUtils.clamp(speed / (scale * .35), 0, 1) - this.strength) * (1 - Math.exp(-10 * dt))
    const stride = this.config.stride * scale
    const wasMoving = this.moving
    this.moving = speed > scale * (wasMoving ? .04 : .08)
    this.stoppedTime = this.moving ? 0 : this.stoppedTime + dt
    if (this.moving && !wasMoving && !this.legs.some(leg => leg.swing)) {
      // Start a step immediately. Waiting for the next cycle boundary leaves
      // all four feet planted while the chassis is already moving.
      const boundaries = this.legs.map(leg => {
        const boundary = leg.touchdown + .60
        return boundary + Math.ceil(this.phase - boundary + 1e-7)
      })
      this.phase = Math.min(...boundaries) - 1e-7
    }
    const previousPhase = this.phase
    if (this.moving) this.phase += speed * dt / stride

    for (const leg of this.legs) {
      const nominal = this.body.localToWorld(leg.nominal.clone())
      const footRotation = rotation.clone().multiply(leg.rotation)
      if (!leg.contact) leg.contact = this.surface(nominal, footRotation, query)
      if (!this.resolve(leg.contact)) { this.reset(); return false }
      if (leg.swing) {
        leg.swing.elapsed += dt
        if (leg.swing.elapsed >= leg.swing.duration) {
          leg.contact = leg.swing.to
          leg.swing = null
        } else if (this.moving) {
          const remaining = leg.swing.duration - leg.swing.elapsed
          const progress = leg.swing.elapsed / leg.swing.duration
          // Replan early in swing and leave the touchdown fixed near the
          // ground. This also handles changes of turn direction.
          if (progress < .7) {
            const lead = Math.min(.7, remaining + .15)
            const yawLead = new THREE.Quaternion().setFromAxisAngle(up,
              THREE.MathUtils.clamp(this.yawEstimate * lead, -.5, .5))
            const origin = this.body.getWorldPosition(new THREE.Vector3())
            const predicted = nominal.clone().sub(origin).applyQuaternion(yawLead).add(origin)
              .addScaledVector(this.velocityEstimate, lead)
            const landing = this.surface(predicted, yawLead.clone().multiply(footRotation), query)
            const old = this.resolve(leg.swing.to)
            if (landing && old) {
              const blend = 1 - Math.exp(-8 * dt)
              const point = old.point.clone().lerp(landing.point, blend)
              const rotation = old.rotation.clone().slerp(landing.rotation, blend)
              const updated = this.surface(point, rotation, query)
              if (updated) leg.swing.to = updated
            }
          }
        }
      }
      // Allow more time in the air so the joints can respect their speed
      // limits without dragging the foot through the stance surface.
      const boundary = leg.touchdown + .60
      const crossed = Math.floor(this.phase - boundary) > Math.floor(previousPhase - boundary)
      if (!leg.swing && crossed && this.moving && leg.contact) {
        const duration = THREE.MathUtils.clamp(.40 * stride / speed, .18, .65)
        const lead = Math.min(.7, duration + .30 * stride / speed)
        const yawLead = new THREE.Quaternion().setFromAxisAngle(up, THREE.MathUtils.clamp(this.yawEstimate * lead, -.5, .5))
        const origin = this.body.getWorldPosition(new THREE.Vector3())
        const predicted = nominal.clone().sub(origin).applyQuaternion(yawLead).add(origin).addScaledVector(this.velocityEstimate, lead)
        const landing = this.surface(predicted, yawLead.clone().multiply(footRotation), query)
        if (landing) {
          const from = this.resolve(leg.contact)!
          const lift = Math.min(this.config.lift * scale,
            Math.max(.10 * scale, from.point.distanceTo(landing.point) * .35))
          leg.swing = { from: leg.contact, to: landing, elapsed: 0, duration, lift }
        }
      }
    }
    // Finish any airborne foot, then take one settling step at a time.
    // Contacts otherwise remain behind the body indefinitely after braking.
    if (!this.moving && this.stoppedTime > .06 && !this.legs.some(leg => leg.swing)) {
      let candidate: { leg: Leg; landing: Contact; error: number } | null = null
      for (const leg of this.legs) {
        const contact = this.resolve(leg.contact)
        const landing = this.surface(this.body.localToWorld(leg.nominal.clone()),
          rotation.clone().multiply(leg.rotation), query)
        if (!contact || !landing) continue
        const error = contact.point.distanceTo(landing.point) / scale + contact.rotation.angleTo(landing.rotation) * .35
        if (error > .025 && (!candidate || error > candidate.error)) candidate = { leg, landing, error }
      }
      if (candidate) {
        const { leg, landing, error } = candidate
        leg.swing = { from: leg.contact!, to: landing, elapsed: 0,
          duration: THREE.MathUtils.clamp(.20 + error * .16, .24, .38),
          lift: Math.min(this.config.lift * scale, leg.contact!.point.distanceTo(landing.point) * .35) }
      }
    }
    const targets: Contact[] = []
    for (const leg of this.legs) {
      if (!leg.swing) { targets.push(this.resolve(leg.contact)!); continue }
      const a = this.resolve(leg.swing.from), b = this.resolve(leg.swing.to)
      if (!a || !b) { this.reset(); return false }
      const t = THREE.MathUtils.clamp(leg.swing.elapsed / leg.swing.duration, 0, 1)
      const ease = t * t * (3 - 2 * t)
      const lift = Math.sin(Math.PI * t) ** 2
      targets.push({
        point: a.point.clone().lerp(b.point, ease).addScaledVector(up, leg.swing.lift * lift),
        rotation: a.rotation.clone().slerp(b.rotation, ease),
      })
    }
    this.base = [this.body, ...this.legs.flatMap(leg => [leg.hip, leg.knee, leg.foot])]
      .map(node => ({ node, position: node.position.clone(), rotation: node.quaternion.clone() }))
    this.stepDt = dt
    this.stepStart.clear()
    for (const pose of this.base) this.stepStart.set(pose.node, this.lastPose.get(pose.node) ?? pose)
    this.targets = targets
    this.apply(targets)
    for (const { node } of this.base) {
      this.lastPose.set(node, { node, position: node.position.clone(), rotation: node.quaternion.clone() })
    }
    return true
  }

  /** Limit local joint rotation per physics step. Rendering may reproject the
   * pose repeatedly, so it always uses the same step-start reference. */
  private limitNode(node: THREE.Object3D, limitPosition = true): void {
    const start = this.stepStart.get(node)
    if (!start) return
    const angularSpeed = this.config.maxNodeAngularSpeed
    if (finite(angularSpeed) && angularSpeed > 0) {
      const desired = node.quaternion.clone()
      node.quaternion.copy(start.rotation).rotateTowards(desired, angularSpeed * this.stepDt)
    }
    const linearSpeed = this.config.maxBodyLinearSpeed
    if (limitPosition && node === this.body && finite(linearSpeed) && linearSpeed > 0) {
      const offset = node.position.clone().sub(start.position)
      const distance = offset.length()
      if (distance > linearSpeed * this.stepDt) {
        node.position.copy(start.position).addScaledVector(offset, linearSpeed * this.stepDt / distance)
      }
    }
  }

  private apply(targets: Contact[]): void {
    const scale = Math.abs(this.body.getWorldScale(new THREE.Vector3()).y)
    // Keep the chassis pivot near its authored centre, with a restrained weight transfer.
    const sway = Math.sin(this.phase * Math.PI * 2) * this.strength
    this.body.quaternion.copy(this.restRotation).multiply(new THREE.Quaternion().setFromEuler(
      new THREE.Euler(.012 * Math.sin(this.phase * Math.PI * 4) * this.strength + this.lean.x, 0, .018 * sway + this.lean.y)))
    this.limitNode(this.body, false)
    this.body.updateWorldMatrix(true, true)
    const ankles = this.legs.map((leg, i) => targets[i]!.point.clone().sub(
      leg.sole.clone().multiply(leg.foot.getWorldScale(new THREE.Vector3())).applyQuaternion(targets[i]!.rotation)))
    let required = 0
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i]!, hip = leg.hip.getWorldPosition(new THREE.Vector3())
      const knee = leg.knee.getWorldPosition(new THREE.Vector3()), foot = leg.foot.getWorldPosition(new THREE.Vector3())
      // Keep a little bend in reserve to avoid the rapid knee rotation
      // required when a two-link leg approaches full extension.
      const reach = hip.distanceTo(knee) + knee.distanceTo(foot) - scale * .06
      const horizontal = Math.hypot(hip.x - ankles[i]!.x, hip.z - ankles[i]!.z)
      required = Math.max(required, hip.y - ankles[i]!.y - Math.sqrt(Math.max(0, reach * reach - horizontal * horizontal)))
    }
    this.drop = Math.min(this.config.maxDrop * scale, Math.max(required, .025 * scale * this.strength *
      (1 - Math.cos(this.phase * Math.PI * 4))))
    if (this.body.parent && this.drop > 0) {
      const point = this.body.getWorldPosition(new THREE.Vector3()).addScaledVector(up, -this.drop)
      this.body.position.copy(this.body.parent.worldToLocal(point))
      this.body.updateWorldMatrix(true, true)
    }
    // Limit the chassis correction after the requested drop is known.
    this.limitNode(this.body)
    this.body.updateWorldMatrix(true, true)
    const bodyRotation = this.body.getWorldQuaternion(new THREE.Quaternion())
    // Orient both the link and its hinge plane. A shortest-arc rotation of
    // the link alone can flip its twist near a folded or extended knee.
    const frame = (direction: THREE.Vector3, normal: THREE.Vector3) => {
      const x = direction.clone().normalize()
      const z = normal.clone().addScaledVector(x, -normal.dot(x)).normalize()
      const y = z.clone().cross(x).normalize()
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
    }
    const aim = (bone: THREE.Object3D, child: THREE.Object3D, direction: THREE.Vector3,
      sourceNormal: THREE.Vector3, targetNormal: THREE.Vector3) => {
      const origin = bone.getWorldPosition(new THREE.Vector3())
      const current = child.getWorldPosition(new THREE.Vector3()).sub(origin)
      if (current.lengthSq() < 1e-12 || direction.lengthSq() < 1e-12) return
      const rotation = frame(direction, targetNormal).multiply(frame(current, sourceNormal).invert())
        .multiply(bone.getWorldQuaternion(new THREE.Quaternion()))
      if (bone.parent) rotation.premultiply(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
      bone.quaternion.copy(rotation)
      bone.updateWorldMatrix(false, false)
    }
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i]!
      leg.hip.quaternion.copy(leg.hipRest)
      leg.knee.quaternion.copy(leg.kneeRest)
      const hip = leg.hip.getWorldPosition(new THREE.Vector3())
      const knee = leg.knee.getWorldPosition(new THREE.Vector3()), foot = leg.foot.getWorldPosition(new THREE.Vector3())
      const pole = leg.pole.clone().applyQuaternion(bodyRotation)
      const solution = solveTwoBoneContact(hip, ankles[i]!, pole,
        hip.distanceTo(knee), knee.distanceTo(foot))
      if (!solution) continue
      const normal = knee.clone().sub(hip).cross(foot.clone().sub(knee)).normalize()
      const targetNormal = pole.clone().cross(solution.end.clone().sub(hip)).normalize()
      if (normal.lengthSq() < 1e-12 || targetNormal.lengthSq() < 1e-12) continue
      aim(leg.hip, leg.knee, solution.joint.clone().sub(hip), normal, targetNormal)
      aim(leg.knee, leg.foot, solution.end.clone().sub(solution.joint), targetNormal, targetNormal)
      this.limitNode(leg.hip)
      leg.hip.updateWorldMatrix(false, true)
      this.limitNode(leg.knee)
      leg.knee.updateWorldMatrix(false, false)
      // Independent rate limits can leave a planted ankle far from its
      // contact. Spend any remaining joint travel on reducing that error.
      // Every correction is bounded by the same physics-step allowance.
      const ankleError = () => leg.foot.getWorldPosition(new THREE.Vector3()).distanceToSquared(ankles[i]!)
      for (let iteration = 0; iteration < 3; iteration++) {
        if (ankleError() < (scale * .0001) ** 2) break
        let improved = false
        for (const joint of [leg.knee, leg.hip]) {
          const before = joint.quaternion.clone()
          const error = ankleError()
          const origin = joint.getWorldPosition(new THREE.Vector3())
          const current = leg.foot.getWorldPosition(new THREE.Vector3()).sub(origin).normalize()
          const wanted = ankles[i]!.clone().sub(origin).normalize()
          if (current.lengthSq() < 1e-12 || wanted.lengthSq() < 1e-12) continue
          let correction: THREE.Quaternion
          if (joint === leg.knee) {
            // The knee is a hinge. Keep corrections in its bend plane.
            const a = current.clone().addScaledVector(targetNormal, -current.dot(targetNormal)).normalize()
            const b = wanted.clone().addScaledVector(targetNormal, -wanted.dot(targetNormal)).normalize()
            const angle = Math.atan2(targetNormal.dot(a.clone().cross(b)), a.dot(b))
            correction = new THREE.Quaternion().setFromAxisAngle(targetNormal, angle)
          } else correction = new THREE.Quaternion().setFromUnitVectors(current, wanted)
          const world = correction.multiply(joint.getWorldQuaternion(new THREE.Quaternion()))
          if (joint.parent) world.premultiply(joint.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
          joint.quaternion.copy(world)
          this.limitNode(joint)
          joint.updateWorldMatrix(false, true)
          if (ankleError() >= error) {
            joint.quaternion.copy(before)
            joint.updateWorldMatrix(false, true)
          } else improved = true
        }
        if (!improved) break
      }
      const rotation = targets[i]!.rotation.clone()
      if (leg.foot.parent) rotation.premultiply(leg.foot.parent.getWorldQuaternion(new THREE.Quaternion()).invert())
      leg.foot.quaternion.copy(rotation)
      this.limitNode(leg.foot)
      leg.foot.updateWorldMatrix(false, false)
    }
  }
}
