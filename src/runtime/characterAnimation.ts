import * as THREE from 'three'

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
  private readonly walk: THREE.AnimationAction
  private readonly run?: THREE.AnimationAction
  private readonly idle?: THREE.AnimationAction
  private readonly previous: THREE.Vector3

  static create(entityMesh: THREE.Object3D): CharacterAnimation | null {
    const data = modelClips.get(entityMesh)
    if (!data) return null
    const idle = data.clips.find((clip) => /idle|stand|rest/i.test(clip.name))
    const walk = data.clips.find((clip) => /walk|locomot|move/i.test(clip.name)) ??
      data.clips.find((clip) => clip !== idle)
    if (!walk) return null
    const run = data.clips.find((clip) => clip !== walk && /run|sprint/i.test(clip.name))
    return new CharacterAnimation(entityMesh, data.root, walk, idle, run)
  }

  private constructor(
    entityMesh: THREE.Object3D,
    private readonly root: THREE.Object3D,
    walk: THREE.AnimationClip,
    idle?: THREE.AnimationClip,
    run?: THREE.AnimationClip,
  ) {
    this.previous = entityMesh.position.clone()
    this.mixer = new THREE.AnimationMixer(root)
    this.walk = this.mixer.clipAction(walk).play()
    this.run = run ? this.mixer.clipAction(run).setEffectiveWeight(0).play() : undefined
    this.idle = idle ? this.mixer.clipAction(idle).play() : undefined
    if (this.idle) {
      this.walk.setEffectiveWeight(0)
      this.idle.setEffectiveWeight(1)
    } else {
      this.walk.paused = true
    }
  }

  /** Position must be the authoritative physics position, before render interpolation. */
  advance(position: THREE.Vector3, dt: number): void {
    if (!(dt > 0) || !Number.isFinite(dt)) return
    const distance = Math.hypot(position.x - this.previous.x, position.z - this.previous.z)
    this.previous.copy(position)
    // Resets and teleports should not produce a burst of walking.
    const speed = distance > 2 ? 0 : distance / dt
    const moving = speed > 0.02
    this.walk.paused = !moving
    this.walk.setEffectiveTimeScale(Math.min(2, speed / 1.5))
    if (this.run) {
      this.run.paused = !moving
      this.run.setEffectiveTimeScale(Math.min(2, speed / 4))
    }
    if (this.idle || this.run) {
      const blend = 1 - Math.exp(-12 * dt)
      const runTarget = this.run && moving ? THREE.MathUtils.smoothstep(speed, 2.5, 4) : 0
      const walkTarget = moving ? 1 - runTarget : (this.idle ? 0 : 1)
      const walkWeight = THREE.MathUtils.lerp(this.walk.getEffectiveWeight(), walkTarget, blend)
      const runWeight = THREE.MathUtils.lerp(this.run?.getEffectiveWeight() ?? 0, runTarget, blend)
      this.walk.setEffectiveWeight(walkWeight)
      this.run?.setEffectiveWeight(runWeight)
      this.idle?.setEffectiveWeight(1 - walkWeight - runWeight)
    }
    this.mixer.update(dt)
  }

  dispose(): void {
    this.mixer.stopAllAction()
    this.mixer.uncacheRoot(this.root)
  }
}
