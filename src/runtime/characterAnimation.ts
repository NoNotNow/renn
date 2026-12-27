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
  private readonly idle?: THREE.AnimationAction
  private readonly previous: THREE.Vector3

  static create(entityMesh: THREE.Object3D): CharacterAnimation | null {
    const data = modelClips.get(entityMesh)
    if (!data) return null
    const idle = data.clips.find((clip) => /idle|stand|rest/i.test(clip.name))
    const walk = data.clips.find((clip) => /walk|locomot|move|run/i.test(clip.name)) ??
      data.clips.find((clip) => clip !== idle)
    if (!walk) return null
    return new CharacterAnimation(entityMesh, data.root, walk, idle)
  }

  private constructor(
    entityMesh: THREE.Object3D,
    private readonly root: THREE.Object3D,
    walk: THREE.AnimationClip,
    idle?: THREE.AnimationClip,
  ) {
    this.previous = entityMesh.position.clone()
    this.mixer = new THREE.AnimationMixer(root)
    this.walk = this.mixer.clipAction(walk).play()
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
    if (this.idle) {
      const blend = 1 - Math.exp(-12 * dt)
      const weight = THREE.MathUtils.lerp(this.walk.getEffectiveWeight(), moving ? 1 : 0, blend)
      this.walk.setEffectiveWeight(weight)
      this.idle.setEffectiveWeight(1 - weight)
    }
    this.mixer.update(dt)
  }

  dispose(): void {
    this.mixer.stopAllAction()
    this.mixer.uncacheRoot(this.root)
  }
}
