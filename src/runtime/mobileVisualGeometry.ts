import * as THREE from 'three'
import { MeshoptSimplifier } from 'meshoptimizer'

/** Avoid spending CPU and memory on models already cheap to draw. */
const MIN_TRIANGLES = 2_000
const TARGET_FRACTION = 0.25
const MAX_ERROR = 0.02

/**
 * Reversible, visual-only simplification of imported static model children.
 * The entity root stays untouched, so its geometry remains a stable batch key
 * and its original geometry remains available to physics and editing.
 */
export class MobileVisualGeometry {
  private readonly cache = new Map<THREE.BufferGeometry, THREE.BufferGeometry | null>()
  private readonly swapped = new Map<THREE.Mesh, { original: THREE.BufferGeometry; reduced: THREE.BufferGeometry }>()

  /** Returns null if the meshoptimizer backend is unavailable. */
  static async create(): Promise<MobileVisualGeometry | null> {
    if (!MeshoptSimplifier.supported) return null
    try {
      await MeshoptSimplifier.ready
      return new MobileVisualGeometry()
    } catch {
      return null
    }
  }

  private reducedGeometry(source: THREE.BufferGeometry): THREE.BufferGeometry | null {
    if (this.cache.has(source)) return this.cache.get(source) ?? null
    const reduced = this.simplify(source)
    this.cache.set(source, reduced)
    return reduced
  }

  private simplify(source: THREE.BufferGeometry): THREE.BufferGeometry | null {
    const index = source.getIndex()
    const position = source.getAttribute('position')
    if (!index || !position || index.count % 3 !== 0 || index.count < MIN_TRIANGLES * 3) return null
    if (position.itemSize !== 3 || position.normalized || !(position.array instanceof Float32Array)) return null
    if ((position as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return null
    if (index.normalized || source.groups.length > 1 || Object.keys(source.morphAttributes).length > 0) return null
    if (source.drawRange.start !== 0 || source.drawRange.count < index.count) return null
    const group = source.groups[0]
    if (group && (group.start !== 0 || group.count !== index.count || (group.materialIndex ?? 0) !== 0)) return null
    try {
      const target = Math.max(3, Math.floor(index.count * TARGET_FRACTION / 3) * 3)
      const [indices] = MeshoptSimplifier.simplify(
        Uint32Array.from(index.array), position.array, 3, target, MAX_ERROR,
      )
      if (indices.length < 3 || indices.length >= index.count) return null
      const geometry = new THREE.BufferGeometry()
      // Share immutable vertex attributes. Only the index buffer is newly allocated.
      for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute)
      geometry.setIndex(new THREE.BufferAttribute(indices, 1))
      if (group) geometry.addGroup(0, indices.length, 0)
      geometry.boundingBox = source.boundingBox?.clone() ?? null
      geometry.boundingSphere = source.boundingSphere?.clone() ?? null
      return geometry
    } catch {
      return null
    }
  }

  /**
   * Apply once to a loaded entity root. Animated, dynamic, collider-source and
   * non-model roots are deliberately left alone. Root meshes are never swapped.
   */
  applyToModel(root: THREE.Object3D): number {
    if (root.userData.usesModel !== true || root.userData.hasModelMotion === true || root.userData.isTrimeshSource === true) return 0
    const entity = root.userData.entity as { bodyType?: string } | undefined
    if ((entity?.bodyType ?? root.userData.bodyType ?? 'static') !== 'static') return 0
    let count = 0
    root.traverse((object) => {
      if (object === root || !(object instanceof THREE.Mesh)) return
      if ((object as THREE.SkinnedMesh).isSkinnedMesh || object.morphTargetInfluences !== undefined || Array.isArray(object.material)) return
      if (this.swapped.has(object)) return
      const original = object.geometry
      const reduced = this.reducedGeometry(original)
      if (!reduced) return
      object.geometry = reduced
      this.swapped.set(object, { original, reduced })
      count++
    })
    return count
  }

  /** One traversal after loading, or call applyToModel for each newly loaded root. */
  applyToScene(scene: THREE.Object3D): number {
    const roots: THREE.Object3D[] = []
    scene.traverse((object) => {
      if (object.userData.usesModel === true) roots.push(object)
    })
    let count = 0
    for (const root of roots) count += this.applyToModel(root)
    return count
  }

  /** Restore originals before scene disposal or before leaving performance mode. */
  restore(): void {
    for (const [mesh, { original, reduced }] of this.swapped) {
      if (mesh.geometry === reduced) mesh.geometry = original
    }
    this.swapped.clear()
    for (const reduced of this.cache.values()) {
      if (!reduced) continue
      // Three disposes attribute buffers with a geometry. They belong to the
      // originals, so detach them before disposing the reduced index buffer.
      for (const name of Object.keys(reduced.attributes)) reduced.deleteAttribute(name)
      reduced.dispose()
    }
    this.cache.clear()
  }
}

interface MobileVisualState {
  visual: MobileVisualGeometry | null
  ready: Promise<void>
}

const sceneStates = new WeakMap<THREE.Object3D, MobileVisualState>()

/**
 * Enable or restore visual simplification for one loaded scene. A pending
 * initialization is invalidated on disable or disposal.
 */
export function setMobileVisualGeometry(scene: THREE.Object3D, enabled: boolean): Promise<void> {
  if (!enabled) {
    disposeMobileVisualGeometry(scene)
    return Promise.resolve()
  }
  const existing = sceneStates.get(scene)
  if (existing) return existing.ready
  const state: MobileVisualState = { visual: null, ready: Promise.resolve() }
  sceneStates.set(scene, state)
  state.ready = (async () => {
    const visual = await MobileVisualGeometry.create()
    if (sceneStates.get(scene) !== state) return
    if (!visual) return
    state.visual = visual
    try {
      visual.applyToScene(scene)
    } catch (error) {
      visual.restore()
      sceneStates.delete(scene)
      throw error
    }
  })()
  return state.ready
}

/** Call before scene teardown. Restores synchronously, including while enable is pending. */
export function disposeMobileVisualGeometry(scene: THREE.Object3D): void {
  const state = sceneStates.get(scene)
  if (!state) return
  sceneStates.delete(scene)
  state.visual?.restore()
}
