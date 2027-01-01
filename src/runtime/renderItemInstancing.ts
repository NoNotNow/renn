import * as THREE from 'three'
import type { RenderItem } from './renderItem'
import type { RenderStats } from './renderStats'
import {
  ASSIGN_REJECTED,
  createInstanceBatchManager,
  instanceBatchKey,
  type InstanceBatch,
  type InstanceBatchFlags,
  type PromotionReason,
} from './instanceBatches'
import { geometryCacheKey, materialCacheKey } from '@/loader/sharedAssets'

// -------------------------------------------------------------------------------------------------
// Instanced batching (see `instanceBatches.ts` for the batch side; this is the registry-side policy)
// -------------------------------------------------------------------------------------------------

/**
 * Entities that must share one batch key before that key becomes an `InstancedMesh`.
 *
 * A batch of one is strictly worse than the entity's own mesh - same draw call, plus a 64-slot
 * instance buffer - so a key held by a single eligible entity stays a detail mesh. That is also what
 * makes "identical props batch, unique props do not" exact instead of best-effort: the census runs
 * over the whole eligible set after structural changes, so the decision never depends on iteration order.
 */
export const MIN_INSTANCES_PER_BATCH = 2

/**
 * Batch bounding spheres are recomputed every N frames (`{ force: true }`), so a batch that grew
 * while instances moved away can shrink again. In between, `assign` invalidates the bounds only when
 * an instance leaves the cached sphere, i.e. the sphere is only ever stale in the safe direction.
 */
export const BATCH_BOUNDS_REFRESH_FRAMES = 30

/**
 * Prefix `sharedAssets.registerUnsharedMaterial` gives a clone-on-write material. Such a material is
 * a *per-entity* appearance override: it must never leave its entity's own mesh, because the colour
 * it carries belongs to that entity alone. (Its key is already unique, so it could never reach
 * {@link MIN_INSTANCES_PER_BATCH}; the check states the intent instead of relying on that.)
 */
const UNIQUE_MATERIAL_KEY_PREFIX = 'mat-unique/'

/** Reused compose scratch for the per-item pose write (no `Matrix4` allocation per entity). */
const _instancePose = new THREE.Matrix4()
/** Reused flag bag for {@link instanceBatchKey} (no object literal per entity). */
const _instanceFlags: InstanceBatchFlags = { castShadow: false, receiveShadow: false, renderOrder: 0 }
/** Reused `{ force: true }` options object for the periodic bounds refresh. */
const _forceBoundsOptions = { force: true } as const

/** True when the batch slot already holds exactly this pose row (no upload needed). */
function poseRowMatches(batch: InstanceBatch, slot: number, elements: number[]): boolean {
  const offset = slot * 16
  const pose = batch.pose
  for (let i = 0; i < 16; i += 1) {
    if (pose[offset + i] !== elements[i]) return false
  }
  return true
}

export class RenderItemInstancing {
  // -----------------------------------------------------------------------------------------------
  // Instanced batching state
  // -----------------------------------------------------------------------------------------------

  /**
   * One batch manager per registry (= per scene runtime). It owns every `InstancedMesh`, the
   * `instanceId -> entityId` pick map and the zero-scale cull writes; the registry only decides which
   * entity may join a batch and mirrors its pose into a slot.
   */
  readonly manager = createInstanceBatchManager()
  /**
   * Ids that must draw their own mesh right now: the selection and the camera target. Replaced
   * wholesale by {@link setInstancingExclusions} on every selection / target change.
   */
  private readonly _instancingExcluded = new Set<string>()
  /**
   * Ids that must draw alone until cleared (gizmo drag, paint target, one-off diagnostics). Kept apart
   * from {@link _instancingExcluded} so replacing the selection list cannot drop them.
   */
  private readonly _mustDrawAlone = new Set<string>()
  /** Batches this registry opened, in creation order: stats, bounds refresh, empty-batch pruning. */
  private readonly _batchList: InstanceBatch[] = []
  /** Per-frame census of batch-key frequency, reused between frames (`clear` keeps the capacity). */
  private readonly _instanceKeyCounts = new Map<string, number>()
  /** Structural edits require a fresh eligibility census. Pose edits only touch their own slots. */
  private _structureDirty = true
  private readonly _dirtyPoses = new Set<RenderItem>()
  private readonly _details = new Set<RenderItem>()

  markStructureDirty(): void {
    this._structureDirty = true
  }

  markPoseDirty(item: RenderItem): void {
    if (item.instanceBatch) this._dirtyPoses.add(item)
    else if (item.instanceEligible && item.instanceKey &&
      (this._instanceKeyCounts.get(item.instanceKey) ?? 0) >= MIN_INSTANCES_PER_BATCH) {
      this._structureDirty = true
    }
  }

  /** Frame counter behind the periodic forced bounds recompute ({@link BATCH_BOUNDS_REFRESH_FRAMES}). */
  private _batchBoundsFrame = 0

  /** Batches in creation order, used by the shadow pass. */
  get batches(): readonly InstanceBatch[] {
    return this._batchList
  }

  constructor(private readonly items: ReadonlyMap<string, RenderItem>) {}

  /** True while the entity is drawn through a batch instead of its own mesh. */
  isInstanced(id: string): boolean {
    return this.items.get(id)?.instanceBatch != null
  }

  /**
   * Replace the set of entities that must draw their own mesh this frame: the current selection and
   * the camera target. Called by `SceneView` when either changes.
   *
   * Promotion happens here, not on the next sync, so the entity that was just selected has its own
   * mesh (and therefore its gizmo and material) back in the same tick. `promote` is idempotent, and
   * the next {@link syncInstanceBatches} cannot silently re-batch the id while it stays in this list.
   */
  setInstancingExclusions(ids: readonly string[]): void {
    const next = new Set(ids.filter(id => typeof id === 'string' && id.length > 0))
    if (next.size === this._instancingExcluded.size &&
      [...next].every(id => this._instancingExcluded.has(id))) return
    this._structureDirty = true
    this._instancingExcluded.clear()
    for (const id of ids) {
      if (typeof id === 'string' && id.length > 0) this._instancingExcluded.add(id)
    }
    for (const id of this._instancingExcluded) {
      const item = this.items.get(id)
      if (item?.instanceBatch) this.releaseItem(item, 'selection')
    }
  }

  /**
   * Keep one entity on its own mesh until cleared (gizmo drag, paint target, diagnostics). Independent
   * of {@link setInstancingExclusions} so a selection change cannot clear it by accident.
   */
  setMustDrawAlone(id: string, value: boolean): void {
    if (typeof id !== 'string' || id.length === 0) return
    if (this._mustDrawAlone.has(id) === value) return
    this._structureDirty = true
    if (!value) {
      this._mustDrawAlone.delete(id)
      return
    }
    this._mustDrawAlone.add(id)
    const item = this.items.get(id)
    if (item?.instanceBatch) this.releaseItem(item, 'gizmo')
  }

  /** Entity id behind a `raycaster` hit on a batch mesh, or `null` (culled, released, not a batch). */
  resolveInstancePick(
    object: THREE.Object3D | null | undefined,
    instanceId: number | null | undefined,
  ): string | null {
    return this.manager.resolvePick(object, instanceId)
  }

  /**
   * Flush structural changes and queued poses after culling, before rendering.
   * A structural change rebuilds the eligibility census. Quiet frames visit only batches and,
   * when diagnostics are requested, the meshes that draw individually. Pose edits enqueue only
   * their own instances. Culling writes visibility directly through the batch manager.
   */
  syncInstanceBatches(stats?: RenderStats, mobilePerformance = false): void {
    if (this._structureDirty) {
      const counts = this._instanceKeyCounts
      counts.clear()
      const excluded = this._instancingExcluded
      const alone = this._mustDrawAlone

      // 1. Eligibility + key census.
      for (const item of this.items.values()) {
        if (item.instanceDirty) this.refreshInstanceEligibility(item)
        const key = item.instanceKey
        const eligible =
          key !== null && !excluded.has(item.entity.id) && !alone.has(item.entity.id)
        item.instanceEligible = eligible
        if (!eligible) continue
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }

      // 2. Join / leave the batch of the item's key.
      this._details.clear()
      for (const item of this.items.values()) {
        if (item.instanceEligible && (counts.get(item.instanceKey as string) ?? 0) >= MIN_INSTANCES_PER_BATCH) {
          this.batchItem(item)
          continue
        }
        if (item.instanceBatch) this.releaseItem(item, 'caller')
        // Visibly drawn as its own mesh: the authored `visible` flag and this frame's cull decision.
        this._details.add(item)
      }

      this._structureDirty = false
    } else {
      for (const item of this._dirtyPoses) {
        if (item.instanceBatch) this.batchItem(item)
      }
    }
    this._dirtyPoses.clear()
    let detailMeshes = 0
    if (stats) {
      for (const item of this._details) {
        if (item.entity.visible !== false && !item.renderCulled) detailMeshes += 1
      }
    }

    // 3. Bounds, empty-batch pruning and the frame-stats split.
    this._batchBoundsFrame += 1
    const boundsOptions =
      this._batchBoundsFrame % BATCH_BOUNDS_REFRESH_FRAMES === 0 ? _forceBoundsOptions : undefined
    let batchesDrawn = 0
    let instancesDrawn = 0
    let live = 0
    for (let i = 0; i < this._batchList.length; i += 1) {
      const batch = this._batchList[i] as InstanceBatch
      if (batch.count === 0) {
        this.manager.disposeBatch(batch)
        continue
      }
      this.manager.setMobileCompaction(batch, mobilePerformance)
      this.manager.updateBatchBounds(batch, boundsOptions)
      batchesDrawn += 1
      instancesDrawn += batch.activeInstances
      this._batchList[live] = batch
      live += 1
    }
    this._batchList.length = live

    if (stats) {
      stats.instancedEntities = instancesDrawn
      stats.instancedBatches = batchesDrawn
      stats.detailMeshes = detailMeshes
    }
  }

  /**
   * Batch eligibility, in one place. An entity may be drawn by an `InstancedMesh` only when **all** of
   * these hold; anything else keeps its own mesh and renders exactly as before:
   *
   * 1. a single `THREE.Mesh` (not an `InstancedMesh` / `BatchedMesh` / skinned mesh),
   * 2. no children (a model or trimesh wrapper draws through its child hierarchy),
   * 3. geometry without morph targets,
   * 4. a single material, without a video texture (a live element cannot be instanced),
   * 5. no per-entity appearance override: the material must still be the *shared* cache instance, not a
   *    clone-on-write copy (`mat-unique/...`) that carries one entity's colour,
   * 6. geometry **and** material owned by the shared-asset cache - that is what makes two entities
   *    collide on one key at all,
   * 7. `entity.visible !== false`,
   * 8. not selected, not the camera target, not required to draw alone (checked per frame by
   *    {@link syncInstanceBatches}, because those change without any mesh write).
   *
   * A uniform `mesh.scale` is applied through the instance matrix, so scale is *not* an exclusion.
   */
  private refreshInstanceEligibility(item: RenderItem): void {
    item.instanceDirty = false
    item.instanceKey = this.computeInstanceKey(item)
  }

  private computeInstanceKey(item: RenderItem): string | null {
    const mesh = item.mesh
    if (item.entity.visible === false) return null
    if (!(mesh instanceof THREE.Mesh)) return null
    const instanced = mesh as THREE.Mesh & { isInstancedMesh?: boolean; isBatchedMesh?: boolean; isSkinnedMesh?: boolean }
    if (instanced.isInstancedMesh === true) return null
    if (instanced.isBatchedMesh === true) return null
    if (instanced.isSkinnedMesh === true) return null
    if (mesh.children.length > 0) return null
    if (mesh.userData.usesModel === true || mesh.userData.isTrimeshSource === true) return null
    // `Mesh` fills `morphTargetInfluences` from the geometry's morph attributes in its constructor, so
    // this is the allocation-free equivalent of "the geometry has morph targets".
    if (mesh.morphTargetInfluences !== undefined) return null

    const geometry = mesh.geometry
    const material = Array.isArray(mesh.material) ? null : mesh.material
    if (!geometry || !material) return null
    if (geometryCacheKey(geometry) === undefined) return null
    const materialKey = materialCacheKey(material)
    if (materialKey === undefined || materialKey.startsWith(UNIQUE_MATERIAL_KEY_PREFIX)) return null
    const map = (material as THREE.Material & { map?: THREE.Texture | null }).map
    if (map instanceof THREE.VideoTexture) return null
    if ((map as { isVideoTexture?: boolean } | null | undefined)?.isVideoTexture === true) return null

    // The *size* verdict, not the live flag: the per-frame shadow caster pass writes `mesh.castShadow`
    // from the distance rule, and a key that followed that would re-batch every entity each time the
    // camera crossed the caster band - and split one group into "near casters" and "far casters".
    // What belongs in the key is "does this entity cast when it is in range", which is stable.
    _instanceFlags.castShadow = item.shadowCastsBySize
    _instanceFlags.receiveShadow = mesh.receiveShadow
    _instanceFlags.renderOrder = mesh.renderOrder
    return instanceBatchKey(geometry, material, _instanceFlags)
  }

  /** Put one eligible item into the batch of its key (or into a second batch when that one is full). */
  private batchItem(item: RenderItem): void {
    const mesh = item.mesh
    const key = item.instanceKey
    if (key === null) return
    let batch = item.instanceBatch
    if (batch === null || batch.disposed || batch.key !== key || batch.isFull) {
      batch = this.openBatch(item, key)
    }
    // A batch is a scene root, like the entity meshes it replaces, so frustum culling and picking see
    // it in `scene.children`. Reparent only when the entity meshes moved (load, after a scene swap).
    const parent = mesh.parent
    if (parent && batch.parent !== parent) {
      batch.parent = parent
      if (batch.mesh.parent !== parent) parent.add(batch.mesh)
    }

    _instancePose.compose(mesh.position, mesh.quaternion, mesh.scale)
    const slot = this.manager.slotOf(batch, item.entity.id)
    if (slot === ASSIGN_REJECTED || !poseRowMatches(batch, slot, _instancePose.elements)) {
      const assigned = this.manager.assign(batch, item.entity.id, _instancePose, {
        mesh,
        visible: !item.renderCulled,
      })
      if (assigned === ASSIGN_REJECTED) {
        // Refused (capacity, non-finite pose): keep the entity's own mesh rather than lose it.
        item.instanceBatch = null
        this.applyOwnMeshVisibility(item)
        return
      }
      item.instanceBatch = batch
      return
    }
    item.instanceBatch = batch
  }

  private openBatch(item: RenderItem, key: string): InstanceBatch {
    const mesh = item.mesh
    // Same fields `computeInstanceKey` folded into `key` (see the note there about `castShadow`).
    _instanceFlags.castShadow = item.shadowCastsBySize
    _instanceFlags.receiveShadow = mesh.receiveShadow
    _instanceFlags.renderOrder = mesh.renderOrder
    const holders = this._instanceKeyCounts.get(key) ?? MIN_INSTANCES_PER_BATCH
    const batch = this.manager.acquireBatch(
      { geometry: mesh.geometry, material: mesh.material, flags: _instanceFlags },
      { parent: mesh.parent ?? null, initialCapacity: holders },
    )
    if (!this._batchList.includes(batch)) this._batchList.push(batch)
    return batch
  }

  /**
   * Take an entity out of its batch (swap-with-last, so no slot is wasted) and give it its own mesh
   * back. The mesh transform is untouched: this only changes *how* the entity is submitted.
   */
  releaseItem(item: RenderItem, reason: PromotionReason): void {
    const batch = item.instanceBatch
    this._structureDirty = true
    item.instanceBatch = null
    item.instanceEligible = false
    if (batch) this.manager.promote(item.entity.id, reason)
    this.applyOwnMeshVisibility(item)
  }

  /** Authoritative `mesh.visible` for an entity that draws its own mesh (authored flag + culling). */
  private applyOwnMeshVisibility(item: RenderItem): void {
    item.mesh.visible = item.entity.visible !== false && !item.renderCulled
  }

  /** A per-entity appearance write needs the entity's own material: promote, then let the caller write. */
  promoteForAppearanceWrite(item: RenderItem, reason: PromotionReason): void {
    if (item.instanceBatch) this.releaseItem(item, reason)
    item.instanceDirty = true
    this._structureDirty = true
  }

  /** Drop the cached whole-batch bounds (scale changes move instance corners, not just centres). */
  invalidateInstanceBounds(item: RenderItem): void {
    if (item.instanceBatch) this.manager.invalidateBatchBounds(item.instanceBatch)
  }

  /** Release the slot and its pick mapping while the removed item's mesh is still live. */
  removeItem(item: RenderItem): void {
    this._structureDirty = true
    this._dirtyPoses.delete(item)
    this._details.delete(item)
    if (item.instanceBatch) this.releaseItem(item, 'caller')
    this.manager.unregisterEntity(item.entity.id)
  }

  /** Release GPU batches before the registry disposes shared assets. */
  clear(): void {
    this.manager.disposeAll()
    this._batchList.length = 0
    this._instanceKeyCounts.clear()
    this._dirtyPoses.clear()
    this._details.clear()
    this._structureDirty = true
    this._instancingExcluded.clear()
    this._mustDrawAlone.clear()
  }
}
