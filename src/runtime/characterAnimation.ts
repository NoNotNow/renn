import * as THREE from 'three'
import { CharacterAttention, type AttentionActor } from './characterAttention'
import { CharacterBraking } from './characterBraking'
import { advanceGaitPhase, wrapGaitPhase } from './explorerGaitMath'
import { solveTwoBoneContact } from './twoBoneContact'
import explorerGaitProfile from './explorerGaitProfile.json'
import { ExplorerFootPlant, type FootGroundQuery } from './explorerFootPlant'
import { ExplorerBodyMotion } from './explorerBodyMotion'
import { ExplorerVerticalMotion } from './explorerVerticalMotion'
import type { CharacterMotionState } from '@/physics/rapierPhysics'
import type { SnapshotCharacterGetUp } from '@/gameTester/snapshot'

type CharacterClips = { root: THREE.Object3D; clips: readonly THREE.AnimationClip[] }
export type VehicleClip = 'EnterVehicle' | 'SeatedDrive' | 'ExitVehicle'
const vehicleNames: readonly string[] = ['EnterVehicle', 'SeatedDrive', 'ExitVehicle']

// AnimationClip instances are shared by the asset loader. Mixers and skeletons are per entity.
const modelClips = new WeakMap<THREE.Object3D, CharacterClips>()

export function registerCharacterClips(
  entityMesh: THREE.Object3D,
  modelRoot: THREE.Object3D,
  clips: readonly THREE.AnimationClip[],
): void {
  if (clips.length) modelClips.set(entityMesh, { root: modelRoot, clips })
}

/** Plays an authored locomotion clip in proportion to actual horizontal displacement. */
export class CharacterAnimation {
  private readonly mixer: THREE.AnimationMixer
  private readonly walk?: THREE.AnimationAction
  private readonly run?: THREE.AnimationAction
  private readonly fastRun?: THREE.AnimationAction
  private readonly idle?: THREE.AnimationAction
  private readonly getUp?: THREE.AnimationAction
  private getUpState: 'waiting' | 'playing' | 'done' = 'done'
  private suspendedGetUp: SnapshotCharacterGetUp | null = null
  private readonly previous: THREE.Vector3
  private readonly walkReferenceSpeed: number
  private readonly braking: CharacterBraking | null
  private readonly footPlant: ExplorerFootPlant | null
  private readonly bodyMotion: ExplorerBodyMotion | null
  private readonly verticalMotion: ExplorerVerticalMotion | null
  private readonly gaitStride: number
  private readonly runStride: number
  private readonly fastRunStride: number
  private gaitRunBlend = 0
  private gaitFastBlend = 0
  private gaitPhase = 0
  private readonly gaitForward = new THREE.Vector3()
  private readonly gaitScale = new THREE.Vector3()
  private readonly gaitRotation = new THREE.Quaternion()
  private previousHeading = 0
  private gaitSpace: THREE.Object3D | null = null

  static create(entityMesh: THREE.Object3D, taggedOnly = false): CharacterAnimation | null {
    // A tagged rig may have no animation clips. Imported models sit below the
    // entity's collider mesh, including its authored model transform.
    const data = modelClips.get(entityMesh) ?? (entityMesh.userData.usesModel
      ? { root: entityMesh.children[0] ?? entityMesh, clips: [] }
      : null)
    if (!data) return null
    const attention = CharacterAttention.create(data.root, entityMesh.name || data.root.name || 'character')
    if (taggedOnly && !attention) return null
    const getUp = data.clips.find((clip) => /get[\s_-]*up/i.test(clip.name))
    const idle = data.clips.find((clip) => clip !== getUp && /idle|stand|rest/i.test(clip.name))
    const walk = data.clips.find((clip) => clip !== getUp && /walk|locomot|move/i.test(clip.name)) ??
      data.clips.find((clip) => clip !== idle && clip !== getUp && !vehicleNames.includes(clip.name) && !/run|sprint/i.test(clip.name))
    if (!walk && !attention && !getUp) return null
    const fastRun = data.clips.find(clip => clip.name === 'RunFast')
    const run = data.clips.find((clip) => clip !== walk && clip !== fastRun && /run|sprint/i.test(clip.name))
    return new CharacterAnimation(entityMesh, data.root, walk, idle, run, attention, getUp,
      data.clips.filter(clip => vehicleNames.includes(clip.name)), fastRun)
  }

  private constructor(
    entityMesh: THREE.Object3D,
    private readonly root: THREE.Object3D,
    walk?: THREE.AnimationClip,
    idle?: THREE.AnimationClip,
    run?: THREE.AnimationClip,
    private readonly attention: CharacterAttention | null = null,
    getUp?: THREE.AnimationClip,
    vehicleClips: readonly THREE.AnimationClip[] = [],
    fastRun?: THREE.AnimationClip,
  ) {
    let referenceSpeed = 1.5
    let gaitStride = 0
    let runStride = 0
    let fastRunStride = 0
    root.traverse((node) => {
      const value = node.userData.characterRig?.walkReferenceSpeed
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) referenceSpeed = value
      const rig = node.userData.characterRig
      if (rig?.explorerGait === true && Number.isFinite(rig.strideLength) && rig.strideLength > 0) {
        gaitStride = rig.strideLength
        this.gaitSpace = node
        if (Number.isFinite(rig.runStrideLength) && rig.runStrideLength > 0) runStride = rig.runStrideLength
        if (Number.isFinite(rig.fastRunStrideLength) && rig.fastRunStrideLength > 0) fastRunStride = rig.fastRunStrideLength
      }
    })
    this.walkReferenceSpeed = referenceSpeed
    this.gaitStride = gaitStride
    this.runStride = runStride
    this.fastRunStride = fastRunStride
    this.footPlant = gaitStride && walk ? ExplorerFootPlant.create(root) : null
    this.bodyMotion = gaitStride && walk ? ExplorerBodyMotion.create(root) : null
    this.verticalMotion = gaitStride && walk ? ExplorerVerticalMotion.create(root) : null
    this.braking = CharacterBraking.create(root)
    this.previous = entityMesh.position.clone()
    this.previousHeading = this.readGaitHeading()
    this.mixer = new THREE.AnimationMixer(root)
    for (const clip of vehicleClips) {
      const action = this.mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1)
      action.clampWhenFinished = true
      this.vehicleActions.set(clip.name as VehicleClip, action)
    }
    this.walk = walk ? this.mixer.clipAction(walk).play() : undefined
    this.run = run ? this.mixer.clipAction(run).setEffectiveWeight(0).play() : undefined
    this.fastRun = fastRun && fastRunStride ? this.mixer.clipAction(fastRun).setEffectiveWeight(0).play() : undefined
    this.idle = idle ? this.mixer.clipAction(idle).play() : undefined
    if (this.idle) {
      this.walk?.setEffectiveWeight(0)
      this.idle.setEffectiveWeight(1)
    } else {
      if (this.walk) this.walk.paused = true
    }
    if (getUp) {
      this.getUp = this.mixer.clipAction(getUp).setLoop(THREE.LoopOnce, 1)
      this.getUp.clampWhenFinished = true
      this.getUp.play()
      this.getUpState = 'waiting'
      this.getUp.paused = true
      this.walk?.setEffectiveWeight(0)
      this.idle?.setEffectiveWeight(0)
      this.mixer.update(0)
      this.braking?.captureBase()
      this.attention?.captureBase()
    }
  }

  private readonly vehicleActions = new Map<VehicleClip, THREE.AnimationAction>()
  private vehicleActive: THREE.AnimationAction | null = null
  private readonly contactBase = new Map<THREE.Object3D, THREE.Quaternion>()

  private readGaitHeading(): number {
    const space = this.gaitSpace ?? this.root
    space.getWorldQuaternion(this.gaitRotation)
    this.gaitForward.set(0, 0, 1).applyQuaternion(this.gaitRotation)
    return Math.atan2(this.gaitForward.x, this.gaitForward.z)
  }

  private restoreContacts(): void {
    for (const [bone, rotation] of this.contactBase) bone.quaternion.copy(rotation)
    this.contactBase.clear()
  }

  /** Aim the authored two-bone arm at a moving world-space grip. */
  reachVehicleHandle(target: THREE.Vector3, weight: number): void {
    if (!(weight > 0) || !this.vehicleActive) return
    const upper = this.root.getObjectByName('Explorer_L_Arm')
    const lower = this.root.getObjectByName('Explorer_L_Forearm')
    const hand = this.root.getObjectByName('Explorer_L_Hand')
    if (!upper || !lower || !hand) return
    const worldPos = (bone: THREE.Object3D) => bone.getWorldPosition(new THREE.Vector3())
    const worldQ = (bone: THREE.Object3D) => bone.getWorldQuaternion(new THREE.Quaternion())
    const aim = (bone: THREE.Object3D, child: THREE.Object3D, destination: THREE.Vector3) => {
      const start = worldPos(bone)
      const current = worldPos(child).sub(start).normalize()
      const desired = destination.clone().sub(start).normalize()
      const delta = new THREE.Quaternion().setFromUnitVectors(current, desired)
      const result = delta.multiply(worldQ(bone))
      if (bone.parent) result.premultiply(worldQ(bone.parent).invert())
      const base = bone.quaternion.clone()
      this.contactBase.set(bone, base)
      bone.quaternion.copy(base).slerp(result, THREE.MathUtils.clamp(weight, 0, 1))
      bone.updateWorldMatrix(false, true)
    }
    const start = worldPos(upper), elbow = worldPos(lower), wrist = worldPos(hand)
    const a = start.distanceTo(elbow), b = elbow.distanceTo(wrist)
    if (start.distanceTo(target) < 1e-5 || a < 1e-5 || b < 1e-5) return
    const solution = solveTwoBoneContact(start, target, elbow.clone().sub(start), a, b)
    if (!solution) return
    aim(upper, lower, solution.joint)
    aim(lower, hand, solution.end)
  }

  /** Sample an authored vehicle clip at an externally controlled normalized time. */
  setVehiclePose(clip: VehicleClip, progress: number): boolean {
    this.footPlant?.clear()
    this.verticalMotion?.reset()
    this.bodyMotion?.restoreBase()
    this.bodyMotion?.reset()
    this.previousHeading = this.readGaitHeading()
    this.restoreContacts()
    const action = this.vehicleActions.get(clip)
    if (!action || !Number.isFinite(progress)) return false
    this.attention?.restoreBase()
    this.braking?.restoreBase()
    if (this.vehicleActive !== action) {
      if (!this.vehicleActive) this.suspendedGetUp = this.captureGetUpState()
      this.vehicleActive?.stop()
      this.walk?.stop()
      this.run?.stop()
      this.fastRun?.stop()
      this.idle?.stop()
      this.getUp?.stop()
      action.reset().play()
      this.vehicleActive = action
    }
    action.paused = true
    action.time = THREE.MathUtils.clamp(progress, 0, 1) * action.getClip().duration
    this.mixer.update(0)
    return true
  }

  clearVehiclePose(): void {
    this.footPlant?.clear()
    this.verticalMotion?.reset()
    this.bodyMotion?.restoreBase()
    this.bodyMotion?.reset()
    this.previousHeading = this.readGaitHeading()
    this.gaitPhase = 0
    this.gaitRunBlend = 0
    this.gaitFastBlend = 0
    this.restoreContacts()
    if (!this.vehicleActive) return
    this.vehicleActive.stop()
    this.vehicleActive = null
    this.walk?.play()
    this.run?.play()
    this.fastRun?.play()
    this.idle?.play()
    const suspended = this.suspendedGetUp
    this.suspendedGetUp = null
    if (suspended) this.restoreGetUpState(suspended)
  }

  get hasAttention(): boolean { return this.attention !== null }

  /** Hold the opening pose until the player requests the get-up animation. */
  requestGetUp(): boolean {
    if (!this.getUp || this.vehicleActive || this.getUpState !== 'waiting') return false
    this.getUpState = 'playing'
    // Vehicle poses stop the action. Unpausing alone cannot restart a stopped action.
    this.getUp.reset().setEffectiveWeight(1).play()
    this.walk?.setEffectiveWeight(0)
    this.run?.setEffectiveWeight(0)
    this.fastRun?.setEffectiveWeight(0)
    this.idle?.setEffectiveWeight(0)
    return true
  }

  /** Capture the get-up action independently of the entity's physics pose. */
  captureGetUpState(): SnapshotCharacterGetUp | null {
    if (!this.getUp) return null
    if (this.vehicleActive) return this.suspendedGetUp && { ...this.suspendedGetUp }
    return {
      phase: this.getUpState,
      time: this.getUp.isScheduled() ? this.getUp.time : 0,
      weight: this.getUp.isScheduled() ? this.getUp.getEffectiveWeight() : 0,
    }
  }

  /** Restore a saved get-up phase, or stand upright for older saves without one. */
  restoreGetUpState(saved?: SnapshotCharacterGetUp): boolean {
    if (!this.getUp) return saved === undefined
    const state = saved ?? { phase: 'done', time: 0, weight: 0 }
    this.getUpState = state.phase
    if (this.vehicleActive) {
      this.suspendedGetUp = { ...state }
      return true
    }
    this.footPlant?.clear()
    this.verticalMotion?.reset()
    this.bodyMotion?.restoreBase()
    this.bodyMotion?.reset()
    this.attention?.restoreBase()
    this.braking?.restoreBase()
    this.restoreContacts()
    const weight = state.phase === 'done' ? state.weight : 1
    if (weight > 0) {
      this.getUp.reset().setEffectiveWeight(weight).play()
      this.getUp.time = Math.min(state.time, this.getUp.getClip().duration)
      this.getUp.paused = state.phase !== 'playing'
    } else {
      this.getUp.stop().setEffectiveWeight(0)
    }
    this.walk?.play().setEffectiveWeight(this.idle ? 0 : 1 - weight)
    this.run?.play().setEffectiveWeight(0)
    this.fastRun?.play().setEffectiveWeight(0)
    this.idle?.play().setEffectiveWeight(1 - weight)
    this.mixer.update(0)
    this.braking?.captureBase()
    this.attention?.captureBase()
    return true
  }

  get isGetUpLocked(): boolean { return this.getUpState !== 'done' }

  focusPosition(out: THREE.Vector3): THREE.Vector3 | null {
    return this.attention?.focusPosition(out) ?? null
  }

  setAttentionContext(
    actors: readonly AttentionActor[], cameraPosition: THREE.Vector3, selfId: string,
    canSee?: (from: THREE.Vector3, to: THREE.Vector3, targetId: string) => boolean,
  ): void {
    this.attention?.setContext(actors, cameraPosition, selfId, canSee)
  }

  /** Position must be the authoritative physics position, before render interpolation. */
  get usesFootPlant(): boolean { return this.footPlant !== null }

  /** Reproject contacts after the display root is interpolated between physics steps. */
  refreshFootPlant(): void {
    if (!this.footPlant || this.vehicleActive) return
    if (this.getUpState === 'done') {
      this.footPlant.reproject(wrapGaitPhase(this.gaitPhase), this.gaitWeight())
    } else {
      this.footPlant.reset()
    }
  }

  advance(position: THREE.Vector3, dt: number, groundQuery?: FootGroundQuery, posture?: CharacterMotionState | null): void {
    if (!(dt > 0) || !Number.isFinite(dt)) return
    if (this.vehicleActive) return
    this.footPlant?.reset()
    const distance = Math.hypot(position.x - this.previous.x, position.z - this.previous.z)
    let lateralSpeed = 0, forwardSpeed = 0, yawRate = 0
    const heading = this.footPlant ? this.readGaitHeading() : 0
    const headingChange = Math.atan2(Math.sin(heading - this.previousHeading), Math.cos(heading - this.previousHeading))
    const discontinuity = distance > 2 || dt > 0.25 || Math.abs(headingChange) > Math.PI / 2
    const speed = distance > 2 ? 0 : distance / dt
    const blend = 1 - Math.exp(-12 * dt)
    if (this.runStride && this.run) {
      const target = THREE.MathUtils.smoothstep(speed, explorerGaitProfile.runBlendStart, explorerGaitProfile.runBlendEnd)
      const gaitBlend = 1 - Math.exp(-5 * dt)
      this.gaitRunBlend = discontinuity ? 0 : THREE.MathUtils.lerp(this.gaitRunBlend, target, gaitBlend)
      const fastTarget = this.fastRun ? THREE.MathUtils.smoothstep(speed,
        explorerGaitProfile.runReferenceSpeed, explorerGaitProfile.fastRunReferenceSpeed) : 0
      this.gaitFastBlend = discontinuity ? 0 : THREE.MathUtils.lerp(this.gaitFastBlend, fastTarget, gaitBlend)
    }
    if (this.footPlant && this.walk) {
      if (discontinuity) {
        this.gaitPhase = 0
        this.footPlant.clear()
        this.verticalMotion?.reset()
        this.bodyMotion?.reset()
      } else {
        const midpoint = this.previousHeading + headingChange * 0.5
        const dx = (position.x - this.previous.x) / dt
        const dz = (position.z - this.previous.z) / dt
        lateralSpeed = dx * Math.cos(midpoint) - dz * Math.sin(midpoint)
        forwardSpeed = dx * Math.sin(midpoint) + dz * Math.cos(midpoint)
        yawRate = headingChange / dt
        const gaitSpace = this.gaitSpace ?? this.root
        gaitSpace.getWorldQuaternion(this.gaitRotation)
        this.gaitForward.set(0, 0, 1).applyQuaternion(this.gaitRotation)
        this.gaitForward.y = 0
        this.gaitForward.normalize()
        const signedDistance = (position.x - this.previous.x) * this.gaitForward.x + (position.z - this.previous.z) * this.gaitForward.z
        gaitSpace.getWorldScale(this.gaitScale)
        const runStride = THREE.MathUtils.lerp(this.runStride || this.gaitStride,
          this.fastRunStride || this.runStride || this.gaitStride, this.gaitFastBlend)
        const stride = THREE.MathUtils.lerp(this.gaitStride, runStride, this.gaitRunBlend)
        this.gaitPhase = advanceGaitPhase(this.gaitPhase, signedDistance, stride * Math.abs(this.gaitScale.z))
      }
      this.walk.time = wrapGaitPhase(this.gaitPhase) * this.walk.getClip().duration
      if (this.run) {
        this.run.paused = true
        this.run.time = wrapGaitPhase(this.gaitPhase) * this.run.getClip().duration
      }
      if (this.fastRun) {
        this.fastRun.paused = true
        this.fastRun.time = wrapGaitPhase(this.gaitPhase) * this.fastRun.getClip().duration
      }
    }
    this.previous.copy(position)
    this.previousHeading = heading
    // Resets and teleports should not produce a burst of walking.
    const moving = speed > 0.02
    if (this.walk) {
      this.walk.paused = !!this.footPlant || !moving
      this.walk.setEffectiveTimeScale(Math.min(2, speed / this.walkReferenceSpeed))
    }
    if (this.run) {
      this.run.paused = !!this.footPlant || !moving
      this.run.setEffectiveTimeScale(Math.min(2, speed / 4))
    }
    if (this.getUp && this.getUpState === 'playing' && this.getUp.paused) this.getUpState = 'done'
    let remainingWeight = 1
    if (this.getUp && (this.walk || this.idle)) {
      if (this.getUpState === 'done' && this.getUp.getEffectiveWeight() > 0) {
        const weight = this.getUp.getEffectiveWeight() * (1 - blend)
        this.getUp.setEffectiveWeight(weight < 0.0001 ? 0 : weight)
        if (weight < 0.0001) this.getUp.stop().setEffectiveWeight(0)
      }
      remainingWeight -= this.getUp.getEffectiveWeight()
    }
    if (this.idle || this.run || this.getUp) {
      const runStart = Math.max(2.5, this.walkReferenceSpeed * 1.3)
      const runEnd = Math.max(4, runStart + 0.75)
      if (this.runStride && this.run && this.walk) {
        const locomotionTarget = THREE.MathUtils.smoothstep(speed, 0, 0.45)
        const locomotion = Math.min(remainingWeight, THREE.MathUtils.lerp(
          this.gaitWeight(), locomotionTarget, 1 - Math.exp(-14 * dt)))
        this.walk.setEffectiveWeight(locomotion * (1 - this.gaitRunBlend))
        this.run.setEffectiveWeight(locomotion * this.gaitRunBlend * (1 - this.gaitFastBlend))
        this.fastRun?.setEffectiveWeight(locomotion * this.gaitRunBlend * this.gaitFastBlend)
        this.idle?.setEffectiveWeight(remainingWeight - locomotion)
      } else {
        const runTarget = this.run && moving
          ? THREE.MathUtils.smoothstep(speed, runStart, runEnd) : 0
        const walkTarget = moving ? 1 - runTarget : (this.idle ? 0 : 1)
        const walkWeight = this.walk ? THREE.MathUtils.lerp(this.walk.getEffectiveWeight(), walkTarget, blend) : 0
        const runWeight = THREE.MathUtils.lerp(this.run?.getEffectiveWeight() ?? 0, runTarget, blend)
        this.walk?.setEffectiveWeight(Math.min(walkWeight, remainingWeight))
        const availableIdleWeight = remainingWeight - (this.walk?.getEffectiveWeight() ?? 0)
        this.run?.setEffectiveWeight(Math.min(runWeight, availableIdleWeight))
        this.idle?.setEffectiveWeight(availableIdleWeight - (this.run?.getEffectiveWeight() ?? 0))
      }
    }
    this.verticalMotion?.restoreBase()
    this.bodyMotion?.restoreBase()
    this.attention?.restoreBase()
    this.braking?.restoreBase()
    this.mixer.update(dt)
    this.braking?.captureBase()
    if (distance > 2 || dt > 0.25) this.braking?.reset(speed)
    this.braking?.advance(speed, Math.min(dt, 0.25))
    this.bodyMotion?.captureBase()
    if (this.getUpState === 'done') this.bodyMotion?.advance({ lateralSpeed, forwardSpeed, yawRate }, Math.min(dt, 0.25))
    this.verticalMotion?.captureBase()
    if (this.getUpState === 'done') {
      const lateral = THREE.MathUtils.smoothstep(Math.abs(lateralSpeed), 0.05, 0.4) *
        THREE.MathUtils.smoothstep(Math.abs(lateralSpeed) / Math.max(0.01, Math.abs(forwardSpeed)), 0.85, 1.5) *
        THREE.MathUtils.lerp(0.65, 1, THREE.MathUtils.smoothstep(Math.abs(lateralSpeed), 0.9, 2.52))
      this.verticalMotion?.advance({ crouch: posture?.crouch ?? 0, airborne: posture?.airborne ?? false,
        verticalSpeed: posture?.verticalVelocity ?? 0, lateral, forwardSpeed, mantle: posture?.mantle,
        traversal: posture?.traversal, sitting: posture?.sitting, seatPose: posture?.seatPose,
        ladderPhase: posture?.ladderPhase, ladder: posture?.ladder,
        fallHeight: posture?.fallHeight, standingJump: posture?.standingJump }, Math.min(dt, 0.25))
    }
    // The controller holds the body on the landing while it turns toward the
    // ladder. Keep the planted-foot turn active until the first step begins.
    const ladderTurn = posture?.ladder?.transition?.kind === 'enter' && posture.ladder.transition.progress === 0
    if (posture?.sitting || (Number.isFinite(posture?.ladderPhase) && !ladderTurn) || posture?.mantle) {
      this.footPlant?.clear()
    } else if (this.footPlant && groundQuery && this.getUpState === 'done') {
      this.footPlant.advanceAndApply(wrapGaitPhase(this.gaitPhase), this.gaitWeight(), groundQuery, Math.min(dt, 0.25),
        ladderTurn ? { ...posture!, airborne: false } : posture ?? undefined,
        THREE.MathUtils.lerp(0.6, THREE.MathUtils.lerp(explorerGaitProfile.runStanceFraction,
          explorerGaitProfile.fastRunStanceFraction, this.gaitFastBlend), this.gaitRunBlend), this.gaitRunBlend)
    }
    this.attention?.captureBase()
    this.attention?.advance(dt, speed)
  }

  private gaitWeight(): number {
    return Math.min(1, (this.walk?.getEffectiveWeight() ?? 0) +
      (this.runStride ? (this.run?.getEffectiveWeight() ?? 0) + (this.fastRun?.getEffectiveWeight() ?? 0) : 0))
  }

  dispose(): void {
    this.footPlant?.reset()
    this.verticalMotion?.restoreBase()
    this.bodyMotion?.restoreBase()
    this.restoreContacts()
    this.attention?.restoreBase()
    this.braking?.restoreBase()
    this.mixer.stopAllAction()
    this.mixer.uncacheRoot(this.root)
  }
}
