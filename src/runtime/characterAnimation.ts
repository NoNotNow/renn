import * as THREE from 'three'
import { CharacterAttention, type AttentionActor } from './characterAttention'
import { CharacterBraking } from './characterBraking'

type CharacterClips = { root: THREE.Object3D; clips: readonly THREE.AnimationClip[] }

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
  private readonly idle?: THREE.AnimationAction
  private readonly getUp?: THREE.AnimationAction
  private getUpState: 'waiting' | 'playing' | 'done' = 'done'
  private readonly previous: THREE.Vector3
  private readonly walkReferenceSpeed: number
  private readonly braking: CharacterBraking | null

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
      data.clips.find((clip) => clip !== idle && clip !== getUp)
    if (!walk && !attention && !getUp) return null
    const run = data.clips.find((clip) => clip !== walk && /run|sprint/i.test(clip.name))
    return new CharacterAnimation(entityMesh, data.root, walk, idle, run, attention, getUp)
  }

  private constructor(
    entityMesh: THREE.Object3D,
    private readonly root: THREE.Object3D,
    walk?: THREE.AnimationClip,
    idle?: THREE.AnimationClip,
    run?: THREE.AnimationClip,
    private readonly attention: CharacterAttention | null = null,
    getUp?: THREE.AnimationClip,
  ) {
    let referenceSpeed = 1.5
    root.traverse((node) => {
      const value = node.userData.characterRig?.walkReferenceSpeed
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) referenceSpeed = value
    })
    this.walkReferenceSpeed = referenceSpeed
    this.braking = CharacterBraking.create(root)
    this.previous = entityMesh.position.clone()
    this.mixer = new THREE.AnimationMixer(root)
    this.walk = walk ? this.mixer.clipAction(walk).play() : undefined
    this.run = run ? this.mixer.clipAction(run).setEffectiveWeight(0).play() : undefined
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

  get hasAttention(): boolean { return this.attention !== null }

  /** Hold the opening pose until the player requests the get-up animation. */
  requestGetUp(): boolean {
    if (!this.getUp || this.getUpState !== 'waiting') return false
    this.getUpState = 'playing'
    this.getUp.paused = false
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
  advance(position: THREE.Vector3, dt: number): void {
    if (!(dt > 0) || !Number.isFinite(dt)) return
    const distance = Math.hypot(position.x - this.previous.x, position.z - this.previous.z)
    this.previous.copy(position)
    // Resets and teleports should not produce a burst of walking.
    const speed = distance > 2 ? 0 : distance / dt
    const moving = speed > 0.02
    if (this.walk) {
      this.walk.paused = !moving
      this.walk.setEffectiveTimeScale(Math.min(2, speed / this.walkReferenceSpeed))
    }
    if (this.run) {
      this.run.paused = !moving
      this.run.setEffectiveTimeScale(Math.min(2, speed / 4))
    }
    const blend = 1 - Math.exp(-12 * dt)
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
      const runTarget = this.run && moving ? THREE.MathUtils.smoothstep(speed, runStart, runEnd) : 0
      const walkTarget = moving ? 1 - runTarget : (this.idle ? 0 : 1)
      const walkWeight = this.walk ? THREE.MathUtils.lerp(this.walk.getEffectiveWeight(), walkTarget, blend) : 0
      const runWeight = THREE.MathUtils.lerp(this.run?.getEffectiveWeight() ?? 0, runTarget, blend)
      this.walk?.setEffectiveWeight(Math.min(walkWeight, remainingWeight))
      const availableIdleWeight = remainingWeight - (this.walk?.getEffectiveWeight() ?? 0)
      this.run?.setEffectiveWeight(Math.min(runWeight, availableIdleWeight))
      this.idle?.setEffectiveWeight(availableIdleWeight - (this.run?.getEffectiveWeight() ?? 0))
    }
    this.attention?.restoreBase()
    this.braking?.restoreBase()
    this.mixer.update(dt)
    this.braking?.captureBase()
    if (distance > 2 || dt > 0.25) this.braking?.reset(speed)
    this.braking?.advance(speed, Math.min(dt, 0.25))
    this.attention?.captureBase()
    this.attention?.advance(dt, speed)
  }

  dispose(): void {
    this.attention?.restoreBase()
    this.braking?.restoreBase()
    this.mixer.stopAllAction()
    this.mixer.uncacheRoot(this.root)
  }
}
