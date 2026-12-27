import * as THREE from 'three'

const DEG = Math.PI / 180
const ROLES = ['neck', 'head', 'leftEye', 'rightEye', 'leftUpperLid', 'rightUpperLid', 'leftLowerLid', 'rightLowerLid'] as const
type Role = typeof ROLES[number]

export interface AttentionActor {
  id: string
  position: THREE.Vector3
}

type BonePose = { node: THREE.Object3D; base: THREE.Quaternion }

function seedFromId(id: string): number {
  let hash = 2166136261
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619)
  return hash >>> 0
}

function approach(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt))
}

/** Additive, rig-local face motion. The mixer owns the base pose of every tagged node. */
export class CharacterAttention {
  private readonly poses = new Map<Role, BonePose>()
  private readonly target = new THREE.Vector3()
  private readonly local = new THREE.Vector3()
  private readonly origin = new THREE.Vector3()
  private readonly eyeOrigin = new THREE.Vector3()
  private readonly eyeScratch = new THREE.Vector3()
  private readonly localOrigin = new THREE.Vector3()
  private readonly forward = new THREE.Vector3()
  private readonly offset = new THREE.Vector3()
  private readonly yawQ = new THREE.Quaternion()
  private readonly pitchQ = new THREE.Quaternion()
  private readonly axisY = new THREE.Vector3(0, 1, 0)
  private readonly axisX = new THREE.Vector3(1, 0, 0)
  private readonly axisSign: number
  private targetId: string | null = null
  private hasTarget = false
  private hold = 0
  private headYaw = 0
  private headPitch = 0
  private eyeYaw = 0
  private eyePitch = 0
  private microYaw = 0
  private microPitch = 0
  private microTimer = 0
  private blinkTimer = 0
  private blinkElapsed = -1
  private cameraTimer = 0
  private cameraGlance = 0
  private randomState: number
  private speed = 0

  static create(root: THREE.Object3D, id: string): CharacterAttention | null {
    const nodes = new Map<Role, THREE.Object3D>()
    let axisRoot = root
    root.traverse((node) => {
      if (node.userData.characterRig?.forwardAxis) axisRoot = node
      const role = node.userData.characterRole as Role | undefined
      if (role && ROLES.includes(role) && !nodes.has(role)) nodes.set(role, node)
    })
    return nodes.has('head') ? new CharacterAttention(axisRoot, nodes, id) : null
  }

  private constructor(private readonly root: THREE.Object3D, nodes: Map<Role, THREE.Object3D>, id: string) {
    this.axisSign = root.userData.characterRig?.forwardAxis === '-Z' ? -1 : 1
    for (const [role, node] of nodes) this.poses.set(role, { node, base: node.quaternion.clone() })
    this.randomState = seedFromId(id)
    this.blinkTimer = 3 + this.random() * 3
    this.microTimer = 0.65 + this.random() * 1.15
    this.cameraTimer = 2 + this.random() * 2
  }

  private random(): number {
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0
    return this.randomState / 4294967296
  }

  /** Restore before the mixer advances, including nodes with no authored animation track. */
  restoreBase(): void {
    for (const { node, base } of this.poses.values()) node.quaternion.copy(base)
  }

  /** Capture the mixer's current pose before adding any attention offsets. */
  captureBase(): void {
    for (const { node, base } of this.poses.values()) base.copy(node.quaternion)
  }

  focusPosition(out: THREE.Vector3): THREE.Vector3 {
    const left = this.poses.get('leftEye')
    const right = this.poses.get('rightEye')
    if (left && right) {
      left.node.getWorldPosition(out)
      return out.add(right.node.getWorldPosition(this.eyeScratch)).multiplyScalar(0.5)
    }
    return this.poses.get('head')!.node.getWorldPosition(out)
  }

  /** Target direction in the head's authored frame, measured from the eyes. */
  private targetInHeadSpace(head: THREE.Object3D): THREE.Vector3 {
    this.focusPosition(this.eyeOrigin)
    this.localOrigin.copy(this.eyeOrigin)
    head.worldToLocal(this.localOrigin)
    this.local.copy(this.target)
    head.worldToLocal(this.local)
    return this.local.sub(this.localOrigin)
  }

  /** Update the desired target from the current visible actor positions and camera. */
  setContext(
    actors: readonly AttentionActor[], cameraPosition: THREE.Vector3, selfId: string,
    canSee?: (from: THREE.Vector3, to: THREE.Vector3, targetId: string) => boolean,
  ): void {
    this.focusPosition(this.origin)
    this.root.updateWorldMatrix(true, false)
    this.forward.set(0, 0, this.axisSign).transformDirection(this.root.matrixWorld)
    // Project the forward cone onto the ground plane.
    this.forward.y = 0
    if (this.forward.lengthSq() < 1e-10) { this.targetId = null; this.hasTarget = false; return }
    this.forward.normalize()
    let nearest: AttentionActor | undefined
    let nearestDistance = Infinity
    let current: AttentionActor | undefined
    let currentDistance = Infinity
    const inCone = (position: THREE.Vector3, range: number): number => {
      this.offset.copy(position).sub(this.origin)
      const distance = this.offset.length()
      if (distance < 1e-4 || distance > range) return Infinity
      this.offset.y = 0
      const horizontal = this.offset.length()
      if (horizontal < 1e-4 || this.offset.dot(this.forward) / horizontal < Math.cos(65 * DEG)) return Infinity
      return distance
    }
    for (const actor of actors) {
      if (actor.id === selfId) continue
      const distance = inCone(actor.position, 6)
      if (!Number.isFinite(distance) || (canSee && !canSee(this.origin, actor.position, actor.id))) continue
      if (distance < nearestDistance) { nearest = actor; nearestDistance = distance }
      if (actor.id === this.targetId && distance < Infinity) { current = actor; currentDistance = distance }
    }
    // Hold a valid target briefly. A much closer actor can still take priority.
    let chosen = current && (this.hold > 0 || nearestDistance >= currentDistance * 0.75) ? current : nearest
    if (!chosen && this.speed < 0.15 && this.cameraGlance > 0 && inCone(cameraPosition, 5) < Infinity) {
      chosen = { id: '\u0000camera', position: cameraPosition }
    }
    if (!chosen) {
      this.targetId = null
      this.hasTarget = false
      this.hold = 0
      return
    }
    if (chosen.id !== this.targetId) this.hold = 1.2
    this.targetId = chosen.id
    this.target.copy(chosen.position)
    this.hasTarget = true
  }

  /** Apply offsets after the mixer. Call restoreBase and captureBase around mixer.update. */
  advance(dt: number, speed: number): void {
    if (!(dt > 0) || !Number.isFinite(dt)) return
    this.speed = speed
    this.hold = Math.max(0, this.hold - dt)
    this.microTimer -= dt
    while (this.microTimer <= 0) {
      this.microYaw = (this.random() * 2 - 1) * 1.2 * DEG
      this.microPitch = (this.random() * 2 - 1) * 0.7 * DEG
      this.microTimer += 0.65 + this.random() * 1.15
    }
    if (this.cameraGlance > 0) {
      this.cameraGlance -= dt
      if (this.cameraGlance <= 0) this.cameraTimer = 2 + this.random() * 2 + this.cameraGlance
    } else {
      this.cameraTimer -= dt
      if (this.cameraTimer <= 0) this.cameraGlance = 1 + this.random() + this.cameraTimer
    }
    const head = this.poses.get('head')!
    if (this.hasTarget) this.targetInHeadSpace(head.node)
    const yaw = this.hasTarget ? Math.atan2(this.axisSign * this.local.x, this.axisSign * this.local.z) : 0
    const pitch = this.hasTarget ? -this.axisSign * Math.atan2(this.local.y, Math.hypot(this.local.x, this.local.z)) : 0
    const attenuation = 1 - 0.85 * THREE.MathUtils.smoothstep(speed, 1, 4)
    this.headYaw = approach(this.headYaw, THREE.MathUtils.clamp(yaw * 0.7, -25 * DEG, 25 * DEG) * attenuation, 3.5, dt)
    this.headPitch = approach(this.headPitch, THREE.MathUtils.clamp(pitch * 0.7, -12 * DEG, 12 * DEG) * attenuation, 3.5, dt)
    const neck = this.poses.get('neck')
    if (neck) this.applyLook(neck, this.headYaw * 0.2, this.headPitch * 0.2)
    this.applyLook(head, this.headYaw * (neck ? 0.8 : 1), this.headPitch * (neck ? 0.8 : 1))

    // Eyes lead the slower head and track the remaining local angle.
    if (this.hasTarget) this.targetInHeadSpace(head.node)
    const eyeYaw = ((this.hasTarget ? Math.atan2(this.axisSign * this.local.x, this.axisSign * this.local.z) : 0) + this.microYaw) * attenuation
    const eyePitch = ((this.hasTarget ? -this.axisSign * Math.atan2(this.local.y, Math.hypot(this.local.x, this.local.z)) : 0) + this.microPitch) * attenuation
    this.eyeYaw = approach(this.eyeYaw, THREE.MathUtils.clamp(eyeYaw, -15 * DEG, 15 * DEG), 12, dt)
    this.eyePitch = approach(this.eyePitch, THREE.MathUtils.clamp(eyePitch, -10 * DEG, 10 * DEG), 12, dt)
    for (const role of ['leftEye', 'rightEye'] as const) {
      const eye = this.poses.get(role)
      if (eye) this.applyLook(eye, this.eyeYaw, this.eyePitch)
    }

    let closure = 0
    if (this.blinkElapsed >= 0) this.blinkElapsed += dt
    else {
      this.blinkTimer -= dt
      if (this.blinkTimer <= 0) this.blinkElapsed = -this.blinkTimer
    }
    if (this.blinkElapsed >= 0) {
      const t = this.blinkElapsed / 0.16
      if (t >= 1) { this.blinkElapsed = -1; this.blinkTimer = 3 + this.random() * 3 - (t - 1) * 0.16 }
      else closure = t < 0.4 ? THREE.MathUtils.smoothstep(t / 0.4, 0, 1)
        : t < 0.55 ? 1 : 1 - THREE.MathUtils.smoothstep((t - 0.55) / 0.45, 0, 1)
    }
    for (const role of ['leftUpperLid', 'rightUpperLid', 'leftLowerLid', 'rightLowerLid'] as const) {
      const lid = this.poses.get(role)
      if (!lid) continue
      const angle = lid.node.userData.blinkClosedAngle
      if (typeof angle !== 'number' || !Number.isFinite(angle)) continue
      this.pitchQ.setFromAxisAngle(this.axisX, angle * closure)
      lid.node.quaternion.copy(lid.base).multiply(this.pitchQ)
    }
  }

  private applyLook(pose: BonePose, yaw: number, pitch: number): void {
    this.yawQ.setFromAxisAngle(this.axisY, yaw)
    this.pitchQ.setFromAxisAngle(this.axisX, pitch)
    pose.node.quaternion.copy(pose.base).multiply(this.yawQ).multiply(this.pitchQ)
  }
}
