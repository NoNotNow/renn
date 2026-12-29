import * as THREE from 'three'
import type { TransformInput } from '@/types/transformer'
import { HumanoidFootPlant } from './humanoidFootPlant'
import { QuadrupedFootPlant } from './quadrupedFootPlant'
import { RobotNodeSpeedLimits } from './robotNodeSpeedLimits'
import type { FootGroundQuery } from './explorerFootPlant'

interface MotionNode {
  node: THREE.Object3D
  rest: THREE.Quaternion
  axis: THREE.Vector3
  amplitude: number
  cyclesPerMeter: number
  cyclesPerSecond: number
  phase: number
  offset: number
  idleAmplitude: number
  idleHz: number
  mode: 'wave' | 'spin' | 'belt' | 'bob' | 'gaitBody' | 'runLeg'
  sway: number
  run: boolean
  knee?: string
  ankle?: string
  sideOffset: number
  restPosition: THREE.Vector3
  track?: { x: number; y: number; z: number; halfLength: number; radius: number; phase: number }
}

interface JointPose {
  node: THREE.Object3D
  rest: THREE.Quaternion
  isMotionNode: boolean
  yaw: number
  pitch: number
  targetYaw: number
  targetPitch: number
}

const finiteNumber = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

function readMotion(node: THREE.Object3D): MotionNode | null {
  const data = node.userData.rennMotion
  if (!data || !Array.isArray(data.axis) || data.axis.length !== 3) return null
  if (!data.axis.every((component: unknown) => typeof component === 'number' && Number.isFinite(component))) return null
  const axis = new THREE.Vector3(...(data.axis as [number, number, number]))
  if (axis.lengthSq() === 0) return null
  const t = data.track
  const track = t && [t.x, t.y, t.z, t.halfLength, t.radius, t.phase].every(Number.isFinite)
    && t.halfLength > 0 && t.radius > 0 ? t : undefined
  return {
    node,
    rest: node.quaternion.clone(),
    axis: axis.normalize(),
    amplitude: finiteNumber(data.amplitude),
    cyclesPerMeter: finiteNumber(data.cyclesPerMeter),
    cyclesPerSecond: finiteNumber(data.cyclesPerSecond),
    phase: finiteNumber(data.phase),
    offset: finiteNumber(data.offset),
    idleAmplitude: finiteNumber(data.idleAmplitude),
    idleHz: finiteNumber(data.idleHz),
    mode: data.mode === 'runLeg' ? 'runLeg' : data.mode === 'gaitBody' ? 'gaitBody' : data.mode === 'belt' && track ? 'belt' : data.mode === 'spin' ? 'spin' : data.mode === 'bob' ? 'bob' : 'wave',
    sway: finiteNumber(data.sway),
    run: data.run === true,
    knee: typeof data.knee === 'string' ? data.knee : undefined,
    ankle: typeof data.ankle === 'string' ? data.ankle : undefined,
    sideOffset: finiteNumber(data.sideOffset),
    restPosition: node.position.clone(),
    track,
  }
}

/** Sample a capsule-shaped tread path. The result holds Y, Z and rotation about X. */
export function sampleTrackPath(distance: number, halfLength: number, radius: number, out: THREE.Vector3): THREE.Vector3 {
  const straight = 2 * halfLength
  const arc = Math.PI * radius
  const length = 2 * (straight + arc)
  let d = ((distance % length) + length) % length
  if (d < straight) return out.set(radius, -halfLength + d, 0)
  d -= straight
  if (d < arc) {
    const a = d / radius
    return out.set(radius * Math.cos(a), halfLength + radius * Math.sin(a), a)
  }
  d -= arc
  if (d < straight) return out.set(-radius, halfLength - d, Math.PI)
  const a = (d - straight) / radius
  return out.set(-radius * Math.cos(a), -halfLength - radius * Math.sin(a), Math.PI + a)
}

/** GLTF node extras opt in to distance-driven local joint rotations and optional idle motion. */
export function hasModelMotion(model: THREE.Object3D): boolean {
  let found = false
  model.traverse((node) => {
    if (!found && readMotion(node)) found = true
  })
  return found
}

export class ModelMotion {
  private readonly nodes: MotionNode[] = []
  private readonly rotation = new THREE.Quaternion()
  private readonly worldScale = new THREE.Vector3()
  private coordinateSpace: THREE.Object3D | null = null
  private readonly previousPosition = new THREE.Vector3()
  private readonly root: THREE.Object3D
  private readonly forward = new THREE.Vector3()
  private readonly trackSample = new THREE.Vector3()
  private signedDistance = 0
  private turn = 0
  private previousYaw = 0
  private hasTracks = false
  private readonly lookPosition = new THREE.Vector3()
  private readonly lookDirection = new THREE.Vector3()
  private readonly inverseRest = new THREE.Quaternion()
  private readonly lookEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  private lookNode: MotionNode | undefined
  private looking = false
  private frozen = false
  private lookYawOnly = false
  private lookYawOffset = 0
  private lookYaw = 0
  private lookPitch = 0
  private distance = 0
  private elapsed = 0
  private movement = 0
  private readonly groundFeet: { foot: THREE.Object3D; hip: THREE.Object3D; points: THREE.Vector3[] }[] = []
  private readonly runLegs: { hip: MotionNode; knee: MotionNode; ankle: MotionNode }[] = []
  private readonly groundFrame: THREE.Object3D | null
  private readonly groundPoint = new THREE.Vector3()
  private groundHeight = 0
  private readonly reachArms: { shoulder: MotionNode; elbow: MotionNode; hand: THREE.Object3D; side: number }[] = []
  private readonly grabSocket: THREE.Object3D | undefined
  private readonly reachTarget = new THREE.Vector3()
  private reachActive = false
  private reachBlend = 0
  private reachBend = 1
  private readonly joints = new Map<string, JointPose>()
  private readonly jointEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  private crouch = 0
  private readonly releaseTarget = new THREE.Vector3()
  private readonly bodyPitchAxis = new THREE.Vector3(1, 0, 0)
  private readonly footPlant: HumanoidFootPlant | QuadrupedFootPlant | null
  private readonly speedLimits: RobotNodeSpeedLimits | null
  private readonly strikeRig: {
    waist: THREE.Object3D; shoulder: THREE.Object3D; elbow: THREE.Object3D; socket: THREE.Object3D
    elbowNeutral: THREE.Quaternion
  } | null
  private readonly strikeTarget = new THREE.Vector3()
  private strikeWeight = 0
  private strikeBase: { node: THREE.Object3D; rotation: THREE.Quaternion }[] = []
  private readonly strikeWaistNeutral = new THREE.Quaternion()

  constructor(root: THREE.Object3D) {
    this.root = root
    this.speedLimits = RobotNodeSpeedLimits.create(root)
    this.footPlant = HumanoidFootPlant.create(root) ?? QuadrupedFootPlant.create(root)
    this.previousPosition.copy(root.position)
    this.forward.set(0, 0, -1).applyQuaternion(root.quaternion)
    this.previousYaw = Math.atan2(-this.forward.x, -this.forward.z)
    root.traverse((node) => {
      if (node.userData.modelMotionCoordinateSpace === true) this.coordinateSpace = node
      const motion = readMotion(node)
      if (motion) {
        this.nodes.push(motion)
        if (motion.mode !== 'wave') this.hasTracks = true
      }
    })
    for (const { node } of this.nodes) {
      const points = node.userData.rennFootSole
      const hip = node.parent?.parent
      if (hip && Array.isArray(points) && points.length > 0 && points.every(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))) {
        this.groundFeet.push({ foot: node, hip, points: points.map(p => new THREE.Vector3(...p as [number, number, number])) })
      }
    }
    for (const hip of this.nodes.filter(node => node.mode === 'runLeg')) {
      const knee = this.nodes.find(node => node.node.name === hip.knee)
      const ankle = this.nodes.find(node => node.node.name === hip.ankle)
      if (knee && ankle) this.runLegs.push({ hip, knee, ankle })
    }
    this.groundFrame = this.groundFeet[0]?.hip.parent ?? null
    if (this.groundFrame) this.groundHeight = this.lowestFoot()
    this.grabSocket = root.getObjectByName('GrabSocket')
    const waist = root.getObjectByName('Waist'), shoulder = root.getObjectByName('R_Shoulder')
    const elbow = root.getObjectByName('R_Elbow'), socket = root.getObjectByName('R_StrikeSocket')
    let ancestor: THREE.Object3D | null | undefined = socket
    while (ancestor && ancestor !== elbow) ancestor = ancestor.parent
    this.strikeRig = waist && shoulder?.parent === waist && elbow?.parent === shoulder && socket && ancestor === elbow
      ? { waist, shoulder, elbow, socket, elbowNeutral: elbow.quaternion.clone() } : null
    if (this.grabSocket) for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
      const shoulder = this.nodes.find(entry => entry.node.name === side + '_Shoulder')
      const elbow = this.nodes.find(entry => entry.node.name === side + '_Elbow')
      const hand = root.getObjectByName(side + '_Hand')
      if (shoulder && elbow && hand) this.reachArms.push({ shoulder, elbow, hand, side: sign })
    }
  }

  setReach(target: TransformInput['modelReach']): void {
    this.reachActive = !!target
    if (target) {
      this.reachTarget.set(...target.position)
      this.reachBend = THREE.MathUtils.clamp(target.bend ?? 1, 0, 1)
    }
  }

  /** Weight is supplied by the animation timeline. The target is in world coordinates. */
  setStrike(target: TransformInput['modelStrike']): void {
    this.strikeWeight = target && Number.isFinite(target.weight) && target.position.every(Number.isFinite)
      ? THREE.MathUtils.clamp(target.weight, 0, 1) : 0
    if (target && this.strikeWeight) this.strikeTarget.set(...target.position)
    if (this.footPlant instanceof HumanoidFootPlant) {
      this.footPlant.setStrikeCrouch(this.strikeWeight ? this.strikeTarget : null, this.strikeWeight)
    }
  }

  private restoreStrike(): void {
    for (const { node, rotation } of this.strikeBase) node.quaternion.copy(rotation)
    this.strikeBase = []
  }

  /** Solve the authored two-link arm to the fist surface, after the gait pose. */
  private poseStrike(): void {
    if (!this.strikeRig || this.strikeWeight <= 0) return
    const { waist, shoulder, elbow, socket, elbowNeutral } = this.strikeRig
    const weight = this.strikeWeight
    this.strikeBase = [waist, shoulder, elbow].map(node => ({ node, rotation: node.quaternion.clone() }))
    const shoulderRest = shoulder.quaternion.clone(), elbowRest = elbow.quaternion.clone()
    const waistRest = waist.quaternion.clone()
    // The model faces local +Z. Lean around the waist before solving the arm.
    // Start from the gait pose, excluding any legacy strike joint offsets.
    waist.quaternion.copy(this.strikeWaistNeutral)
    const targetInWaist = waist.worldToLocal(this.strikeTarget.clone())
    const aimAngle = Math.atan2(targetInWaist.z, targetInWaist.y)
    const shoulderAngle = Math.atan2(shoulder.position.z, shoulder.position.y)
    const lean = THREE.MathUtils.clamp(aimAngle - shoulderAngle, 0, 1.4)
    const waistGoal = this.strikeWaistNeutral.clone()
      .multiply(new THREE.Quaternion().setFromAxisAngle(this.bodyPitchAxis, lean))
    waist.quaternion.copy(waistRest).slerp(waistGoal, weight)

    const target = waist.worldToLocal(this.strikeTarget.clone())
    const socketInElbow = elbow.worldToLocal(socket.getWorldPosition(new THREE.Vector3()))
    const upper = elbow.position.clone()
    const direction = target.sub(shoulder.position)
    const distance = direction.length()
    if (distance < 1e-8 || upper.lengthSq() < 1e-12 || socketInElbow.lengthSq() < 1e-12) return

    // The elbow's mechanical hinge rotates about its authored local X axis.
    // Solve the hinge angle from the requested shoulder-to-fist distance.
    const u = upper.clone().applyQuaternion(elbowNeutral.clone().invert())
    const v = socketInElbow
    const a = u.y * v.y + u.z * v.z
    const b = u.z * v.y - u.y * v.z
    const radius = Math.hypot(a, b)
    if (radius < 1e-10) return
    const c = (distance * distance - upper.lengthSq() - v.lengthSq()) * .5 - u.x * v.x
    const flex = THREE.MathUtils.clamp(Math.atan2(b, a) - Math.acos(THREE.MathUtils.clamp(c / radius, -1, 1)), -2.65, 0)
    const elbowGoal = elbowNeutral.clone()
      .multiply(new THREE.Quaternion().setFromAxisAngle(this.bodyPitchAxis, flex))

    // Rotate the shoulder so the bent arm points at the target, with the
    // elbow outward and down. This keeps the hinge on X without losing reach.
    const reach = v.clone().applyQuaternion(elbowGoal).add(upper)
    const basis = (axis: THREE.Vector3, bend: THREE.Vector3): THREE.Quaternion | null => {
      const x = axis.clone().normalize()
      const y = bend.clone().addScaledVector(x, -bend.dot(x))
      if (y.lengthSq() < 1e-12) {
        // A target along the preferred bend direction still needs a stable plane.
        const ax = Math.abs(x.x), ay = Math.abs(x.y), az = Math.abs(x.z)
        if (ax <= ay && ax <= az) y.set(1, 0, 0)
        else if (ay <= az) y.set(0, 1, 0)
        else y.set(0, 0, 1)
        y.addScaledVector(x, -y.dot(x))
      }
      y.normalize()
      const z = x.clone().cross(y).normalize()
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
    }
    const source = basis(reach, upper)
    const destination = basis(direction, new THREE.Vector3(-1, -.6, 0))
    if (!source || !destination) return
    const shoulderGoal = destination.multiply(source.invert())
    shoulder.quaternion.copy(shoulderRest).slerp(shoulderGoal, weight)
    elbow.quaternion.copy(elbowRest).slerp(elbowGoal, weight)
  }

  /** Drive one named joint away from its authored pose; dropping the request eases it back. */
  setJoint(target: TransformInput['modelJoint']): void {
    this.setJoints(target)
  }

  /** Drive named joints together, allowing a single joint request for existing models. */
  setJoints(target: TransformInput['modelJoint'], targets?: TransformInput['modelJoints']): void {
    for (const joint of this.joints.values()) {
      joint.targetYaw = 0
      joint.targetPitch = 0
    }
    for (const request of [...(target ? [target] : []), ...(targets ?? [])]) {
      let joint = this.joints.get(request.nodeName)
      if (!joint) {
        const node = this.root.getObjectByName(request.nodeName)
        if (!node) continue
        const motion = this.nodes.find(entry => entry.node === node)
        joint = {
          node, rest: (motion?.rest ?? node.quaternion).clone(), isMotionNode: !!motion,
          yaw: 0, pitch: 0, targetYaw: 0, targetPitch: 0,
        }
        this.joints.set(request.nodeName, joint)
      }
      joint.targetYaw = finiteNumber(request.yaw)
      joint.targetPitch = finiteNumber(request.pitch)
    }
  }

  /** Apply eased offsets on top of the authored or gait poses. */
  private poseJoint(dt: number, reprojectedOnly = false): void {
    const blend = 1 - Math.exp(-12 * dt)
    for (const joint of this.joints.values()) {
      if (reprojectedOnly && !this.footPlant?.controls(joint.node)) continue
      joint.yaw = THREE.MathUtils.lerp(joint.yaw, joint.targetYaw, blend)
      joint.pitch = THREE.MathUtils.lerp(joint.pitch, joint.targetPitch, blend)
      if (!joint.isMotionNode) joint.node.quaternion.copy(joint.rest)
      if (Math.abs(joint.yaw) + Math.abs(joint.pitch) >= 0.0002) {
        this.jointEuler.set(joint.pitch, joint.yaw, 0, 'YXZ')
        this.rotation.setFromEuler(this.jointEuler)
        joint.node.quaternion.multiply(this.rotation)
      }
    }
  }

  private lowestFoot(): number {
    if (!this.groundFrame) return 0
    let lowest = Infinity
    for (const { foot, points } of this.groundFeet) {
      foot.updateWorldMatrix(true, false)
      for (const point of points) {
        this.groundPoint.copy(point).applyMatrix4(foot.matrixWorld)
        this.groundFrame.worldToLocal(this.groundPoint)
        lowest = Math.min(lowest, this.groundPoint.y)
      }
    }
    return lowest
  }

  get enabled(): boolean {
    return this.nodes.length > 0
  }

  get usesFootPlant(): boolean {
    return this.footPlant !== null
  }

  /** Reproject contacts after the root is interpolated for display. */
  refreshFootPlant(): void {
    if (this.frozen) return
    this.restoreStrike()
    if (this.footPlant?.reproject()) {
      if (this.strikeRig && this.strikeWeight > 0) this.strikeWaistNeutral.copy(this.strikeRig.waist.quaternion)
      this.poseJoint(0, true)
    }
    this.poseStrike()
    this.speedLimits?.apply(false)
  }

  /** Aim a motion pivot at a world position, or smoothly return it to its gait pose. */
  setLookAt(target: TransformInput['modelLookAt']): void {
    this.looking = !!target
    if (!target) return
    this.lookNode = this.nodes.find(({ node }) => node.name === target.nodeName)
    if (!this.lookNode) {
      this.looking = false
      return
    }
    this.lookPosition.set(...target.position)
    this.lookYawOnly = target.yawOnly === true
    this.lookYawOffset = target.yawOffset ?? 0
  }

  /** Hold all joints at their authored pose while a model is dormant. */
  setFrozen(frozen: boolean): void {
    if (frozen && !this.frozen) {
      this.restoreStrike()
      this.footPlant?.reset()
      for (const motion of this.nodes) {
        motion.node.position.copy(motion.restPosition)
        motion.node.quaternion.copy(motion.rest)
      }
      this.looking = false
      this.lookNode = undefined
      this.lookYaw = 0
      this.lookPitch = 0
      this.movement = 0
      this.reachBlend = 0
      this.crouch = 0
      for (const joint of this.joints.values()) joint.node.quaternion.copy(joint.rest)
      this.joints.clear()
      this.speedLimits?.reset()
    }
    this.frozen = frozen
  }

  /** Advance the visual pose using horizontal world displacement from one physics step. */
  advance(position: THREE.Vector3, dt: number, groundQuery?: FootGroundQuery): void {
    if (!(dt > 0)) return
    this.restoreStrike()
    this.footPlant?.beginPhysicsStep()
    const dx = position.x - this.previousPosition.x
    const dz = position.z - this.previousPosition.z
    const step = Math.hypot(dx, dz)
    this.previousPosition.copy(position)
    if (this.frozen) return
    this.speedLimits?.begin(dt)
    // Ignore discontinuous moves such as reset or teleport.
    const speed = step > 2 ? 0 : step / dt
    const authoredUnitScale = this.coordinateSpace?.getWorldScale(this.worldScale).y || 1
    if (speed > 0.02) this.distance += step / Math.abs(authoredUnitScale)
    if (this.hasTracks) {
      this.forward.set(0, 0, -1).applyQuaternion(this.root.quaternion)
      const yaw = Math.atan2(-this.forward.x, -this.forward.z)
      const yawDelta = Math.atan2(Math.sin(yaw - this.previousYaw), Math.cos(yaw - this.previousYaw))
      this.previousYaw = yaw
      if (step <= 2) {
        this.signedDistance += (dx * this.forward.x + dz * this.forward.z) / Math.abs(authoredUnitScale)
        this.turn += yawDelta
      }
    }
    this.elapsed += dt
    this.movement = THREE.MathUtils.lerp(this.movement, THREE.MathUtils.clamp(speed / (0.6 * Math.abs(authoredUnitScale)), 0, 1), 1 - Math.exp(-12 * dt))
    if (this.reachArms.length === 2) {
      this.reachBlend = THREE.MathUtils.lerp(this.reachBlend, this.reachActive ? 1 : 0, 1 - Math.exp(-10 * dt))
      this.crouch = THREE.MathUtils.lerp(this.crouch, this.reachActive ? this.reachBend : 0, 1 - Math.exp(-8 * dt))
    }
    // Remove the previous frame's grounding correction before evaluating joints.
    for (const { hip } of this.groundFeet) {
      const motion = this.nodes.find(entry => entry.node === hip)
      if (motion) hip.position.copy(motion.restPosition)
    }
    for (const motion of this.nodes) {
      if (motion.mode === 'gaitBody') {
        const phase = (motion.run ? this.signedDistance : this.distance) * motion.cyclesPerMeter * Math.PI * 2 + motion.phase
        const step = Math.sin(phase)
        motion.node.position.copy(motion.restPosition)
        motion.node.position.x += motion.sway * step * this.movement
        // Both legs lift the body twice per full left/right gait cycle.
        if (motion.run) {
          motion.node.position.y += (-0.08 - motion.amplitude * Math.cos(phase * 2)) * this.movement - 0.24 * this.crouch
        } else motion.node.position.y -= motion.amplitude * step * step * this.movement
        this.rotation.setFromAxisAngle(motion.axis, motion.offset * step * this.movement)
        motion.node.quaternion.copy(motion.rest).multiply(this.rotation)
        if (motion.run) {
          this.rotation.setFromAxisAngle(this.bodyPitchAxis, 0.14 * this.movement + 0.80 * this.crouch)
          motion.node.quaternion.multiply(this.rotation)
        }
        continue
      }
      if (motion.mode === 'bob') {
        const phase = this.signedDistance * motion.cyclesPerMeter * Math.PI * 2 + motion.phase
        motion.node.position.copy(motion.restPosition)
        motion.node.position.y += motion.amplitude * (0.5 + 0.5 * Math.cos(phase)) * this.movement
        continue
      }
      if (motion.mode === 'belt' && motion.track) {
        const t = motion.track
        const length = 4 * t.halfLength + 2 * Math.PI * t.radius
        const requestedTravel = this.signedDistance - this.turn * t.x
        const travel = this.speedLimits?.drive(motion.node, requestedTravel, dt, t.radius) ?? requestedTravel
        sampleTrackPath(travel + t.phase * length, t.halfLength, t.radius, this.trackSample)
        motion.node.position.set(t.x, t.y + this.trackSample.x, t.z + this.trackSample.y)
        motion.node.quaternion.setFromAxisAngle(motion.axis, this.trackSample.z)
        continue
      }
      if (motion.mode === 'spin') {
        const requestedAngle = ((this.signedDistance - this.turn * motion.sideOffset) * motion.cyclesPerMeter + this.elapsed * motion.cyclesPerSecond) * Math.PI * 2
        const angle = this.speedLimits?.drive(motion.node, requestedAngle, dt) ?? requestedAngle
        this.rotation.setFromAxisAngle(motion.axis, angle)
        motion.node.quaternion.copy(motion.rest).multiply(this.rotation)
        continue
      }
      const walkPhase = this.distance * motion.cyclesPerMeter * Math.PI * 2 + motion.phase
      const idlePhase = this.elapsed * motion.idleHz * Math.PI * 2 + motion.phase
      const angle = this.movement * (motion.offset + motion.amplitude * Math.sin(walkPhase)) +
        (1 - this.movement) * motion.idleAmplitude * Math.sin(idlePhase)
      this.rotation.setFromAxisAngle(motion.axis, angle)
      motion.node.quaternion.copy(motion.rest).multiply(this.rotation)
    }
    for (const leg of this.runLegs) this.poseRunLeg(leg)
    if (this.groundFrame && this.groundFeet.length) {
      const correction = this.groundHeight - this.lowestFoot()
      // A runner can have a brief aerial phase. Ground only during a stance,
      // and prevent sinking beneath the authored sole plane on every frame.
      const airborne = this.runLegs.length === 2 && this.movement > 0.7 && this.runLegs.every(({ hip }) => this.runPhase(hip) >= 0.46)
      const offset = airborne ? Math.max(0, correction) : correction
      for (const { hip } of this.groundFeet) hip.position.y += offset
      const body = this.nodes.find(({ node, mode }) => node.parent === this.groundFrame && mode === 'gaitBody')
      if (body) body.node.position.y += offset
    }
    this.footPlant?.advance(position, dt, this.reachActive || this.reachBlend > 0.02 ? undefined : groundQuery)
    if (this.strikeRig && this.strikeWeight > 0) this.strikeWaistNeutral.copy(this.strikeRig.waist.quaternion)
    this.poseJoint(dt)
    this.poseReach()
    this.poseStrike()
    if (this.lookNode) {
      const { node, rest } = this.lookNode
      let yaw = 0
      let pitch = 0
      if (this.looking && node.parent) {
        this.lookDirection.copy(this.lookPosition)
        node.parent.worldToLocal(this.lookDirection)
        this.lookDirection.sub(node.position).applyQuaternion(this.inverseRest.copy(rest).invert())
        yaw = Math.atan2(this.lookDirection.x, this.lookDirection.z) + this.lookYawOffset
        pitch = this.lookYawOnly ? 0 : -Math.atan2(this.lookDirection.y, Math.hypot(this.lookDirection.x, this.lookDirection.z))
      }
      const blend = this.looking ? 1 : 1 - Math.exp(-7 * dt)
      this.lookYaw = THREE.MathUtils.lerp(this.lookYaw, yaw, blend)
      this.lookPitch = THREE.MathUtils.lerp(this.lookPitch, pitch, blend)
      this.lookEuler.set(this.lookPitch, this.lookYaw, 0, 'YXZ')
      this.rotation.setFromEuler(this.lookEuler)
      if (this.looking) node.quaternion.copy(rest).multiply(this.rotation)
      else node.quaternion.multiply(this.rotation)
      if (!this.looking && Math.abs(this.lookYaw) + Math.abs(this.lookPitch) < 0.001) this.lookNode = undefined
    }
    this.speedLimits?.apply(true)
  }

  private poseReach(): void {
    if (!this.grabSocket || this.reachArms.length !== 2) return
    // Keep the last commanded pose relative to the actor while releasing it,
    // so the arms return to their running swing without being dragged backwards.
    if (this.reachActive) this.root.worldToLocal(this.releaseTarget.copy(this.reachTarget))
    else this.root.localToWorld(this.reachTarget.copy(this.releaseTarget))
    const body = this.nodes.find(entry => entry.mode === 'gaitBody' && !entry.run)
    if (body && this.crouch > 0.001) {
      this.rotation.setFromAxisAngle(this.bodyPitchAxis, 0.95 * this.crouch)
      body.node.quaternion.multiply(this.rotation)
      body.node.position.y -= 0.24 * this.crouch
    }
    if (this.reachBlend > 0.001) for (const { shoulder, elbow, hand, side } of this.reachArms) {
      const parent = shoulder.node.parent
      if (!parent) continue
      const target = parent.worldToLocal(this.reachTarget.clone())
      target.x += side * 0.18
      target.sub(shoulder.node.position)
      const upper = elbow.restPosition.clone()
      const lower = hand.position.clone()
      const a = upper.length(), b = lower.length()
      if (a < 0.001 || b < 0.001 || target.lengthSq() < 0.000001) continue
      const distance = THREE.MathUtils.clamp(target.length(), Math.abs(a - b) + 0.001, a + b - 0.001)
      const direction = target.normalize()
      // Elbows stay outside the torso and drop beneath the hands under load.
      const pole = new THREE.Vector3(side, -0.75, -0.25)
      pole.addScaledVector(direction, -pole.dot(direction))
      if (pole.lengthSq() < 0.000001) pole.set(0, -direction.z, direction.y)
      pole.normalize()
      const along = (a * a + distance * distance - b * b) / (2 * distance)
      const upperDir = direction.clone().multiplyScalar(along)
        .addScaledVector(pole, Math.sqrt(Math.max(0, a * a - along * along))).normalize()
      const lowerDir = direction.clone().multiplyScalar(distance).addScaledVector(upperDir, -a).normalize()
      const shoulderPose = new THREE.Quaternion().setFromUnitVectors(upper.normalize().applyQuaternion(shoulder.rest), upperDir).multiply(shoulder.rest)
      const elbowPose = new THREE.Quaternion().setFromUnitVectors(lower.normalize().applyQuaternion(elbow.rest), lowerDir.applyQuaternion(shoulderPose.clone().invert())).multiply(elbow.rest)
      shoulder.node.quaternion.slerp(shoulderPose, this.reachBlend)
      elbow.node.quaternion.slerp(elbowPose, this.reachBlend)
    }
    const midpoint = new THREE.Vector3()
    for (const { hand } of this.reachArms) midpoint.add(hand.getWorldPosition(new THREE.Vector3()))
    midpoint.multiplyScalar(0.5)
    this.grabSocket.parent?.worldToLocal(midpoint)
    this.grabSocket.position.copy(midpoint)
  }

  private runPhase(hip: MotionNode): number {
    const cycles = this.signedDistance * hip.cyclesPerMeter + hip.phase / (2 * Math.PI)
    return ((cycles % 1) + 1) % 1
  }

  /** Two-link sagittal IK. Stance matches ground travel and recovery clears the surface. */
  private poseRunLeg({ hip, knee, ankle }: { hip: MotionNode; knee: MotionNode; ankle: MotionNode }): void {
    const phase = this.runPhase(hip)
    const stance = 0.46
    const stride = 1 / Math.max(0.01, hip.cyclesPerMeter)
    const halfStep = stride * stance / 2
    let z: number
    let lift = 0
    let pitch = 0
    if (phase < stance) {
      // Moving backwards relative to the pelvis at exactly the actor's speed.
      z = halfStep - stride * phase
    } else {
      const t = (phase - stance) / (1 - stance)
      const ease = t * t * (3 - 2 * t)
      // Match the stance velocity at toe-off and touchdown, rather than
      // stopping the foot abruptly at the ends of the recovery arc.
      z = halfStep * (2 * ease - 1) - stride * (1 - stance) * t * (1 - t) * (1 - 2 * t)
      lift = 0.34 * Math.sin(Math.PI * t) ** 2
      pitch = 0.28 * Math.sin(2 * Math.PI * t) * Math.sin(Math.PI * t)
    }
    const blend = this.movement
    const upper = knee.restPosition
    const lower = ankle.restPosition
    const a = Math.hypot(upper.y, upper.z)
    const b = Math.hypot(lower.y, lower.z)
    if (a < 0.001 || b < 0.001) return
    // Keep the same authored ground plane in a squat or at zero travel.
    const pelvisDrop = 0.08 * blend + 0.24 * this.crouch
    hip.node.position.copy(hip.restPosition)
    hip.node.position.y -= pelvisDrop
    const down = Math.max(0.01, -upper.y - lower.y - pelvisDrop - lift * blend)
    const forward = upper.z + lower.z + z * blend
    const d = THREE.MathUtils.clamp(Math.hypot(down, forward), Math.abs(a - b) + 0.00001, a + b - 0.00001)
    const clampCos = (v: number) => THREE.MathUtils.clamp(v, -1, 1)
    const aim = Math.atan2(forward, down)
    const thigh = aim + Math.acos(clampCos((d * d + a * a - b * b) / (2 * d * a)))
    const shin = aim - Math.acos(clampCos((d * d + b * b - a * a) / (2 * d * b)))
    const hipAngle = Math.atan2(upper.z, -upper.y) - thigh
    const kneeAngle = Math.atan2(lower.z, -lower.y) - shin - hipAngle
    const ankleAngle = -hipAngle - kneeAngle + pitch * blend
    const strength = Math.min(1, Math.max(blend * 5, this.crouch * 5))
    for (const [node, angle] of [[hip, hipAngle], [knee, kneeAngle], [ankle, ankleAngle]] as const) {
      this.rotation.setFromAxisAngle(node.axis, angle * strength)
      node.node.quaternion.copy(node.rest).multiply(this.rotation)
    }
  }
}
