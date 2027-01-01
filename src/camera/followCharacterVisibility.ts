import * as THREE from 'three'

type WorldMaterial = THREE.Material | THREE.Material[]
interface ChangedMesh {
  mesh: THREE.Mesh
  original: WorldMaterial
}

/**
 * Fade only the fragments of the followed character that approach the lens.
 * The rest of the silhouette remains visible. Materials belong to this view
 * and are restored before the scene is released.
 */
export class FollowCharacterVisibility {
  private targetId = ''
  private active = false
  private fragmentFadeSupported = true
  private readonly changed: ChangedMesh[] = []
  private readonly copies = new Map<THREE.Material, THREE.Material>()

  constructor(private readonly scene: THREE.Scene) {}

  /** Native WebGPU uses material opacity because it does not run onBeforeCompile. */
  setFragmentFadeSupported(supported: boolean): void {
    if (this.fragmentFadeSupported === supported) return
    this.dispose()
    this.fragmentFadeSupported = supported
  }

  private updateFallbackOpacity(headDistance: number): void {
    if (this.fragmentFadeSupported) return
    const opacity = THREE.MathUtils.smoothstep(headDistance, 0.65, 1.70)
    for (const [original, copy] of this.copies) copy.opacity = original.opacity * opacity
  }

  update(targetId: string, camera: THREE.Vector3, target: THREE.Vector3): void {
    const headDistance = Math.hypot(camera.x - target.x, camera.y - target.y - 0.65, camera.z - target.z)
    if (this.targetId !== targetId) {
      this.restore()
      this.targetId = targetId
    }
    if (headDistance > 2.5) {
      if (this.active) this.restore()
      return
    }
    if (this.active) {
      this.updateFallbackOpacity(headDistance)
      return
    }
    if (headDistance >= 2.2) return
    const root = this.scene.getObjectByName(targetId)
    if (!root) return
    root.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      const original = object.material as WorldMaterial
      const copy = (material: THREE.Material): THREE.Material => {
        let clone = this.copies.get(material)
        if (clone) return clone
        clone = material.clone()
        const previousCompile = material.onBeforeCompile
        const previousKey = material.customProgramCacheKey()
        clone.transparent = true
        clone.depthWrite = false
        clone.forceSinglePass = true
        clone.onBeforeCompile = (shader, renderer) => {
          previousCompile.call(clone, shader, renderer)
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nvarying vec3 followViewPosition;')
            .replace('#include <project_vertex>', '#include <project_vertex>\nfollowViewPosition = mvPosition.xyz;')
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying vec3 followViewPosition;')
            .replace('#include <opaque_fragment>', 'diffuseColor.a *= smoothstep(0.65, 1.70, length(followViewPosition));\n#include <opaque_fragment>')
        }
        clone.customProgramCacheKey = () => previousKey + ':follow-character-distance-fade'
        this.copies.set(material, clone)
        return clone
      }
      this.changed.push({ mesh: object, original })
      object.material = Array.isArray(original) ? original.map(copy) : copy(original)
    })
    this.active = true
    this.updateFallbackOpacity(headDistance)
  }

  restore(): void {
    for (const { mesh, original } of this.changed) mesh.material = original
    this.changed.length = 0
    // Keep shader copies available for the next close pass in this view.
    this.active = false
  }

  dispose(): void {
    this.restore()
    for (const material of this.copies.values()) material.dispose()
    this.copies.clear()
    this.targetId = ''
  }
}
