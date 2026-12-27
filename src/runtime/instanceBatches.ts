/**
 * Instanced batching for entities that share geometry and material.
 *
 * The loader hands every entity that has the same content the *same* `BufferGeometry` and `Material`
 * object (`src/loader/sharedAssets.ts`), so N identical trees are N draw calls today purely because
 * each tree owns a `Mesh`. This module turns such a group into one `THREE.InstancedMesh`: N entity
 * poses written into instance slots, one draw call, one frustum test.
 *
 * The module is a *render-side* layer and nothing more. It reads a `Matrix4` from its caller and
 * writes an instance slot. It never reads or writes physics state, never owns an entity pose, and
 * never decides identity. Entity identity stays in `RenderItemRegistry`; this module only maps an
 * entity id to a slot and back again.
 *
 * -------------------------------------------------------------------------------------------------
 * Batch identity (`instanceBatchKey`)
 * -------------------------------------------------------------------------------------------------
 * Two entities may share an `InstancedMesh` only when the drawn state would be identical: one
 * geometry object, one material object, the same shadow flags, the same `renderOrder`, and the same
 * transparency. All of that is folded into one string key so the wiring layer, the manager and the
 * tests cannot disagree about what "identical" means. Identity is object identity (`uuid`), which is
 * exactly what the shared-asset cache guarantees: same signature in, same object out.
 *
 * -------------------------------------------------------------------------------------------------
 * Default visibility: zero-scale matrices
 * -------------------------------------------------------------------------------------------------
 * `InstancedMesh` has no per-instance `visible`, and a batch is a single draw, so "this instance is
 * culled this frame" has to be expressed either by compacting the live instances into a prefix each
 * frame, or by writing a degenerate (zero-scale) matrix into the culled instance's slot.
 *
 * **This module writes a zero-scale matrix.** A zero-scale row collapses every triangle of that
 * instance to a single point: no fragments, no depth write, no picking hit (degenerate triangles have
 * zero area, so `Raycaster` misses them by geometry, not by a flag we forgot to check). The cost is
 * vertex work for instances that never reach the rasteriser; the win is that a slot index is *stable*
 * for as long as the entity stays in the batch.
 *
 * Mobile performance mode additionally packs visible rows into a prefix when visibility changes.
 * The manager updates slot ownership and picking mappings, then submits only that prefix.
 *
 * Why stable slots win here, measured on this machine (10 000-instance cone batch, three r170, node,
 * CPU only; the shapes are what matter, not the third digit):
 *
 * | operation                                              | cost        |
 * |--------------------------------------------------------|-------------|
 * | `InstancedMesh.computeBoundingSphere()` over 10 000    | ~0.9 ms     |
 * | `frustum.intersectsObject(batch)` (one whole batch)    | ~0.15 us    |
 * | 9 125 zero-scale row writes (a visibility transition)  | ~0.06 ms    |
 * | 875-row prefix copy (one compaction pass)              | ~0.07 ms    |
 * | upload of the full `instanceMatrix` (10 000 x 64 B)    | 640 kB      |
 *
 * - Compaction has to rewrite its visible prefix (and its `instanceId -> entityId` map) every frame
 *   in which the visible set changes at all. The forest baseline changes it constantly while the
 *   camera moves (`agent-context/perf-render-baseline.md`: 8 m/s, 900 of 9 125 culled instances flip
 *   in 32 m of travel), so that is ~0.07 ms of matrix traffic *plus* the same number of id-map
 *   rewrites, every frame.
 * - Zero-scale writes are transition-only. A static forest rewrites nothing at all: the slots already
 *   hold the right matrices and the culled rows are already degenerate. It also keeps the instance
 *   set, and therefore the whole-batch bounding sphere, unchanged, which matters because recomputing
 *   that sphere is ~0.9 ms at 10 000 instances - more than the entire culling pass in the baseline
 *   (1.9-3.0 ms for 10 000 forest items). Compaction does not force a sphere rebuild (the union of
 *   extents is unchanged) but it does force a full 640 kB buffer re-upload; zero-scale only re-uploads
 *   when something actually moved or flipped.
 *
 * The trade is CPU-side stability for GPU-side vertex work on culled instances (9 125 degenerate
 * trees ~ 0.9 M vertex invocations per frame for a cone with 32 radial segments). Given that the
 * baseline's bottleneck is the CPU culling pass and not vertex throughput, and that a degenerate
 * instance is rejected before rasterisation, that is the right side to pay on. A caller that
 * disagrees can still compact: `setBatchVisibleCount` is the draw-range hook for that, and
 * `assign` keeps returning the slot it used so an external compactor can rebuild the mapping.
 *
 * **What `count` means.** `batch.count` is the number of *live slots*: the instance slots
 * `[0, count)` are the ones some entity currently owns (a released slot is always swap-filled with
 * the last live slot, then the range shrinks). `batch.drawCount` is the number actually submitted -
 * `mesh.count` - and normally equals `count`. `batch.activeInstances` is `count - hiddenInstances`,
 * i.e. the instances that are visible *and* drawn. A culled instance keeps its slot (and its pose)
 * but holds a zero-scale row, so it is live, not active, and never pickable.
 *
 * -------------------------------------------------------------------------------------------------
 * Whole-batch culling and the bounding sphere
 * -------------------------------------------------------------------------------------------------
 * `mesh.frustumCulled` stays on (the default) and `computeBoundingSphere()` must describe the live
 * instances, otherwise an off-screen batch either costs one test per instance or pops out of view
 * while a quarter of it is on screen. Recomputing it costs ~0.9 ms per 10 000-instance batch, so it
 * must not run per frame. The policy here:
 *
 * - Structural change (a slot appears or disappears, or the batch grows) marks the bounds dirty.
 * - A pose update only marks them dirty when the instance's translation leaves the cached sphere.
 *   The sphere therefore only ever grows stale in the *conservative* direction: too big, which costs
 *   an occasional extra draw, never too small, which would pop.
 * - `updateBatchBounds(batch)` recomputes only when dirty, and the caller drives the periodic
 *   refinement (`updateBatchBounds(batch, { force: true })` every N frames, e.g. 30) to shrink a
 *   sphere that grew for a while. Scale changes should call `invalidateBatchBounds` (the gizmo
 *   promotes the entity anyway, see below).
 *
 * -------------------------------------------------------------------------------------------------
 * Promotion: the per-entity escape hatch
 * -------------------------------------------------------------------------------------------------
 * A batched entity cannot be selected-and-dragged, cannot take a per-entity material or colour, and
 * cannot host a video texture, because it no longer has its own draw. `promote(entityId)` gives the
 * entity its own `Mesh` back: it removes the instance (swap-with-last, so no slot is wasted), restores
 * the `visible` flag the mesh had before it was batched, and leaves the mesh's transform untouched -
 * this module never writes an entity pose. `restore(entityId)` puts it back into the batch it came
 * from, reusing a slot. Promotion is idempotent: the second call for the same entity is a no-op.
 *
 * `setMustDrawAlone(entityId, true)` is the caller-marked variant: while set, `assign` refuses the
 * entity, so a later batching pass cannot silently re-batch something that must stay alone.
 *
 * -------------------------------------------------------------------------------------------------
 * Growth, shadows, teardown
 * -------------------------------------------------------------------------------------------------
 * Capacity doubles (`instanceMatrix` uses `THREE.DynamicDrawUsage`). Growth allocates a new
 * `InstancedMesh`, copies the live rows, re-parents it and disposes the old one, so **never cache
 * `handle.mesh`** - read it fresh, or use `handle` itself. An `initialCapacity` at acquire time plus
 * `initialCapacity` on the manager keeps a load-time batch from reallocating.
 *
 * Shadow flags come from the key, so instanced trees still cast and receive shadows.
 *
 * `disposeBatch` / `disposeAll` dispose only the batch's own `InstancedMesh` (which frees
 * `instanceMatrix` through three's `dispose` event) and the instance buffers this module allocated.
 * Geometry and material belong to the shared-asset cache and are never disposed here.
 *
 * Node-safe: three objects only, no WebGL context, no DOM.
 */
import * as THREE from 'three'

/** Returned by `assign` / `restore` when the write was refused and no slot was touched. */
export const ASSIGN_REJECTED = -1

/** Slots a batch allocates before its first growth. */
export const DEFAULT_INITIAL_CAPACITY = 64

/** Slots one `InstancedMesh` may hold before the caller must open a second batch. */
export const DEFAULT_MAX_BATCH_SIZE = 10_000

/** Capacity multiplier per growth; must be > 1. */
export const DEFAULT_CAPACITY_GROWTH_FACTOR = 2

/** Why an entity left its batch. Recorded for the frame stats overlay and for the caller's logs. */
export type PromotionReason =
  | 'selection'
  | 'gizmo'
  | 'colorOverride'
  | 'materialOverride'
  | 'videoTexture'
  | 'mustDrawAlone'
  | 'caller'

/** Draw-state flags that participate in the batch key. */
export interface InstanceBatchFlags {
  castShadow?: boolean
  receiveShadow?: boolean
  renderOrder?: number
  /** Defaults to `material.transparent`; explicit so the key states it instead of implying it. */
  transparent?: boolean
}

/** The triple a batch key is derived from. */
export interface InstanceBatchSource {
  geometry: THREE.BufferGeometry | null | undefined
  material: THREE.Material | THREE.Material[] | null | undefined
  flags?: InstanceBatchFlags | undefined
}

/**
 * Stable batch key for one drawn state, or `null` when the content cannot be instanced at all
 * (missing geometry/material, or a material array: an `InstancedMesh` draws exactly one material).
 *
 * Object identity (`uuid`) is the right identity here because the shared-asset cache hands the same
 * geometry/material object to every holder of the same signature; two objects with equal data are
 * only equal if they are the same object.
 */
export function instanceBatchKey(
  geometry: THREE.BufferGeometry | null | undefined,
  material: THREE.Material | THREE.Material[] | null | undefined,
  flags?: InstanceBatchFlags | undefined,
): string | null {
  if (!geometry) return null
  if (!material || Array.isArray(material)) return null
  const castShadow = flags?.castShadow === true ? 1 : 0
  const receiveShadow = flags?.receiveShadow === true ? 1 : 0
  const renderOrder = Math.trunc(flags?.renderOrder ?? 0) || 0
  const transparent = (flags?.transparent ?? material.transparent === true) ? 1 : 0
  return `ib/${geometry.uuid}/${material.uuid}/${castShadow}/${receiveShadow}/${renderOrder}/${transparent}`
}

/** Key for a source triple. */
export function instanceBatchKeyFor(source: InstanceBatchSource | null | undefined): string | null {
  if (!source) return null
  return instanceBatchKey(source.geometry, source.material, source.flags)
}

/**
 * True when two entities could be drawn by the same `InstancedMesh`.
 *
 * Accepts either a batch key or a source triple on each side, so the wiring layer can compare a
 * cached key with a freshly derived one without converting by hand. Anything that cannot be
 * instanced is never batchable, not even with itself.
 */
export function canBatchTogether(
  a: InstanceBatchSource | string | null | undefined,
  b: InstanceBatchSource | string | null | undefined,
): boolean {
  const keyA = typeof a === 'string' ? a : instanceBatchKeyFor(a)
  const keyB = typeof b === 'string' ? b : instanceBatchKeyFor(b)
  if (keyA === null || keyB === null) return false
  return keyA === keyB
}

// -------------------------------------------------------------------------------------------------
// Batch handle
// -------------------------------------------------------------------------------------------------

/**
 * One `InstancedMesh` plus the slot bookkeeping behind it.
 *
 * Fields are read-only from the outside; all mutation goes through the manager so that the slot
 * ranges, the pose mirror and the pick map cannot drift apart.
 */
export class InstanceBatch {
  /** Manager-unique batch id (`instanceBatch/1`, ...). */
  readonly id: string
  /** The batch key this handle was acquired under. */
  readonly key: string
  readonly geometry: THREE.BufferGeometry
  readonly material: THREE.Material
  readonly castShadow: boolean
  readonly receiveShadow: boolean
  readonly renderOrder: number
  /** Slots this batch may grow to before `acquireBatch` opens a second batch for the same key. */
  readonly maxBatchSize: number

  /** The live `InstancedMesh`. **Replaced on growth** - always read it from here. */
  mesh: THREE.InstancedMesh
  /** Slot capacity of `mesh.instanceMatrix`. */
  capacity: number
  /** Live slots: instances `[0, count)` are owned by some entity. */
  count = 0
  /** Slots actually submitted (`mesh.count`). Normally equals `count`. */
  drawCount = 0
  /** Live slots whose row is zero-scale (culled this frame). */
  hiddenCount = 0
  /** Mobile mode packs visible slots into the submitted prefix. */
  mobileCompaction = false
  partitionDirty = true
  /** Bounds need recomputing before the next frustum test. */
  boundsDirty = true
  /** Times `computeBoundingSphere()` ran for this batch. */
  boundsRecomputes = 0
  /** Optional parent, so growth re-attaches the replacement mesh in the same graph. */
  parent: THREE.Object3D | null = null
  /** Set by `disposeBatch`; further calls are no-ops. */
  disposed = false

  /** Entity id per slot, `null` for a free tail slot. */
  readonly slotOwner: (string | null)[] = []
  /** Inverse of {@link slotOwner}. */
  readonly slotOf = new Map<string, number>()
  /**
   * Authoritative pose per slot, `16` floats per slot. The instance matrix holds the *drawn* row
   * (zero-scale while hidden), so the pose lives here and a show is a 16-float copy instead of a
   * per-frame allocation. Replaced (not grown in place) on capacity growth.
   */
  pose: Float32Array
  /** `1` when the slot's drawn row is zero-scale. Replaced on capacity growth. */
  hidden: Uint8Array

  constructor(init: {
    id: string
    key: string
    geometry: THREE.BufferGeometry
    material: THREE.Material
    castShadow: boolean
    receiveShadow: boolean
    renderOrder: number
    maxBatchSize: number
    capacity: number
    mesh: THREE.InstancedMesh
  }) {
    this.id = init.id
    this.key = init.key
    this.geometry = init.geometry
    this.material = init.material
    this.castShadow = init.castShadow
    this.receiveShadow = init.receiveShadow
    this.renderOrder = init.renderOrder
    this.maxBatchSize = init.maxBatchSize
    this.capacity = init.capacity
    this.mesh = init.mesh
    this.pose = new Float32Array(init.capacity * 16)
    this.hidden = new Uint8Array(init.capacity)
    this.slotOwner.length = init.capacity
    this.slotOwner.fill(null)
  }

  /** Instances visible and drawn: `count - hiddenCount`. */
  get activeInstances(): number {
    return this.count - this.hiddenCount
  }

  /** Free capacity before the next growth. */
  get spareSlots(): number {
    return Math.max(0, this.capacity - this.count)
  }

  /** True when this batch cannot take another slot at its `maxBatchSize`. */
  get isFull(): boolean {
    return this.count >= this.maxBatchSize
  }
}

/** Alias used by the public API sketch; the class is the handle. */
export type InstanceBatchHandle = InstanceBatch

// -------------------------------------------------------------------------------------------------
// Manager
// -------------------------------------------------------------------------------------------------

/** Per-entity state the manager keeps, whether or not the entity is currently batched. */
interface EntityBinding {
  id: string
  /** The entity's own mesh. Promotion shows it, batching hides it. */
  mesh: THREE.Mesh | null
  /** `mesh.visible` as observed before this module first hid the mesh. */
  priorVisible: boolean
  /** True while this module owns the `visible = false` write. */
  ownMeshHidden: boolean
  batch: InstanceBatch | null
  slot: number
  promoted: boolean
  promotionReason: PromotionReason | null
  mustDrawAlone: boolean
  /** Pose captured at the last promotion, so `restore()` works without a matrix argument. */
  lastMatrix: THREE.Matrix4 | null
  /** Batch the entity left by promotion; `restore()` returns it here. */
  lastBatch: InstanceBatch | null
}

export interface InstanceBatchManagerOptions {
  /** Slots per batch before any growth. Default {@link DEFAULT_INITIAL_CAPACITY}. */
  initialCapacity?: number
  /** Slots one batch may reach. Default {@link DEFAULT_MAX_BATCH_SIZE}. */
  maxBatchSize?: number
  /** Capacity multiplier per growth, `> 1`. Default {@link DEFAULT_CAPACITY_GROWTH_FACTOR}. */
  capacityGrowthFactor?: number
}

export interface AcquireBatchOptions {
  initialCapacity?: number
  maxBatchSize?: number
  /** Mirror onto `mesh.castShadow`; must match the flags used to build `key`. */
  castShadow?: boolean
  /** Mirror onto `mesh.receiveShadow`; must match the flags used to build `key`. */
  receiveShadow?: boolean
  /** Mirror onto `mesh.renderOrder`; must match the flags used to build `key`. */
  renderOrder?: number
  /** Where to attach the `InstancedMesh` (a scene root). Growth re-attaches the replacement. */
  parent?: THREE.Object3D | null
  /** Ignore an existing batch with spare capacity for `key` and allocate a new one. */
  fresh?: boolean
}

export interface AssignOptions {
  /** Entity's own mesh, registered the first time the entity is batched. */
  mesh?: THREE.Mesh | null
  /** `false` writes a zero-scale row (distance-culled this frame). Default `true`. */
  visible?: boolean
}

export interface UpdateBoundsOptions {
  /** Recompute even when the batch is not dirty (the periodic refinement). */
  force?: boolean
}

export interface InstanceBatchStats {
  /** Live `InstancedMesh`es under this manager. */
  batches: number
  /** Live slots across all batches. */
  instances: number
  /** Live slots that are visible and drawn. */
  activeInstances: number
  /** Allocated slot capacity across all batches. */
  capacity: number
  /** Reallocations triggered by capacity growth. */
  capacityGrowths: number
  /** Entities that left a batch for their own mesh. */
  promotions: number
  /** Promotions refused because the entity had no registered mesh. */
  refusedPromotions: number
  /** Assignments refused (non-finite matrix, `mustDrawAlone`, full batch, disposed batch). */
  rejectedAssignments: number
  /** `computeBoundingSphere()` calls across all batches. */
  boundsRecomputes: number
  /** `instances - batches`: draw calls this layer removed. */
  drawsSaved: number
}

/** Owns every batch of one scene runtime: slot bookkeeping, promotion and teardown. */
export class InstanceBatchManager {
  private readonly defaultInitialCapacity: number
  private readonly defaultMaxBatchSize: number
  private readonly growthFactor: number

  private readonly batchesById = new Map<string, InstanceBatch>()
  private readonly batchesByKey = new Map<string, InstanceBatch[]>()
  private readonly batchByMesh = new WeakMap<THREE.InstancedMesh, InstanceBatch>()
  private readonly bindings = new Map<string, EntityBinding>()

  private batchSeq = 0
  private capacityGrowths = 0
  private promotions = 0
  private refusedPromotions = 0
  private rejectedAssignments = 0
  private boundsRecomputes = 0

  constructor(options?: InstanceBatchManagerOptions) {
    this.defaultInitialCapacity = normalizePositiveInt(
      options?.initialCapacity,
      DEFAULT_INITIAL_CAPACITY,
    )
    this.defaultMaxBatchSize = normalizePositiveInt(options?.maxBatchSize, DEFAULT_MAX_BATCH_SIZE)
    const factor = options?.capacityGrowthFactor
    this.growthFactor = typeof factor === 'number' && Number.isFinite(factor) && factor > 1 ? factor : DEFAULT_CAPACITY_GROWTH_FACTOR
  }

  // -----------------------------------------------------------------------------------------------
  // Batches
  // -----------------------------------------------------------------------------------------------

  /**
   * Get (or create) the batch for a key.
   *
   * Two call shapes:
   * - `acquireBatch(source, options)` derives the key *and* the shadow/render-order flags from the
   *   source, so the mesh cannot disagree with the key. Prefer this one.
   * - `acquireBatch(key, geometry, material, options)` is for callers that already hold a key; they
   *   must pass the same flags the key was built from (`options.castShadow` etc.).
   *
   * An existing, non-disposed batch for the key with spare capacity is reused unless `fresh` is set,
   * so a full batch makes the next call open a second `InstancedMesh` rather than reject assignments.
   */
  acquireBatch(source: InstanceBatchSource, options?: AcquireBatchOptions): InstanceBatch
  acquireBatch(
    key: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    options?: AcquireBatchOptions,
  ): InstanceBatch
  acquireBatch(
    sourceOrKey: InstanceBatchSource | string,
    geometryOrOptions?: THREE.BufferGeometry | AcquireBatchOptions,
    materialArg?: THREE.Material,
    optionsArg?: AcquireBatchOptions,
  ): InstanceBatch {
    const sourceForm = typeof sourceOrKey !== 'string'
    const geometry = sourceForm ? sourceOrKey.geometry : (geometryOrOptions as THREE.BufferGeometry)
    const material = sourceForm ? sourceOrKey.material : materialArg
    const options: AcquireBatchOptions = sourceForm
      ? ((geometryOrOptions as AcquireBatchOptions | undefined) ?? {})
      : (optionsArg ?? {})

    if (!geometry) throw new Error('[instanceBatches] acquireBatch requires a geometry')
    if (!material || Array.isArray(material)) {
      throw new Error('[instanceBatches] acquireBatch requires exactly one material')
    }

    const flags: InstanceBatchFlags | undefined = sourceForm
      ? sourceOrKey.flags
      : {
          castShadow: options.castShadow,
          receiveShadow: options.receiveShadow,
          renderOrder: options.renderOrder,
        }
    const key = instanceBatchKey(geometry, material, flags)
    if (key === null) throw new Error('[instanceBatches] content is not batchable')

    const existing = this.batchesByKey.get(key)
    if (!options.fresh && existing) {
      for (const candidate of existing) {
        if (!candidate.disposed && !candidate.isFull) {
          if (options.parent) {
            candidate.parent = options.parent
            if (candidate.mesh.parent !== options.parent) options.parent.add(candidate.mesh)
          }
          return candidate
        }
      }
    }

    const maxBatchSize = normalizePositiveInt(options.maxBatchSize, this.defaultMaxBatchSize)
    const initialCapacity = normalizePositiveInt(
      options.initialCapacity,
      this.defaultInitialCapacity,
    )
    const capacity = Math.min(initialCapacity, maxBatchSize)

    const castShadow = flags?.castShadow === true
    const receiveShadow = flags?.receiveShadow === true
    const renderOrder = Math.trunc(flags?.renderOrder ?? 0) || 0

    this.batchSeq += 1
    const batchId = `instanceBatch/${this.batchSeq}`
    const mesh = this.createMesh({
      geometry,
      material,
      castShadow,
      receiveShadow,
      renderOrder,
      capacity,
      batchId,
      key,
      carryUserData: null,
    })
    const batch = new InstanceBatch({
      id: batchId,
      key,
      geometry,
      material,
      castShadow,
      receiveShadow,
      renderOrder,
      maxBatchSize,
      capacity,
      mesh,
    })
    this.batchByMesh.set(mesh, batch)
    batch.parent = options.parent ?? null
    if (batch.parent) batch.parent.add(mesh)

    this.batchesById.set(batch.id, batch)
    const list = this.batchesByKey.get(key)
    if (list) list.push(batch)
    else this.batchesByKey.set(key, [batch])
    return batch
  }

  /** Every live batch. */
  get batches(): InstanceBatch[] {
    return [...this.batchesById.values()]
  }

  /** First live batch with this key, or `null`. */
  getBatch(key: string): InstanceBatch | null {
    const list = this.batchesByKey.get(key)
    if (!list) return null
    for (const batch of list) if (!batch.disposed) return batch
    return null
  }

  /** Every live batch with this key (a full batch makes the next acquire open a second one). */
  getBatches(key: string): InstanceBatch[] {
    return (this.batchesByKey.get(key) ?? []).filter((batch) => !batch.disposed)
  }

  /** Batch that owns this `InstancedMesh`, or `null` for any other object. */
  batchForMesh(mesh: THREE.Object3D | null | undefined): InstanceBatch | null {
    if (!mesh || !(mesh as THREE.InstancedMesh).isInstancedMesh) return null
    return this.batchByMesh.get(mesh as THREE.InstancedMesh) ?? null
  }

  // -----------------------------------------------------------------------------------------------
  // Entity <-> slot
  // -----------------------------------------------------------------------------------------------

  /**
   * Put `entityId` into `batch` at `matrix` - adding a slot, or moving the slot it already owns.
   *
   * Returns the slot index, or {@link ASSIGN_REJECTED} when nothing was written: a non-finite matrix
   * (a rejected write never touches an existing slot), a batch at `maxBatchSize`, a disposed batch,
   * or an entity marked `mustDrawAlone`. Assigning into a different batch first releases the entity
   * from the old one.
   */
  assign(
    batch: InstanceBatch | null | undefined,
    entityId: string,
    matrix: THREE.Matrix4,
    options?: AssignOptions,
  ): number {
    if (!batch || batch.disposed) return this.reject()
    if (typeof entityId !== 'string' || entityId.length === 0) return this.reject()
    if (!isFiniteMatrix(matrix)) return this.reject()

    const binding = this.ensureBinding(entityId, options?.mesh ?? null)
    if (binding.mustDrawAlone) return this.reject()
    if (binding.batch && binding.batch !== batch) this.release(binding.batch, entityId)

    let slot = batch.slotOf.get(entityId)
    if (slot === undefined) {
      if (!this.ensureCapacity(batch, batch.count + 1)) return this.reject()
      slot = batch.count
      batch.count += 1
      batch.slotOwner[slot] = entityId
      batch.slotOf.set(entityId, slot)
      batch.boundsDirty = true
      batch.partitionDirty = true
    } else {
      this.noteInstanceExtent(batch, matrix)
    }

    this.writePoseRow(batch, slot, matrix)
    this.setSlotVisible(batch, slot, options?.visible !== false)

    if (!batch.mobileCompaction && slot + 1 > batch.drawCount) {
      batch.drawCount = slot + 1
      batch.mesh.count = batch.drawCount
    }

    binding.batch = batch
    binding.slot = slot
    binding.promoted = false
    binding.promotionReason = null
    binding.lastBatch = batch
    this.hideOwnMesh(binding)
    return slot
  }

  /** Remove `entityId` from `batch` (swap-with-last) and give it its own mesh back. */
  release(batch: InstanceBatch | null | undefined, entityId: string): boolean {
    if (!batch || batch.disposed) return false
    const slot = batch.slotOf.get(entityId)
    if (slot === undefined) return false

    const last = batch.count - 1
    const removedHidden = batch.hidden[slot] === 1
    if (slot !== last) {
      this.copySlot(batch, last, slot)
      const movedId = batch.slotOwner[last]
      batch.slotOwner[slot] = movedId
      if (movedId !== null) {
        batch.slotOf.set(movedId, slot)
        const moved = this.bindings.get(movedId)
        if (moved) moved.slot = slot
      }
    }
    if (removedHidden) batch.hiddenCount -= 1

    batch.slotOwner[last] = null
    batch.hidden[last] = 0
    batch.slotOf.delete(entityId)
    batch.count = last
    batch.partitionDirty = true
    if (batch.drawCount > last) batch.drawCount = last
    batch.mesh.count = batch.drawCount
    batch.boundsDirty = true

    const binding = this.bindings.get(entityId)
    if (binding) {
      binding.batch = null
      binding.slot = ASSIGN_REJECTED
      binding.lastBatch = batch
      this.restoreOwnMesh(binding)
    }
    return true
  }

  /** Slot `entityId` occupies in `batch`, or {@link ASSIGN_REJECTED}. */
  slotOf(batch: InstanceBatch | null | undefined, entityId: string): number {
    if (!batch || batch.disposed) return ASSIGN_REJECTED
    return batch.slotOf.get(entityId) ?? ASSIGN_REJECTED
  }

  /** Batch currently holding `entityId`, or `null`. */
  entityBatch(entityId: string): InstanceBatch | null {
    return this.bindings.get(entityId)?.batch ?? null
  }

  // -----------------------------------------------------------------------------------------------
  // Per-instance visibility (zero-scale policy)
  // -----------------------------------------------------------------------------------------------

  /**
   * Mark an instance as drawn or culled this frame.
   *
   * Culling writes a zero-scale row into the slot (the pose stays in `batch.pose`, so a show is a
   * 16-float copy). The slot index, the draw range and the pose are untouched, which keeps the
   * pick map and the batch bounding sphere valid. Optional `matrix` refreshes the pose first, for
   * callers that move a culled entity without re-assigning it.
   */
  setInstanceVisible(
    batch: InstanceBatch | null | undefined,
    entityId: string,
    visible: boolean,
    matrix?: THREE.Matrix4 | null,
  ): boolean {
    if (!batch || batch.disposed) return false
    const slot = batch.slotOf.get(entityId)
    if (slot === undefined) return false
    if (matrix) {
      if (!isFiniteMatrix(matrix)) {
        this.rejectAssignment()
        return false
      }
      this.writePoseRow(batch, slot, matrix)
      this.noteInstanceExtent(batch, matrix)
    }
    this.setSlotVisible(batch, slot, visible)
    return true
  }

  /** True when the instance is in the draw range and not zero-scaled. */
  isInstanceVisible(batch: InstanceBatch | null | undefined, entityId: string): boolean {
    if (!batch || batch.disposed) return false
    const slot = batch.slotOf.get(entityId)
    if (slot === undefined) return false
    return batch.hidden[slot] !== 1 && slot < batch.drawCount
  }

  /**
   * Draw-range hook for callers that want to submit only a prefix of the slots (an instancing budget,
   * an external compaction pass, an LOD slice). `count` is clamped to `[0, batch.count]`.
   *
   * This never rewrites matrices: slots outside the range keep their last assigned pose and simply
   * are not drawn, so raising the range again is safe. Per-instance culling is
   * {@link setInstanceVisible}, not this.
   */
  setBatchVisibleCount(batch: InstanceBatch | null | undefined, count: number): void {
    if (!batch || batch.disposed) return
    const clamped = Math.max(0, Math.min(Math.trunc(count), batch.count)) || 0
    batch.drawCount = clamped
    batch.mesh.count = clamped
  }

  /**
   * Mobile GPUs still process vertices for zero-scale rows. Pack visible instances into a prefix
   * when requested, updating the pick and entity bindings alongside the matrices.
   */
  setMobileCompaction(batch: InstanceBatch | null | undefined, enabled: boolean): void {
    if (!batch || batch.disposed) return
    if (!enabled) {
      if (batch.mobileCompaction) {
        batch.mobileCompaction = false
        batch.drawCount = batch.count
        batch.mesh.count = batch.count
        batch.boundsDirty = true
      }
      return
    }
    if (batch.mobileCompaction && !batch.partitionDirty) return
    batch.mobileCompaction = true
    let front = 0
    let back = batch.count - 1
    while (front < back) {
      while (front < back && batch.hidden[front] === 0) front += 1
      while (front < back && batch.hidden[back] === 1) back -= 1
      if (front < back) {
        this.swapSlots(batch, front, back)
        front += 1
        back -= 1
      }
    }
    batch.drawCount = batch.activeInstances
    batch.mesh.count = batch.drawCount
    batch.partitionDirty = false
  }

  // -----------------------------------------------------------------------------------------------
  // Promotion
  // -----------------------------------------------------------------------------------------------

  /** Register (or replace) the entity's own mesh, which promotion makes drawable again. */
  registerEntityMesh(
    entityId: string,
    mesh: THREE.Mesh | null,
    options?: { mustDrawAlone?: boolean },
  ): void {
    if (typeof entityId !== 'string' || entityId.length === 0) return
    this.ensureBinding(entityId, mesh)
    if (options?.mustDrawAlone) this.setMustDrawAlone(entityId, true)
  }

  /** Forget an entity, releasing its slot and restoring its mesh. */
  unregisterEntity(entityId: string): boolean {
    const binding = this.bindings.get(entityId)
    if (!binding) return false
    if (binding.batch) this.release(binding.batch, entityId)
    this.restoreOwnMesh(binding)
    this.bindings.delete(entityId)
    return true
  }

  /**
   * Take the entity out of its batch so its own `Mesh` draws again.
   *
   * Removes the instance (swap-with-last), restores the `visible` flag the mesh had before batching,
   * and does **not** touch the mesh transform: the registry owns the pose, this module only mirrored
   * it. Idempotent - a second call returns `false` and leaves the counters alone. Refused (returns
   * `false`) when the entity has no registered mesh, because dropping the instance would make the
   * entity disappear instead of promoting it.
   */
  promote(entityId: string, reason: PromotionReason = 'caller'): boolean {
    const binding = this.bindings.get(entityId)
    if (!binding) return false
    if (binding.promoted) return false
    if (!binding.mesh) {
      this.refusedPromotions += 1
      return false
    }
    const batch = binding.batch
    if (batch) {
      const slot = binding.slot
      if (slot >= 0 && slot < batch.count) {
        binding.lastMatrix ??= new THREE.Matrix4()
        binding.lastMatrix.fromArray(batch.pose, slot * 16)
      }
      this.release(batch, entityId)
      this.promotions += 1
    }
    binding.promoted = true
    binding.promotionReason = reason
    binding.batch = null
    binding.slot = ASSIGN_REJECTED
    return true
  }

  /**
   * Undo {@link promote}: put the entity back into the batch it left, reusing a slot. `matrix`
   * defaults to the pose captured at promotion, so the usual call is `restore(id)`.
   */
  restore(entityId: string, matrix?: THREE.Matrix4 | null): number {
    const binding = this.bindings.get(entityId)
    if (!binding || !binding.promoted) return this.reject()
    if (binding.mustDrawAlone) return this.reject()
    const batch = binding.lastBatch
    if (!batch || batch.disposed) return this.reject()
    const pose = matrix ?? binding.lastMatrix
    if (!pose || !isFiniteMatrix(pose)) return this.reject()
    return this.assign(batch, entityId, pose)
  }

  isPromoted(entityId: string): boolean {
    return this.bindings.get(entityId)?.promoted === true
  }

  promotionReason(entityId: string): PromotionReason | null {
    return this.bindings.get(entityId)?.promotionReason ?? null
  }

  /**
   * Mark an entity as "must draw alone". Setting it while the entity is batched promotes it;
   * while set, `assign` refuses the entity so no later batching pass can take it back.
   */
  setMustDrawAlone(entityId: string, value: boolean): boolean {
    const binding = this.bindings.get(entityId)
    if (!binding) return false
    if (binding.mustDrawAlone === value) return false
    binding.mustDrawAlone = value
    if (value && binding.batch) this.promote(entityId, 'mustDrawAlone')
    return true
  }

  isMustDrawAlone(entityId: string): boolean {
    return this.bindings.get(entityId)?.mustDrawAlone === true
  }

  // -----------------------------------------------------------------------------------------------
  // Bounds
  // -----------------------------------------------------------------------------------------------

  /** Force the next `updateBatchBounds` call to recompute (e.g. after a scale change). */
  invalidateBatchBounds(batch: InstanceBatch | null | undefined): void {
    if (batch && !batch.disposed) batch.boundsDirty = true
  }

  /**
   * Recompute the whole-batch bounding sphere when needed. Returns `true` when it recomputed.
   *
   * Cost is ~0.9 ms per 10 000 instances, so call it once per frame with `{ force }` only every N
   * frames (30 is a reasonable period) and let the dirty flag handle the rest.
   */
  updateBatchBounds(
    batch: InstanceBatch | null | undefined,
    options?: UpdateBoundsOptions,
  ): boolean {
    if (!batch || batch.disposed) return false
    if (!batch.boundsDirty && options?.force !== true) return false
    batch.mesh.computeBoundingSphere()
    batch.boundsDirty = false
    batch.boundsRecomputes += 1
    this.boundsRecomputes += 1
    return true
  }

  /** Recompute every dirty batch (or every batch with `{ force: true }`). Returns the count. */
  updateAllBatchBounds(options?: UpdateBoundsOptions): number {
    let recomputed = 0
    for (const batch of this.batchesById.values()) {
      if (this.updateBatchBounds(batch, options)) recomputed += 1
    }
    return recomputed
  }

  // -----------------------------------------------------------------------------------------------
  // Picking
  // -----------------------------------------------------------------------------------------------

  /**
   * Map a `raycaster` hit on a batch (`intersection.object` + `intersection.instanceId`) to the
   * caller's entity id.
   *
   * Returns `null` rather than a stale id for: an object that is not a batch, an out-of-range or
   * non-integer instance id, a slot outside the draw range, a zero-scale (culled) slot, and a
   * released slot.
   */
  resolvePick(
    instanceMesh: THREE.Object3D | null | undefined,
    instanceId: number | null | undefined,
  ): string | null {
    const batch = this.batchForMesh(instanceMesh)
    if (!batch) return null
    if (typeof instanceId !== 'number' || !Number.isInteger(instanceId)) return null
    if (instanceId < 0 || instanceId >= batch.drawCount) return null
    if (batch.hidden[instanceId] === 1) return null
    return batch.slotOwner[instanceId] ?? null
  }

  // -----------------------------------------------------------------------------------------------
  // Stats and teardown
  // -----------------------------------------------------------------------------------------------

  batchStats(): InstanceBatchStats {
    let batches = 0
    let instances = 0
    let activeInstances = 0
    let capacity = 0
    for (const batch of this.batchesById.values()) {
      batches += 1
      instances += batch.count
      activeInstances += batch.activeInstances
      capacity += batch.capacity
    }
    return {
      batches,
      instances,
      activeInstances,
      capacity,
      capacityGrowths: this.capacityGrowths,
      promotions: this.promotions,
      refusedPromotions: this.refusedPromotions,
      rejectedAssignments: this.rejectedAssignments,
      boundsRecomputes: this.boundsRecomputes,
      drawsSaved: instances - batches,
    }
  }

  /** Dispose one batch: restore its entities, free only its own `InstancedMesh` and buffers. */
  disposeBatch(batch: InstanceBatch | null | undefined): void {
    if (!batch || batch.disposed) return
    // Release the tail repeatedly: no swaps, so no slot is visited twice.
    while (batch.count > 0) {
      const id = batch.slotOwner[batch.count - 1]
      if (id !== null) {
        this.release(batch, id)
      } else {
        batch.count -= 1
        batch.slotOwner[batch.count] = null
      }
    }
    batch.disposed = true
    batch.drawCount = 0
    batch.mesh.count = 0
    this.batchesById.delete(batch.id)
    const list = this.batchesByKey.get(batch.key)
    if (list) {
      const index = list.indexOf(batch)
      if (index >= 0) list.splice(index, 1)
      if (list.length === 0) this.batchesByKey.delete(batch.key)
    }
    this.disposeBatchMesh(batch.mesh)
  }

  /** Dispose every batch and forget every entity. Geometry and material are never disposed here. */
  disposeAll(): void {
    for (const batch of [...this.batchesById.values()]) this.disposeBatch(batch)
    for (const binding of this.bindings.values()) this.restoreOwnMesh(binding)
    this.bindings.clear()
  }

  // -----------------------------------------------------------------------------------------------
  // Internals
  // -----------------------------------------------------------------------------------------------

  private reject(): number {
    this.rejectAssignment()
    return ASSIGN_REJECTED
  }

  private rejectAssignment(): void {
    this.rejectedAssignments += 1
  }

  private createMesh(options: {
    geometry: THREE.BufferGeometry
    material: THREE.Material
    castShadow: boolean
    receiveShadow: boolean
    renderOrder: number
    capacity: number
    batchId: string
    key: string
    carryUserData: Record<string, unknown> | null
  }): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(options.geometry, options.material, options.capacity)
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.count = 0
    mesh.castShadow = options.castShadow
    mesh.receiveShadow = options.receiveShadow
    mesh.renderOrder = options.renderOrder
    // Whole-batch frustum culling: one test per batch, not per instance.
    mesh.frustumCulled = true
    mesh.name = `instanceBatch:${options.key}`
    mesh.matrixAutoUpdate = false
    mesh.updateMatrix()
    mesh.userData = {
      ...(options.carryUserData ?? {}),
      instancingBatch: true,
      instanceBatchId: options.batchId,
      instanceBatchKey: options.key,
    }
    return mesh
  }

  private disposeBatchMesh(mesh: THREE.InstancedMesh): void {
    this.batchByMesh.delete(mesh)
    mesh.removeFromParent()
    // `InstancedMesh.dispose()` dispatches `dispose` (three's renderer frees the instanceMatrix /
    // instanceColor GPU buffers there) and never touches geometry or material, which the shared-asset
    // cache owns. This is the whole teardown contract in one call.
    mesh.dispose()
  }

  /**
   * Grow to at least `needed` slots, doubling (up to `maxBatchSize`). Returns `false` when the batch
   * cannot reach `needed`, leaving the batch untouched.
   */
  private ensureCapacity(batch: InstanceBatch, needed: number): boolean {
    if (needed <= batch.capacity) return true
    let next = batch.capacity
    while (next < needed) {
      const grown = Math.max(next + 1, Math.ceil(next * this.growthFactor))
      next = Math.min(grown, batch.maxBatchSize)
      if (next < needed && next >= batch.maxBatchSize) return false
    }
    if (next < needed) return false
    this.grow(batch, next)
    return true
  }

  private grow(batch: InstanceBatch, capacity: number): void {
    const old = batch.mesh
    const oldArray = old.instanceMatrix.array as Float32Array
    const copyRows = batch.count * 16

    const mesh = this.createMesh({
      geometry: batch.geometry,
      material: batch.material,
      castShadow: batch.castShadow,
      receiveShadow: batch.receiveShadow,
      renderOrder: batch.renderOrder,
      capacity,
      batchId: batch.id,
      key: batch.key,
      carryUserData: old.userData as Record<string, unknown>,
    })
    const newArray = mesh.instanceMatrix.array as Float32Array
    newArray.set(oldArray.subarray(0, copyRows), 0)
    mesh.count = batch.drawCount
    mesh.instanceMatrix.needsUpdate = true

    const pose = new Float32Array(capacity * 16)
    pose.set(batch.pose.subarray(0, copyRows))
    const hidden = new Uint8Array(capacity)
    hidden.set(batch.hidden.subarray(0, batch.count))
    batch.slotOwner.length = capacity
    for (let slot = batch.count; slot < capacity; slot += 1) batch.slotOwner[slot] = null

    const parent = batch.parent
    old.removeFromParent()
    this.batchByMesh.delete(old)
    if (parent) parent.add(mesh)

    batch.mesh = mesh
    batch.capacity = capacity
    batch.pose = pose
    batch.hidden = hidden
    batch.boundsDirty = true
    this.capacityGrowths += 1
    this.batchByMesh.set(mesh, batch)
    // Free only this batch's instance buffers; geometry and material belong to the shared cache.
    old.dispose()
  }

  private copySlot(batch: InstanceBatch, from: number, to: number): void {
    const poseFrom = from * 16
    const poseTo = to * 16
    for (let i = 0; i < 16; i += 1) batch.pose[poseTo + i] = batch.pose[poseFrom + i]
    batch.hidden[to] = batch.hidden[from]
    const array = batch.mesh.instanceMatrix.array as Float32Array
    for (let i = 0; i < 16; i += 1) array[poseTo + i] = array[poseFrom + i]
    batch.mesh.instanceMatrix.needsUpdate = true
  }

  private swapSlots(batch: InstanceBatch, a: number, b: number): void {
    const matrix = batch.mesh.instanceMatrix.array as Float32Array
    for (let i = 0; i < 16; i += 1) {
      const ai = a * 16 + i
      const bi = b * 16 + i
      const pose = batch.pose[ai]
      batch.pose[ai] = batch.pose[bi]
      batch.pose[bi] = pose
      const value = matrix[ai]
      matrix[ai] = matrix[bi]
      matrix[bi] = value
    }
    const hidden = batch.hidden[a]
    batch.hidden[a] = batch.hidden[b]
    batch.hidden[b] = hidden
    const ownerA = batch.slotOwner[a]
    const ownerB = batch.slotOwner[b]
    batch.slotOwner[a] = ownerB
    batch.slotOwner[b] = ownerA
    if (ownerA !== null) {
      batch.slotOf.set(ownerA, b)
      const binding = this.bindings.get(ownerA)
      if (binding) binding.slot = b
    }
    if (ownerB !== null) {
      batch.slotOf.set(ownerB, a)
      const binding = this.bindings.get(ownerB)
      if (binding) binding.slot = a
    }
    const color = batch.mesh.instanceColor
    if (color) {
      const values = color.array
      for (let i = 0; i < color.itemSize; i += 1) {
        const ai = a * color.itemSize + i
        const bi = b * color.itemSize + i
        const value = values[ai]
        values[ai] = values[bi]
        values[bi] = value
      }
      color.needsUpdate = true
    }
    batch.mesh.instanceMatrix.needsUpdate = true
  }

  private writePoseRow(batch: InstanceBatch, slot: number, matrix: THREE.Matrix4): void {
    const elements = matrix.elements
    const offset = slot * 16
    for (let i = 0; i < 16; i += 1) batch.pose[offset + i] = elements[i]
  }

  /**
   * Write the drawn row for a slot: the pose when visible, a zero-scale matrix when culled.
   *
   * A zero-scale row keeps the translation and zeros the 3x3 basis, so every triangle of that
   * instance collapses to one point: nothing rasterises, and a raycast against it misses because
   * the triangles have zero area.
   */
  private setSlotVisible(batch: InstanceBatch, slot: number, visible: boolean): void {
    const wasHidden = batch.hidden[slot] === 1
    if (wasHidden !== !visible) {
      batch.hidden[slot] = visible ? 0 : 1
      batch.hiddenCount += visible ? -1 : 1
      batch.partitionDirty = true
      if (visible) batch.boundsDirty = true
    }
    const offset = slot * 16
    const array = batch.mesh.instanceMatrix.array as Float32Array
    if (visible) {
      for (let i = 0; i < 16; i += 1) array[offset + i] = batch.pose[offset + i]
    } else {
      for (let i = 0; i < 12; i += 1) array[offset + i] = 0
      array[offset + 12] = batch.pose[offset + 12]
      array[offset + 13] = batch.pose[offset + 13]
      array[offset + 14] = batch.pose[offset + 14]
      array[offset + 15] = 1
    }
    batch.mesh.instanceMatrix.needsUpdate = true
  }

  /**
   * Grow-only bounds invalidation: the cached sphere is a superset that only needs recomputing when
   * an instance leaves it. Reads the translation column only - no decomposition, no sqrt.
   */
  private noteInstanceExtent(batch: InstanceBatch, matrix: THREE.Matrix4): void {
    if (batch.boundsDirty) return
    const sphere = batch.mesh.boundingSphere
    if (!sphere || sphere.radius <= 0) {
      batch.boundsDirty = true
      return
    }
    const e = matrix.elements
    const dx = e[12] - sphere.center.x
    const dy = e[13] - sphere.center.y
    const dz = e[14] - sphere.center.z
    if (dx * dx + dy * dy + dz * dz > sphere.radius * sphere.radius) batch.boundsDirty = true
  }

  private ensureBinding(entityId: string, mesh: THREE.Mesh | null): EntityBinding {
    let binding = this.bindings.get(entityId)
    if (!binding) {
      binding = {
        id: entityId,
        mesh,
        priorVisible: mesh ? mesh.visible : true,
        ownMeshHidden: false,
        batch: null,
        slot: ASSIGN_REJECTED,
        promoted: false,
        promotionReason: null,
        mustDrawAlone: false,
        lastMatrix: null,
        lastBatch: null,
      }
      this.bindings.set(entityId, binding)
      return binding
    }
    if (mesh && binding.mesh !== mesh) {
      binding.mesh = mesh
      if (binding.ownMeshHidden) mesh.visible = false
    }
    return binding
  }

  private hideOwnMesh(binding: EntityBinding): void {
    const mesh = binding.mesh
    if (!mesh) return
    if (!binding.ownMeshHidden) {
      binding.priorVisible = mesh.visible
      binding.ownMeshHidden = true
    }
    mesh.visible = false
  }

  private restoreOwnMesh(binding: EntityBinding): void {
    if (!binding.mesh || !binding.ownMeshHidden) return
    binding.mesh.visible = binding.priorVisible
    binding.ownMeshHidden = false
  }
}

function normalizePositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const rounded = Math.trunc(value)
  return rounded > 0 ? rounded : fallback
}

function isFiniteMatrix(matrix: THREE.Matrix4 | null | undefined): matrix is THREE.Matrix4 {
  if (!matrix || !matrix.elements) return false
  const elements = matrix.elements
  for (let i = 0; i < 16; i += 1) {
    if (!Number.isFinite(elements[i])) return false
  }
  return true
}

/** Create a batching manager. One per scene runtime. */
export function createInstanceBatchManager(
  options?: InstanceBatchManagerOptions,
): InstanceBatchManager {
  return new InstanceBatchManager(options)
}
