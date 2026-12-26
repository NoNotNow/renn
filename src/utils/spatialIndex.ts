/**
 * Uniform-grid spatial index over the XZ plane, for the render-item distance-culling pass.
 *
 * Module-only: no imports, no THREE / DOM / runtime coupling. Plain numbers in, plain
 * numbers out, so it is cheap to test and safe on the Node side of the app.
 *
 * ## Why a uniform grid (and not an octree or a BVH)
 *
 * Measured data (agent-context/perf-render-baseline.md): 10 000 render items, worlds of
 * 380-1700 m extent, dense clusters of *similar-sized* objects (forests, cities) plus a
 * smaller moving set, and a per-frame pass that must visit every item today (20-48 ns each,
 * 1.9-3.0 ms/frame at 10 000). Against that data:
 *
 * - **Load balance**: a regular grid has no empty-cell overhead when items cluster; the
 *   cells that clusters occupy are exactly the ones the cull query touches. An octree/BVH
 *   spends its budget on tree shape (splits, refits, rotations) for the same result.
 * - **Incremental updates**: `insert`/`update`/`remove` must be O(1)-ish because entities
 *   move a few centimetres per frame. Grid cell membership is two divisions; a dynamic
 *   AABB tree needs refit + rotation per move, and an octree needs node reclaim/merge on
 *   every crossing. The index therefore stays correct without a rebuild step.
 * - **Bounded-radius queries**: the cull pass asks "which items are near this point".
 *   With a grid that is "divide, hash-probe the overlapping cells, exact-test the bucket";
 *   the cost scales with the queried area, not with world size. A BVH query of a large
 *   radius (the 10%-of-world query in the scaling test) walks overlapping nodes at every
 *   depth, with far worse constants for a broad, shallow query.
 * - **Allocation-free cell queries**: buckets live in flat typed arrays, so a cell walk is
 *   pointer-free iteration with no per-node objects. A tree needs a per-node child array
 *   chase and, in JS, usually per-node objects or parallel arrays with worse locality.
 * - **Similar sizes**: uniform cells are balanced when objects are similar in size, which
 *   is the case here (variants share 3-30 m extents per world). A grid degrades with wildly
 *   heterogeneous sizes - that is what the subdivision counter below is for - and a BVH is
 *   the better structure when the query mix is dominated by rays, which the registry is not.
 *
 * ## Why 2D (XZ) and not 3D
 *
 * Renn worlds are wide and shallow: 380-1700 m across, tens of metres tall, and almost
 * everything stands on the ground, so a 3D grid would fragment the same item count over
 * mostly-empty Y slabs (worse cell occupancy for the same resolution) and triple the hash
 * slots. It would also not remove work from the caller: the cull predicate is *not* a
 * sphere test - it is a projected-pixel test per camera plus a hard distance cap
 * (`screenSpaceCulling.ts`), so the caller still evaluates each candidate in 3D. This index
 * is therefore a 2D candidate filter: it answers "which items' XZ footprint overlaps this
 * XZ region", exactly, and the caller supplies Y through its own radius/pose rule. The
 * `radius` argument of `insert`/`update` is the item's XZ footprint radius (half its world
 * AABB max edge is a good value - the same `worldSize`/2 the cull pass already caches).
 *
 * ## Overflow: occupancy-triggered subdivision (the "subdivision counter")
 *
 * A cell that holds more than `maxCellOccupancy` items would turn every query covering it
 * into a linear scan. When a cell crosses that threshold it is *refined in place* into four
 * sub-cells at the next level, and again on the next crossing, up to `maxDepth` levels
 * (`maxDepth: 4` = 16x16 sub-cells per grid cell, i.e. cellSize/16 resolution). Entries are
 * re-bucketed during the split; an item whose footprint straddles a split boundary stays in
 * the parent bucket (a "loose" bucket), which keeps the structure exact - nothing is ever
 * dropped or duplicated - while the parent only keeps the few items that are large relative
 * to the cell. A refined cell collapses back into a single bucket when its subtree shrinks
 * to `maxCellOccupancy / 2` items, so spawn-then-despawn churn does not leave a permanently
 * over-refined structure.
 *
 * Two consequences, both observable through `stats()`:
 * - `maxCellOccupancy` is soft: it is exceeded only by items that are large relative to the
 *   cell (straddlers), and `maxLevel` tells you whether the depth budget was enough.
 * - Items whose footprint spans more than `maxCellsPerItem` cells (a 5 km ground plane in a
 *   4 m grid) are not bucketed at all: they go on an "oversized" list that every query
 *   scans linearly. That list is expected to hold a handful of ground planes / huge walls;
 *   `stats().oversizedItems` makes it visible if a world puts hundreds of items there, in
 *   which case `cellSize` is too small for that world.
 *
 * ## Semantics
 *
 * - `id` is a caller-assigned dense integer (< 2^31 - 1). The registry owns the string
 *   entity id to numeric id mapping, so this module never hashes a string on the hot path.
 * - Queries are *exact for circle/rect overlap in XZ*: an item is returned when its
 *   footprint circle (`radius` around its centre) overlaps the query region. Candidate
 *   buckets are visited by bounding box and the exact overlap test runs per candidate, so
 *   the result is not a superset that the caller has to re-filter for correctness (it still
 *   has to apply Y / pixel rules, which are not XZ questions).
 * - Results are unique per query: an item spanning several cells is reported once.
 * - `out` is caller-provided and reused; results that do not fit are *counted*
 *   (`stats().truncatedQueries`), never silently dropped, and the return value is the number
 *   written, so a short buffer is visible rather than subtly wrong.
 * - Query work is bounded by the index size: a query covering more cells than the index
 *   occupies walks the live nodes instead of the queried area, so a world-sized rectangle
 *   cannot turn into a nested loop over millions of empty cells.
 */

/** Opaque `(slot, generation)` handle returned by {@link SpatialIndex.insert}. */
export type SpatialIndexHandle = number

/** Visitor for {@link SpatialIndex.forEachCell}. */
export type SpatialIndexCellVisitor = (id: number, x: number, z: number, radius: number) => void

export interface SpatialIndexOptions {
  /** Grid cell edge length in metres (world units). Sized to the cluster spacing. */
  cellSize: number
  /** Preallocated item slots. Grows by doubling; sizing it avoids warm-up growth. */
  initialCapacity?: number
  /** Items per cell before the cell subdivides. Default 64. */
  maxCellOccupancy?: number
  /** Subdivision levels below a grid cell (0 disables subdivision). Default 4. */
  maxDepth?: number
  /** Footprint cell count above which an item joins the oversized list. Default 256. */
  maxCellsPerItem?: number
}

/**
 * Diagnostics snapshot. Allocated on demand: `stats()` is not a hot path, everything else is.
 *
 * `cells` counts live nodes (grid cells plus subdivision cells), `occupiedCells` those with
 * at least one item of their own, `maxCellOccupancy` the largest own bucket.
 */
export interface SpatialIndexStats {
  cells: number
  items: number
  maxCellOccupancy: number
  occupiedCells: number
  rootCells: number
  refinedCells: number
  maxLevel: number
  oversizedItems: number
  subdivisions: number
  merges: number
  capacityGrowths: number
  truncatedQueries: number
  duplicateInserts: number
  rebuckets: number
  skippedUpdates: number
}

export interface SpatialIndex {
  /** Grid cell edge length in metres. */
  readonly cellSize: number
  /** Live item count. */
  readonly size: number

  /**
   * Insert (or reposition, see below) one item and return its handle, or -1 when the id or
   * coordinates are invalid (non-finite pose, id out of range).
   *
   * Duplicate ids are an upsert, not an error: inserting a live id moves that item to the
   * new pose, counts `stats().duplicateInserts`, and returns the *same* handle. The index
   * therefore cannot hold two items with one id and a self-healing caller cannot corrupt it.
   */
  insert(id: number, x: number, z: number, radius: number): SpatialIndexHandle

  /** Remove the item, freeing its slot and its cell entries. False for a stale handle. */
  remove(handle: SpatialIndexHandle): boolean

  /**
   * Move/resize an item, rewiring nothing when it is already bucketed where its new footprint
   * resolves (the common case: a few centimetres of movement inside one cell), and
   * re-bucketing as soon as its cell set changes - which includes crossing a *subdivision*
   * boundary inside a single grid cell, not just a grid-cell boundary. Returns false for a
   * stale handle or a non-finite pose.
   */
  update(handle: SpatialIndexHandle, x: number, z: number, radius: number): boolean

  /** Items whose footprint overlaps the XZ disc `(x, z, radius)`. Returns the count written. */
  querySphere(
    x: number,
    z: number,
    radius: number,
    out: Int32Array | number[],
  ): number

  /** Items whose footprint overlaps the XZ rectangle. Returns the count written. */
  queryAabb(
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    out: Int32Array | number[],
  ): number

  /**
   * Visit every item whose footprint overlaps the given root grid cell, once per call,
   * including oversized items (they belong to no cell, so they are tested against the cell
   * rectangle directly). Returns the number visited. `cellX`/`cellZ` are
   * `floor(world / cellSize)` indices, i.e. `Math.floor(x / cellSize)`.
   */
  forEachCell(cellX: number, cellZ: number, visit: SpatialIndexCellVisitor): number

  /** Diagnostics snapshot (allocates; do not call per frame per entity). */
  stats(): SpatialIndexStats

  /** Drop all items, keep the allocations so refilling is growth-free. */
  clear(): void

  /** Change the cell size. Rebuilds every cell in place; handles stay valid. */
  resize(cellSize: number): void
}

const DEFAULT_INITIAL_CAPACITY = 1024
const DEFAULT_MAX_CELL_OCCUPANCY = 64
const DEFAULT_MAX_DEPTH = 4
const DEFAULT_MAX_CELLS_PER_ITEM = 256

/** Handles are `generation * SLOT_LIMIT + slot` so a stale handle cannot hit a reused slot. */
const HANDLE_SLOT_LIMIT = 1 << 22
const GENERATION_LIMIT = 1 << 30

const MAP_EMPTY = -1
const MAP_TOMBSTONE = -2
const MAP_MAX_LOAD = 0.7

/** Floor division that is safe for negative coordinates; non-finite reads as 0. */
function cellIndex(value: number, invCellSize: number): number {
  const v = value * invCellSize
  if (!Number.isFinite(v)) return 0
  const f = Math.floor(v)
  // Keep indices far inside int32 so the hash map keys stay exact.
  if (f > 0x3fffffff) return 0x3fffffff
  if (f < -0x3fffffff) return -0x3fffffff
  return f
}

function normalizeRadius(radius: number): number {
  return Number.isFinite(radius) && radius > 0 ? radius : 0
}

function isUsableId(id: number): boolean {
  return Number.isInteger(id) && id >= 0 && id < 0x7ffffffe
}

class UniformGridSpatialIndex implements SpatialIndex {
  private _cellSize: number
  private invCellSize: number
  private readonly levelSize: Float64Array
  private readonly levelInv: Float64Array
  private readonly maxCellOccupancy: number
  private readonly maxDepth: number
  private readonly maxCellsPerItem: number

  // --- items: one slot per live item; slots are recycled through `itemFree` ---
  private itemId: Int32Array
  private itemX: Float64Array
  private itemZ: Float64Array
  private itemR: Float64Array
  private itemAlive: Uint8Array
  private itemGen: Int32Array
  private itemStamp: Int32Array
  private itemEntryHead: Int32Array
  private itemEntryCount: Int32Array
  private itemCellMinX: Int32Array
  private itemCellMaxX: Int32Array
  private itemCellMinZ: Int32Array
  private itemCellMaxZ: Int32Array
  private itemOversized: Uint8Array
  private itemCapacity = 0
  private itemCount = 0
  private itemFree: Int32Array
  private itemFreeCount = 0

  // --- entries: one per (item, node) pair, doubly linked into that node's bucket ---
  private entryItem: Int32Array
  private entryNode: Int32Array
  private entryNextCell: Int32Array
  private entryPrevCell: Int32Array
  private entryNextItem: Int32Array
  private entryCapacity = 0
  private entryFree: Int32Array
  private entryFreeCount = 0

  // --- nodes: grid cells and subdivision cells ---
  private nodeLevel: Int8Array
  private nodeIx: Int32Array
  private nodeIz: Int32Array
  private nodeHead: Int32Array
  private nodeTail: Int32Array
  private nodeOwn: Int32Array
  private nodeSubtree: Int32Array
  private nodeChild: Int32Array
  private nodeParent: Int32Array
  private nodeCapacity = 0
  private nodeUsed = 0
  private nodeLive = 0

  // --- node lookup: open addressing on (level, ix, iz) ---
  private mapIx: Int32Array
  private mapIz: Int32Array
  private mapLevel: Int8Array
  private mapNode: Int32Array
  private mapCapacity = 0
  private mapMask = 0
  private mapLive = 0
  private mapUsed = 0

  // --- id lookup: open addressing on `id + 1` ---
  private idKey: Int32Array
  private idVal: Int32Array
  private idCapacity = 0
  private idMask = 0
  private idLive = 0
  private idUsed = 0

  private oversizedHead = -1
  private oversizedCount = 0

  private stamp = 0
  private queryTruncated = false

  // --- diagnostics ---
  private subdivisions = 0
  private merges = 0
  private capacityGrowths = 0
  private truncatedQueries = 0
  private duplicateInserts = 0
  private rebuckets = 0
  private skippedUpdates = 0

  constructor(options: SpatialIndexOptions) {
    const cellSize = options.cellSize
    if (!(Number.isFinite(cellSize) && cellSize > 0)) {
      throw new RangeError('spatialIndex: cellSize must be a positive finite number')
    }
    this._cellSize = cellSize
    this.invCellSize = 1 / cellSize
    this.maxCellOccupancy = Math.max(1, Math.floor(options.maxCellOccupancy ?? DEFAULT_MAX_CELL_OCCUPANCY))
    this.maxDepth = Math.min(6, Math.max(0, Math.floor(options.maxDepth ?? DEFAULT_MAX_DEPTH)))
    this.maxCellsPerItem = Math.max(1, Math.floor(options.maxCellsPerItem ?? DEFAULT_MAX_CELLS_PER_ITEM))
    this.levelSize = new Float64Array(this.maxDepth + 1)
    this.levelInv = new Float64Array(this.maxDepth + 1)
    this.recomputeLevels()

    this.itemId = new Int32Array(0)
    this.itemX = new Float64Array(0)
    this.itemZ = new Float64Array(0)
    this.itemR = new Float64Array(0)
    this.itemAlive = new Uint8Array(0)
    this.itemGen = new Int32Array(0)
    this.itemStamp = new Int32Array(0)
    this.itemEntryHead = new Int32Array(0)
    this.itemEntryCount = new Int32Array(0)
    this.itemCellMinX = new Int32Array(0)
    this.itemCellMaxX = new Int32Array(0)
    this.itemCellMinZ = new Int32Array(0)
    this.itemCellMaxZ = new Int32Array(0)
    this.itemOversized = new Uint8Array(0)
    this.itemFree = new Int32Array(0)

    this.entryItem = new Int32Array(0)
    this.entryNode = new Int32Array(0)
    this.entryNextCell = new Int32Array(0)
    this.entryPrevCell = new Int32Array(0)
    this.entryNextItem = new Int32Array(0)
    this.entryFree = new Int32Array(0)

    this.nodeLevel = new Int8Array(0)
    this.nodeIx = new Int32Array(0)
    this.nodeIz = new Int32Array(0)
    this.nodeHead = new Int32Array(0)
    this.nodeTail = new Int32Array(0)
    this.nodeOwn = new Int32Array(0)
    this.nodeSubtree = new Int32Array(0)
    this.nodeChild = new Int32Array(0)
    this.nodeParent = new Int32Array(0)

    this.mapIx = new Int32Array(0)
    this.mapIz = new Int32Array(0)
    this.mapLevel = new Int8Array(0)
    this.mapNode = new Int32Array(0)

    this.idKey = new Int32Array(0)
    this.idVal = new Int32Array(0)

    const initialCapacity = Math.max(1, Math.floor(options.initialCapacity ?? DEFAULT_INITIAL_CAPACITY))
    this.growItems(initialCapacity)
    this.growEntries(initialCapacity * 4)
    this.growNodes(4)
    this.growMap(64)
    this.growIdMap(64)
  }

  get cellSize(): number {
    return this._cellSize
  }

  get size(): number {
    return this.itemCount
  }

  // -----------------------------------------------------------------------------------
  // Storage growth (the only allocation path; counters are exposed through stats())
  // -----------------------------------------------------------------------------------

  private recomputeLevels(): void {
    for (let level = 0; level <= this.maxDepth; level++) {
      const n = 1 << level
      this.levelSize[level] = this._cellSize / n
      this.levelInv[level] = n / this._cellSize
    }
  }

  private growItems(needed: number): void {
    if (needed <= this.itemCapacity) return
    let capacity = Math.max(1, this.itemCapacity)
    while (capacity < needed) capacity *= 2
    if (capacity > HANDLE_SLOT_LIMIT) {
      throw new RangeError('spatialIndex: item capacity exhausted (HANDLE_SLOT_LIMIT)')
    }

    this.itemId = growInts(this.itemId, capacity)
    this.itemX = growFloats(this.itemX, capacity)
    this.itemZ = growFloats(this.itemZ, capacity)
    this.itemR = growFloats(this.itemR, capacity)
    this.itemAlive = growBytes(this.itemAlive, capacity)
    this.itemGen = growInts(this.itemGen, capacity)
    this.itemStamp = growInts(this.itemStamp, capacity)
    this.itemEntryHead = growInts(this.itemEntryHead, capacity)
    this.itemEntryCount = growInts(this.itemEntryCount, capacity)
    this.itemCellMinX = growInts(this.itemCellMinX, capacity)
    this.itemCellMaxX = growInts(this.itemCellMaxX, capacity)
    this.itemCellMinZ = growInts(this.itemCellMinZ, capacity)
    this.itemCellMaxZ = growInts(this.itemCellMaxZ, capacity)
    this.itemOversized = growBytes(this.itemOversized, capacity)
    this.itemFree = growInts(this.itemFree, capacity)

    for (let slot = this.itemCapacity; slot < capacity; slot++) {
      this.itemFree[this.itemFreeCount++] = slot
    }
    this.itemCapacity = capacity
    this.capacityGrowths++
  }

  private growEntries(needed: number): void {
    if (needed <= this.entryCapacity) return
    let capacity = Math.max(1, this.entryCapacity)
    while (capacity < needed) capacity *= 2

    this.entryItem = growInts(this.entryItem, capacity)
    this.entryNode = growInts(this.entryNode, capacity)
    this.entryNextCell = growInts(this.entryNextCell, capacity)
    this.entryPrevCell = growInts(this.entryPrevCell, capacity)
    this.entryNextItem = growInts(this.entryNextItem, capacity)
    this.entryFree = growInts(this.entryFree, capacity)

    for (let entry = this.entryCapacity; entry < capacity; entry++) {
      this.entryFree[this.entryFreeCount++] = entry
    }
    this.entryCapacity = capacity
    this.capacityGrowths++
  }

  private growNodes(needed: number): void {
    if (needed <= this.nodeCapacity) return
    let capacity = Math.max(4, this.nodeCapacity)
    while (capacity < needed) capacity *= 2

    this.nodeLevel = growInt8s(this.nodeLevel, capacity)
    this.nodeIx = growInts(this.nodeIx, capacity)
    this.nodeIz = growInts(this.nodeIz, capacity)
    this.nodeHead = growInts(this.nodeHead, capacity)
    this.nodeTail = growInts(this.nodeTail, capacity)
    this.nodeOwn = growInts(this.nodeOwn, capacity)
    this.nodeSubtree = growInts(this.nodeSubtree, capacity)
    this.nodeChild = growInts(this.nodeChild, capacity)
    this.nodeParent = growInts(this.nodeParent, capacity)
    for (let node = this.nodeCapacity; node < capacity; node++) {
      this.nodeHead[node] = -1
      this.nodeTail[node] = -1
      this.nodeChild[node] = -1
      this.nodeParent[node] = -1
      this.nodeLevel[node] = -1
    }
    this.nodeCapacity = capacity
    this.capacityGrowths++
  }

  private growMap(minCapacity: number): void {
    let capacity = Math.max(16, this.mapCapacity)
    while (capacity < minCapacity) capacity *= 2
    const oldIx = this.mapIx
    const oldIz = this.mapIz
    const oldLevel = this.mapLevel
    const oldNode = this.mapNode
    const oldCapacity = this.mapCapacity

    this.mapIx = new Int32Array(capacity)
    this.mapIz = new Int32Array(capacity)
    this.mapLevel = new Int8Array(capacity)
    this.mapNode = new Int32Array(capacity).fill(MAP_EMPTY)
    this.mapCapacity = capacity
    this.mapMask = capacity - 1
    this.mapLive = 0
    this.mapUsed = 0

    for (let i = 0; i < oldCapacity; i++) {
      const node = oldNode[i]
      if (node < 0) continue
      this.mapInsert(oldLevel[i], oldIx[i], oldIz[i], node)
    }
    if (oldCapacity > 0) this.capacityGrowths++
  }

  private growIdMap(minCapacity: number): void {
    let capacity = Math.max(16, this.idCapacity)
    while (capacity < minCapacity) capacity *= 2
    const oldKey = this.idKey
    const oldVal = this.idVal
    const oldCapacity = this.idCapacity

    this.idKey = new Int32Array(capacity)
    this.idVal = new Int32Array(capacity)
    this.idCapacity = capacity
    this.idMask = capacity - 1
    this.idLive = 0
    this.idUsed = 0

    for (let i = 0; i < oldCapacity; i++) {
      const key = oldKey[i]
      if (key <= 0) continue
      this.idPut(key - 1, oldVal[i] - 1)
    }
    if (oldCapacity > 0) this.capacityGrowths++
  }

  // -----------------------------------------------------------------------------------
  // Node lookup
  // -----------------------------------------------------------------------------------

  private mapHash(level: number, ix: number, iz: number): number {
    let h = Math.imul(ix, 0x9e3779b1) ^ Math.imul(iz, 0x85ebca6b) ^ Math.imul(level + 1, 0xc2b2ae35)
    h ^= h >>> 15
    h = Math.imul(h, 0x2545f491)
    h ^= h >>> 13
    return h >>> 0
  }

  private findNode(level: number, ix: number, iz: number): number {
    let i = this.mapHash(level, ix, iz) & this.mapMask
    for (;;) {
      const node = this.mapNode[i]
      if (node === MAP_EMPTY) return -1
      if (node >= 0 && this.mapLevel[i] === level && this.mapIx[i] === ix && this.mapIz[i] === iz) {
        return node
      }
      i = (i + 1) & this.mapMask
    }
  }

  private mapInsert(level: number, ix: number, iz: number, node: number): void {
    if ((this.mapUsed + 1) * (1 / MAP_MAX_LOAD) > this.mapCapacity) {
      this.growMap(this.mapCapacity + 1)
    }
    let i = this.mapHash(level, ix, iz) & this.mapMask
    for (;;) {
      const existing = this.mapNode[i]
      if (existing < 0) {
        if (existing === MAP_EMPTY) this.mapUsed++
        this.mapNode[i] = node
        this.mapIx[i] = ix
        this.mapIz[i] = iz
        this.mapLevel[i] = level
        this.mapLive++
        return
      }
      i = (i + 1) & this.mapMask
    }
  }

  private mapDelete(level: number, ix: number, iz: number): void {
    let i = this.mapHash(level, ix, iz) & this.mapMask
    for (;;) {
      const node = this.mapNode[i]
      if (node === MAP_EMPTY) return
      if (node >= 0 && this.mapLevel[i] === level && this.mapIx[i] === ix && this.mapIz[i] === iz) {
        this.mapNode[i] = MAP_TOMBSTONE
        this.mapLive--
        return
      }
      i = (i + 1) & this.mapMask
    }
  }

  private nodeFor(level: number, ix: number, iz: number, parent: number): number {
    const existing = this.findNode(level, ix, iz)
    if (existing >= 0) return existing
    if (this.nodeUsed + 1 > this.nodeCapacity) this.growNodes(this.nodeUsed + 1)
    const node = this.nodeUsed++
    this.nodeLevel[node] = level
    this.nodeIx[node] = ix
    this.nodeIz[node] = iz
    this.nodeHead[node] = -1
    this.nodeTail[node] = -1
    this.nodeOwn[node] = 0
    this.nodeSubtree[node] = 0
    this.nodeChild[node] = -1
    this.nodeParent[node] = parent
    this.nodeLive++
    this.mapInsert(level, ix, iz, node)
    return node
  }

  /** Allocate a contiguous block of four child nodes (index `base + (dx + 2 * dz)`). */
  private allocNodeBlock(): number {
    if (this.nodeUsed + 4 > this.nodeCapacity) this.growNodes(this.nodeUsed + 4)
    const base = this.nodeUsed
    this.nodeUsed += 4
    this.nodeLive += 4
    for (let k = 0; k < 4; k++) {
      const node = base + k
      this.nodeHead[node] = -1
      this.nodeTail[node] = -1
      this.nodeOwn[node] = 0
      this.nodeSubtree[node] = 0
      this.nodeChild[node] = -1
    }
    return base
  }

  // -----------------------------------------------------------------------------------
  // id lookup
  // -----------------------------------------------------------------------------------

  private idGet(id: number): number {
    const key = id + 1
    let i = Math.imul(key, 0x9e3779b1) & this.idMask
    for (;;) {
      const stored = this.idKey[i]
      if (stored === 0) return -1
      if (stored === key) return this.idVal[i] - 1
      i = (i + 1) & this.idMask
    }
  }

  private idPut(id: number, slot: number): void {
    if ((this.idUsed + 1) * (1 / MAP_MAX_LOAD) > this.idCapacity) {
      this.growIdMap(this.idCapacity + 1)
    }
    const key = id + 1
    let i = Math.imul(key, 0x9e3779b1) & this.idMask
    for (;;) {
      const stored = this.idKey[i]
      if (stored === 0 || stored === key) {
        if (stored === 0) this.idUsed++
        this.idKey[i] = key
        this.idVal[i] = slot + 1
        this.idLive++
        return
      }
      if (stored === -1) {
        this.idKey[i] = key
        this.idVal[i] = slot + 1
        this.idLive++
        return
      }
      i = (i + 1) & this.idMask
    }
  }

  private idDelete(id: number): void {
    const key = id + 1
    let i = Math.imul(key, 0x9e3779b1) & this.idMask
    for (;;) {
      const stored = this.idKey[i]
      if (stored === 0) return
      if (stored === key) {
        this.idKey[i] = -1
        this.idLive--
        return
      }
      i = (i + 1) & this.idMask
    }
  }

  // -----------------------------------------------------------------------------------
  // Item slot / entry bookkeeping
  // -----------------------------------------------------------------------------------

  private allocSlot(): number {
    if (this.itemFreeCount === 0) {
      this.growItems(this.itemCapacity + 1)
      if (this.itemFreeCount === 0) return -1
    }
    const slot = this.itemFree[--this.itemFreeCount]
    this.itemAlive[slot] = 1
    this.itemEntryHead[slot] = -1
    this.itemEntryCount[slot] = 0
    this.itemOversized[slot] = 0
    this.itemStamp[slot] = 0
    this.itemGen[slot] = (this.itemGen[slot] + 1) % GENERATION_LIMIT
    this.itemCount++
    return slot
  }

  private encodeHandle(slot: number): number {
    return this.itemGen[slot] * HANDLE_SLOT_LIMIT + slot
  }

  private decodeSlot(handle: number): number {
    if (!Number.isFinite(handle) || handle < 0) return -1
    const slot = handle % HANDLE_SLOT_LIMIT
    const generation = (handle - slot) / HANDLE_SLOT_LIMIT
    if (!Number.isInteger(slot) || slot >= this.itemCapacity) return -1
    if (!this.itemAlive[slot]) return -1
    if (this.itemGen[slot] !== generation) return -1
    return slot
  }

  private allocEntry(): number {
    if (this.entryFreeCount === 0) {
      this.growEntries(this.entryCapacity + 1)
      if (this.entryFreeCount === 0) return -1
    }
    const entry = this.entryFree[--this.entryFreeCount]
    this.entryNextItem[entry] = -1
    this.entryNextCell[entry] = -1
    this.entryPrevCell[entry] = -1
    return entry
  }

  private freeEntry(entry: number): void {
    this.entryFree[this.entryFreeCount++] = entry
  }

  private appendToNode(node: number, entry: number): void {
    this.entryNextCell[entry] = -1
    const tail = this.nodeTail[node]
    this.entryPrevCell[entry] = tail
    if (tail >= 0) this.entryNextCell[tail] = entry
    else this.nodeHead[node] = entry
    this.nodeTail[node] = entry
  }

  private unlinkFromNode(node: number, entry: number): void {
    const prev = this.entryPrevCell[entry]
    const next = this.entryNextCell[entry]
    if (prev >= 0) this.entryNextCell[prev] = next
    else this.nodeHead[node] = next
    if (next >= 0) this.entryPrevCell[next] = prev
    else this.nodeTail[node] = prev
    this.entryNextCell[entry] = -1
    this.entryPrevCell[entry] = -1
  }

  private addSubtree(node: number, delta: number): void {
    for (let n = node; n >= 0; n = this.nodeParent[n]) this.nodeSubtree[n] += delta
  }

  // -----------------------------------------------------------------------------------
  // Placement
  // -----------------------------------------------------------------------------------

  /** Bucket cell range of an item's XZ footprint, written into the item's range fields. */
  private writeCellRange(slot: number, x: number, z: number, radius: number): number {
    const minX = cellIndex(x - radius, this.invCellSize)
    const maxX = cellIndex(x + radius, this.invCellSize)
    const minZ = cellIndex(z - radius, this.invCellSize)
    const maxZ = cellIndex(z + radius, this.invCellSize)
    this.itemCellMinX[slot] = minX
    this.itemCellMaxX[slot] = maxX
    this.itemCellMinZ[slot] = minZ
    this.itemCellMaxZ[slot] = maxZ
    return (maxX - minX + 1) * (maxZ - minZ + 1)
  }

  /**
   * Descend from `start` into the subdivision child that fully contains the item's footprint,
   * or stop at `start` when the footprint straddles a split boundary or the node is a leaf.
   */
  private resolveFrom(start: number, slot: number): number {
    let node = start
    const radius = this.itemR[slot]
    const minX = this.itemX[slot] - radius
    const maxX = this.itemX[slot] + radius
    const minZ = this.itemZ[slot] - radius
    const maxZ = this.itemZ[slot] + radius
    for (;;) {
      const base = this.nodeChild[node]
      if (base < 0) return node
      const level = this.nodeLevel[node] + 1
      const inv = this.levelInv[level]
      const sxMin = cellIndex(minX, inv)
      const sxMax = cellIndex(maxX, inv)
      if (sxMin !== sxMax) return node
      const szMin = cellIndex(minZ, inv)
      const szMax = cellIndex(maxZ, inv)
      if (szMin !== szMax) return node
      const dx = sxMin - this.nodeIx[node] * 2
      const dz = szMin - this.nodeIz[node] * 2
      if (dx < 0 || dx > 1 || dz < 0 || dz > 1) return node
      node = base + dx + (dz << 1)
    }
  }

  /** Insert one item's entries; `slot` fields must already hold the new pose. */
  private placeItem(slot: number): void {
    const x = this.itemX[slot]
    const z = this.itemZ[slot]
    const radius = this.itemR[slot]
    const cells = this.writeCellRange(slot, x, z, radius)

    if (cells > this.maxCellsPerItem) {
      const entry = this.allocEntry()
      if (entry < 0) return
      this.entryItem[entry] = slot
      this.entryNode[entry] = -1
      this.entryNextItem[entry] = this.itemEntryHead[slot]
      this.itemEntryHead[slot] = entry
      this.itemEntryCount[slot] = 1
      this.entryNextCell[entry] = this.oversizedHead
      this.entryPrevCell[entry] = -1
      if (this.oversizedHead >= 0) this.entryPrevCell[this.oversizedHead] = entry
      this.oversizedHead = entry
      this.itemOversized[slot] = 1
      this.oversizedCount++
      return
    }

    for (let cz = this.itemCellMinZ[slot]; cz <= this.itemCellMaxZ[slot]; cz++) {
      for (let cx = this.itemCellMinX[slot]; cx <= this.itemCellMaxX[slot]; cx++) {
        const root = this.nodeFor(0, cx, cz, -1)
        const target = this.resolveFrom(root, slot)
        this.insertEntry(slot, target)
      }
    }
  }

  private insertEntry(slot: number, node: number): void {
    const entry = this.allocEntry()
    if (entry < 0) return
    this.entryItem[entry] = slot
    this.entryNode[entry] = node
    this.entryNextItem[entry] = this.itemEntryHead[slot]
    this.itemEntryHead[slot] = entry
    this.itemEntryCount[slot]++
    this.appendToNode(node, entry)
    this.nodeOwn[node]++
    this.addSubtree(node, 1)
    if (this.nodeOwn[node] > this.maxCellOccupancy) this.refineNode(node)
  }

  /** Move an entry between nodes of the same subtree (used by refinement). */
  private moveEntry(entry: number, from: number, to: number): void {
    this.unlinkFromNode(from, entry)
    this.appendToNode(to, entry)
    this.entryNode[entry] = to
    this.nodeOwn[from]--
    this.nodeOwn[to]++
    // `from` keeps its subtree count (the item stays inside it); the nodes on the path
    // down to `to` each gain one.
    for (let n = to; n !== from; n = this.nodeParent[n]) this.nodeSubtree[n]++
  }

  private clearItemEntries(slot: number, allowCollapse: boolean): void {
    let entry = this.itemEntryHead[slot]
    while (entry >= 0) {
      const next = this.entryNextItem[entry]
      const node = this.entryNode[entry]
      if (node >= 0) {
        this.unlinkFromNode(node, entry)
        this.nodeOwn[node]--
        this.addSubtree(node, -1)
        this.freeEntry(entry)
        if (allowCollapse) this.maybeCollapse(node)
      } else {
        const prev = this.entryPrevCell[entry]
        const nextCell = this.entryNextCell[entry]
        if (prev >= 0) this.entryNextCell[prev] = nextCell
        else this.oversizedHead = nextCell
        if (nextCell >= 0) this.entryPrevCell[nextCell] = prev
        this.freeEntry(entry)
        this.oversizedCount--
        this.itemOversized[slot] = 0
      }
      entry = next
    }
    this.itemEntryHead[slot] = -1
    this.itemEntryCount[slot] = 0
  }

  // -----------------------------------------------------------------------------------
  // Overflow handling: subdivision and collapse
  // -----------------------------------------------------------------------------------

  private refineNode(node: number): void {
    const level = this.nodeLevel[node]
    if (level < 0 || level >= this.maxDepth) return
    if (this.nodeChild[node] >= 0) return

    const base = this.allocNodeBlock()
    const childLevel = level + 1
    const parentIx = this.nodeIx[node]
    const parentIz = this.nodeIz[node]
    for (let k = 0; k < 4; k++) {
      const child = base + k
      const ix = parentIx * 2 + (k & 1)
      const iz = parentIz * 2 + (k >> 1)
      this.nodeLevel[child] = childLevel
      this.nodeIx[child] = ix
      this.nodeIz[child] = iz
      this.nodeParent[child] = node
      this.mapInsert(childLevel, ix, iz, child)
    }
    this.nodeChild[node] = base
    this.subdivisions++

    let entry = this.nodeHead[node]
    while (entry >= 0) {
      const next = this.entryNextCell[entry]
      const slot = this.entryItem[entry]
      const target = this.resolveFrom(node, slot)
      if (target !== node) this.moveEntry(entry, node, target)
      entry = next
    }

    for (let k = 0; k < 4; k++) {
      const child = base + k
      if (this.nodeOwn[child] > this.maxCellOccupancy) this.refineNode(child)
    }
  }

  private maybeCollapse(node: number): void {
    const threshold = this.maxCellOccupancy >> 1
    for (let n = node; n >= 0; n = this.nodeParent[n]) {
      if (this.nodeChild[n] >= 0 && this.nodeSubtree[n] <= threshold) this.collapseNode(n)
    }
  }

  private collapseNode(node: number): void {
    const base = this.nodeChild[node]
    if (base < 0) return
    for (let k = 0; k < 4; k++) {
      const child = base + k
      this.collapseNode(child)
      let entry = this.nodeHead[child]
      while (entry >= 0) {
        const next = this.entryNextCell[entry]
        this.entryNode[entry] = node
        this.appendToNode(node, entry)
        this.nodeOwn[node]++
        entry = next
      }
      this.nodeOwn[child] = 0
      this.nodeSubtree[child] = 0
      this.nodeHead[child] = -1
      this.nodeTail[child] = -1
      this.nodeChild[child] = -1
      this.mapDelete(this.nodeLevel[child], this.nodeIx[child], this.nodeIz[child])
      this.nodeLevel[child] = -1
      this.nodeLive--
    }
    this.nodeChild[node] = -1
    this.merges++
  }

  // -----------------------------------------------------------------------------------
  // Public API
  // -----------------------------------------------------------------------------------

  insert(id: number, x: number, z: number, radius: number): SpatialIndexHandle {
    if (!isUsableId(id)) return -1
    if (!Number.isFinite(x) || !Number.isFinite(z)) return -1
    const r = normalizeRadius(radius)

    const existing = this.idGet(id)
    if (existing >= 0) {
      // Upsert: one item per id, always. See the interface comment.
      this.duplicateInserts++
      this.itemX[existing] = x
      this.itemZ[existing] = z
      this.itemR[existing] = r
      this.clearItemEntries(existing, true)
      this.placeItem(existing)
      return this.encodeHandle(existing)
    }

    const slot = this.allocSlot()
    if (slot < 0) return -1
    this.itemId[slot] = id
    this.itemX[slot] = x
    this.itemZ[slot] = z
    this.itemR[slot] = r
    this.idPut(id, slot)
    this.placeItem(slot)
    return this.encodeHandle(slot)
  }

  remove(handle: SpatialIndexHandle): boolean {
    const slot = this.decodeSlot(handle)
    if (slot < 0) return false
    this.clearItemEntries(slot, true)
    this.idDelete(this.itemId[slot])
    this.itemAlive[slot] = 0
    this.itemFree[this.itemFreeCount++] = slot
    this.itemCount--
    return true
  }

  update(handle: SpatialIndexHandle, x: number, z: number, radius: number): boolean {
    const slot = this.decodeSlot(handle)
    if (slot < 0) return false
    if (!Number.isFinite(x) || !Number.isFinite(z)) return false
    const r = normalizeRadius(radius)

    const wasOversized = this.itemOversized[slot] === 1
    const wasMinX = this.itemCellMinX[slot]
    const wasMaxX = this.itemCellMaxX[slot]
    const wasMinZ = this.itemCellMinZ[slot]
    const wasMaxZ = this.itemCellMaxZ[slot]
    this.itemX[slot] = x
    this.itemZ[slot] = z
    this.itemR[slot] = r
    const cells = this.writeCellRange(slot, x, z, r)
    const isOversized = cells > this.maxCellsPerItem

    if (isOversized) {
      if (wasOversized) {
        // Still on the oversized list: nothing to re-bucket.
        this.skippedUpdates++
        return true
      }
      this.clearItemEntries(slot, true)
      this.placeItem(slot)
      this.rebuckets++
      return true
    }

    if (wasOversized) {
      this.clearItemEntries(slot, true)
      this.placeItem(slot)
      this.rebuckets++
      return true
    }

    // The item is still bucketed correctly when its footprint sits in the same grid cells as
    // before and every bucket it occupies is the node that footprint resolves to now. A small
    // move in one cell rewires nothing; a move across a grid-cell line re-buckets here, and so
    // does a move across a *subdivision* line inside one cell (the case a grid-cell comparison
    // alone misses, because the root cell set is unchanged).
    if (
      this.itemCellMinX[slot] === wasMinX &&
      this.itemCellMaxX[slot] === wasMaxX &&
      this.itemCellMinZ[slot] === wasMinZ &&
      this.itemCellMaxZ[slot] === wasMaxZ &&
      this.entriesResolveToCurrentNodes(slot)
    ) {
      this.skippedUpdates++
      return true
    }
    this.clearItemEntries(slot, true)
    this.placeItem(slot)
    this.rebuckets++
    return true
  }

  /**
   * True when each of the item's buckets is the node its footprint resolves to right now.
   *
   * Buckets are only visited by queries that overlap them, so a stale placement is a
   * *missing* result rather than an extra candidate - which is why this compares against the
   * resolution instead of only testing containment. No hash lookups: the node is known, and
   * walking to its root is at most `maxDepth` steps.
   */
  private entriesResolveToCurrentNodes(slot: number): boolean {
    if (this.itemEntryCount[slot] === 0) return false
    for (let entry = this.itemEntryHead[slot]; entry >= 0; entry = this.entryNextItem[entry]) {
      const node = this.entryNode[entry]
      if (node < 0) return false
      let root = node
      while (this.nodeParent[root] >= 0) root = this.nodeParent[root]
      if (this.resolveFrom(root, slot) !== node) return false
    }
    return true
  }

  querySphere(x: number, z: number, radius: number, out: Int32Array | number[]): number {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return 0
    const r = normalizeRadius(radius)
    const stamp = this.nextStamp()
    const outLen = out.length
    let written = 0

    for (let entry = this.oversizedHead; entry >= 0; entry = this.entryNextCell[entry]) {
      const slot = this.entryItem[entry]
      const dx = this.itemX[slot] - x
      const dz = this.itemZ[slot] - z
      const reach = r + this.itemR[slot]
      if (dx * dx + dz * dz > reach * reach) continue
      this.itemStamp[slot] = stamp
      if (written < outLen) out[written++] = this.itemId[slot]
      else this.queryTruncated = true
    }

    const minX = cellIndex(x - r, this.invCellSize)
    const maxX = cellIndex(x + r, this.invCellSize)
    const minZ = cellIndex(z - r, this.invCellSize)
    const maxZ = cellIndex(z + r, this.invCellSize)

    if ((maxX - minX + 1) * (maxZ - minZ + 1) > this.nodeLive) {
      // The query covers more cells than the index occupies: walking the nodes is bounded by
      // the index size instead of by the queried area (and cannot loop over a world-sized box).
      for (let node = 0; node < this.nodeUsed; node++) {
        if (this.nodeLevel[node] < 0 || this.nodeOwn[node] === 0) continue
        written = this.scanSphereBucket(node, x, z, r, stamp, out, outLen, written)
      }
    } else {
      for (let cz = minZ; cz <= maxZ; cz++) {
        for (let cx = minX; cx <= maxX; cx++) {
          const root = this.findNode(0, cx, cz)
          if (root < 0) continue
          written = this.collectSphere(root, x, z, r, stamp, out, outLen, written)
        }
      }
    }

    if (this.queryTruncated) {
      this.truncatedQueries++
      this.queryTruncated = false
    }
    return written
  }

  /** Exact disc test over one node's own bucket. */
  private scanSphereBucket(
    node: number,
    qx: number,
    qz: number,
    qr: number,
    stamp: number,
    out: Int32Array | number[],
    outLen: number,
    written: number,
  ): number {
    let w = written
    for (let entry = this.nodeHead[node]; entry >= 0; entry = this.entryNextCell[entry]) {
      const slot = this.entryItem[entry]
      if (this.itemStamp[slot] === stamp) continue
      const dx = this.itemX[slot] - qx
      const dz = this.itemZ[slot] - qz
      const reach = qr + this.itemR[slot]
      if (dx * dx + dz * dz > reach * reach) continue
      this.itemStamp[slot] = stamp
      if (w < outLen) out[w++] = this.itemId[slot]
      else this.queryTruncated = true
    }
    return w
  }

  private collectSphere(
    node: number,
    qx: number,
    qz: number,
    qr: number,
    stamp: number,
    out: Int32Array | number[],
    outLen: number,
    written: number,
  ): number {
    let w = this.scanSphereBucket(node, qx, qz, qr, stamp, out, outLen, written)

    const base = this.nodeChild[node]
    if (base < 0) return w
    const level = this.nodeLevel[node] + 1
    const size = this.levelSize[level]
    const qMinX = qx - qr
    const qMaxX = qx + qr
    const qMinZ = qz - qr
    const qMaxZ = qz + qr
    for (let k = 0; k < 4; k++) {
      const child = base + k
      const childMinX = this.nodeIx[child] * size
      const childMinZ = this.nodeIz[child] * size
      if (childMinX > qMaxX || childMinX + size < qMinX) continue
      if (childMinZ > qMaxZ || childMinZ + size < qMinZ) continue
      w = this.collectSphere(child, qx, qz, qr, stamp, out, outLen, w)
    }
    return w
  }

  queryAabb(
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    out: Int32Array | number[],
  ): number {
    if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
      return 0
    }
    let loX = minX
    let hiX = maxX
    if (loX > hiX) {
      loX = maxX
      hiX = minX
    }
    let loZ = minZ
    let hiZ = maxZ
    if (loZ > hiZ) {
      loZ = maxZ
      hiZ = minZ
    }

    const stamp = this.nextStamp()
    const outLen = out.length
    let written = 0

    for (let entry = this.oversizedHead; entry >= 0; entry = this.entryNextCell[entry]) {
      const slot = this.entryItem[entry]
      if (!circleOverlapsRect(this.itemX[slot], this.itemZ[slot], this.itemR[slot], loX, loZ, hiX, hiZ)) {
        continue
      }
      this.itemStamp[slot] = stamp
      if (written < outLen) out[written++] = this.itemId[slot]
      else this.queryTruncated = true
    }

    const cellMinX = cellIndex(loX, this.invCellSize)
    const cellMaxX = cellIndex(hiX, this.invCellSize)
    const cellMinZ = cellIndex(loZ, this.invCellSize)
    const cellMaxZ = cellIndex(hiZ, this.invCellSize)

    if ((cellMaxX - cellMinX + 1) * (cellMaxZ - cellMinZ + 1) > this.nodeLive) {
      for (let node = 0; node < this.nodeUsed; node++) {
        if (this.nodeLevel[node] < 0 || this.nodeOwn[node] === 0) continue
        written = this.scanRectBucket(node, loX, loZ, hiX, hiZ, stamp, out, outLen, written)
      }
    } else {
      for (let cz = cellMinZ; cz <= cellMaxZ; cz++) {
        for (let cx = cellMinX; cx <= cellMaxX; cx++) {
          const root = this.findNode(0, cx, cz)
          if (root < 0) continue
          written = this.collectRect(root, loX, loZ, hiX, hiZ, stamp, out, outLen, written)
        }
      }
    }

    if (this.queryTruncated) {
      this.truncatedQueries++
      this.queryTruncated = false
    }
    return written
  }

  /** Exact circle-vs-rectangle test over one node's own bucket. */
  private scanRectBucket(
    node: number,
    loX: number,
    loZ: number,
    hiX: number,
    hiZ: number,
    stamp: number,
    out: Int32Array | number[],
    outLen: number,
    written: number,
  ): number {
    let w = written
    for (let entry = this.nodeHead[node]; entry >= 0; entry = this.entryNextCell[entry]) {
      const slot = this.entryItem[entry]
      if (this.itemStamp[slot] === stamp) continue
      if (!circleOverlapsRect(this.itemX[slot], this.itemZ[slot], this.itemR[slot], loX, loZ, hiX, hiZ)) {
        continue
      }
      this.itemStamp[slot] = stamp
      if (w < outLen) out[w++] = this.itemId[slot]
      else this.queryTruncated = true
    }
    return w
  }

  private collectRect(
    node: number,
    loX: number,
    loZ: number,
    hiX: number,
    hiZ: number,
    stamp: number,
    out: Int32Array | number[],
    outLen: number,
    written: number,
  ): number {
    let w = this.scanRectBucket(node, loX, loZ, hiX, hiZ, stamp, out, outLen, written)

    const base = this.nodeChild[node]
    if (base < 0) return w
    const level = this.nodeLevel[node] + 1
    const size = this.levelSize[level]
    for (let k = 0; k < 4; k++) {
      const child = base + k
      const childMinX = this.nodeIx[child] * size
      const childMinZ = this.nodeIz[child] * size
      if (childMinX > hiX || childMinX + size < loX) continue
      if (childMinZ > hiZ || childMinZ + size < loZ) continue
      w = this.collectRect(child, loX, loZ, hiX, hiZ, stamp, out, outLen, w)
    }
    return w
  }

  forEachCell(cellX: number, cellZ: number, visit: SpatialIndexCellVisitor): number {
    if (!Number.isFinite(cellX) || !Number.isFinite(cellZ)) return 0
    const cx = Math.floor(cellX)
    const cz = Math.floor(cellZ)
    const loX = cx * this._cellSize
    const loZ = cz * this._cellSize
    const hiX = loX + this._cellSize
    const hiZ = loZ + this._cellSize
    const stamp = this.nextStamp()

    // Oversized items belong to no cell; test them against the cell rectangle so a region
    // walk sees the same answers the radius/rect queries do.
    let count = 0
    for (let entry = this.oversizedHead; entry >= 0; entry = this.entryNextCell[entry]) {
      const slot = this.entryItem[entry]
      const x = this.itemX[slot]
      const z = this.itemZ[slot]
      const radius = this.itemR[slot]
      if (!circleOverlapsRect(x, z, radius, loX, loZ, hiX, hiZ)) continue
      this.itemStamp[slot] = stamp
      count++
      visit(this.itemId[slot], x, z, radius)
    }

    const root = this.findNode(0, cx, cz)
    if (root < 0) return count
    return count + this.visitRect(root, loX, loZ, hiX, hiZ, stamp, visit)
  }

  private visitRect(
    node: number,
    loX: number,
    loZ: number,
    hiX: number,
    hiZ: number,
    stamp: number,
    visit: SpatialIndexCellVisitor,
  ): number {
    let count = 0
    for (let entry = this.nodeHead[node]; entry >= 0; entry = this.entryNextCell[entry]) {
      const slot = this.entryItem[entry]
      if (this.itemStamp[slot] === stamp) continue
      const x = this.itemX[slot]
      const z = this.itemZ[slot]
      const radius = this.itemR[slot]
      if (!circleOverlapsRect(x, z, radius, loX, loZ, hiX, hiZ)) continue
      this.itemStamp[slot] = stamp
      count++
      visit(this.itemId[slot], x, z, radius)
    }

    const base = this.nodeChild[node]
    if (base < 0) return count
    const level = this.nodeLevel[node] + 1
    const size = this.levelSize[level]
    for (let k = 0; k < 4; k++) {
      const child = base + k
      const childMinX = this.nodeIx[child] * size
      const childMinZ = this.nodeIz[child] * size
      if (childMinX > hiX || childMinX + size < loX) continue
      if (childMinZ > hiZ || childMinZ + size < loZ) continue
      count += this.visitRect(child, loX, loZ, hiX, hiZ, stamp, visit)
    }
    return count
  }

  private nextStamp(): number {
    this.stamp++
    if (this.stamp >= 0x7ffffffe) {
      this.itemStamp.fill(0)
      this.stamp = 1
    }
    return this.stamp
  }

  stats(): SpatialIndexStats {
    let occupiedCells = 0
    let maxCellOccupancy = 0
    let rootCells = 0
    let refinedCells = 0
    let maxLevel = 0
    for (let node = 0; node < this.nodeUsed; node++) {
      const level = this.nodeLevel[node]
      if (level < 0) continue
      const own = this.nodeOwn[node]
      if (own > 0) {
        occupiedCells++
        if (own > maxCellOccupancy) maxCellOccupancy = own
      }
      if (this.nodeChild[node] >= 0) refinedCells++
      if (level > maxLevel) maxLevel = level
      if (level === 0) rootCells++
    }
    return {
      cells: this.nodeLive,
      items: this.itemCount,
      maxCellOccupancy,
      occupiedCells,
      rootCells,
      refinedCells,
      maxLevel,
      oversizedItems: this.oversizedCount,
      subdivisions: this.subdivisions,
      merges: this.merges,
      capacityGrowths: this.capacityGrowths,
      truncatedQueries: this.truncatedQueries,
      duplicateInserts: this.duplicateInserts,
      rebuckets: this.rebuckets,
      skippedUpdates: this.skippedUpdates,
    }
  }

  clear(): void {
    this.itemAlive.fill(0)
    this.itemFreeCount = 0
    for (let slot = 0; slot < this.itemCapacity; slot++) this.itemFree[this.itemFreeCount++] = slot
    this.itemCount = 0

    this.entryFreeCount = 0
    for (let entry = 0; entry < this.entryCapacity; entry++) this.entryFree[this.entryFreeCount++] = entry

    this.nodeLevel.fill(-1)
    this.nodeChild.fill(-1)
    this.nodeHead.fill(-1)
    this.nodeTail.fill(-1)
    this.nodeOwn.fill(0)
    this.nodeSubtree.fill(0)
    this.nodeParent.fill(-1)
    this.nodeUsed = 0
    this.nodeLive = 0

    this.mapNode.fill(MAP_EMPTY)
    this.mapLive = 0
    this.mapUsed = 0
    this.idKey.fill(0)
    this.idLive = 0
    this.idUsed = 0

    this.oversizedHead = -1
    this.oversizedCount = 0
    this.queryTruncated = false

    this.subdivisions = 0
    this.merges = 0
    this.truncatedQueries = 0
    this.duplicateInserts = 0
    this.rebuckets = 0
    this.skippedUpdates = 0
  }

  resize(cellSize: number): void {
    if (!(Number.isFinite(cellSize) && cellSize > 0)) {
      throw new RangeError('spatialIndex: cellSize must be a positive finite number')
    }
    if (cellSize === this._cellSize) return

    for (let slot = 0; slot < this.itemCapacity; slot++) {
      if (!this.itemAlive[slot]) continue
      this.clearItemEntries(slot, false)
    }

    this.nodeLevel.fill(-1)
    this.nodeChild.fill(-1)
    this.nodeHead.fill(-1)
    this.nodeTail.fill(-1)
    this.nodeOwn.fill(0)
    this.nodeSubtree.fill(0)
    this.nodeParent.fill(-1)
    this.nodeUsed = 0
    this.nodeLive = 0
    this.mapNode.fill(MAP_EMPTY)
    this.mapLive = 0
    this.mapUsed = 0
    this.oversizedHead = -1
    this.oversizedCount = 0

    this._cellSize = cellSize
    this.invCellSize = 1 / cellSize
    this.recomputeLevels()

    for (let slot = 0; slot < this.itemCapacity; slot++) {
      if (!this.itemAlive[slot]) continue
      this.itemOversized[slot] = 0
      this.placeItem(slot)
    }

    this.subdivisions = 0
    this.merges = 0
  }
}

function circleOverlapsRect(
  x: number,
  z: number,
  radius: number,
  loX: number,
  loZ: number,
  hiX: number,
  hiZ: number,
): boolean {
  const nx = x < loX ? loX : x > hiX ? hiX : x
  const nz = z < loZ ? loZ : z > hiZ ? hiZ : z
  const dx = x - nx
  const dz = z - nz
  return dx * dx + dz * dz <= radius * radius
}

function growInts(source: Int32Array, capacity: number): Int32Array {
  const next = new Int32Array(capacity)
  next.set(source)
  return next
}

function growFloats(source: Float64Array, capacity: number): Float64Array {
  const next = new Float64Array(capacity)
  next.set(source)
  return next
}

function growBytes(source: Uint8Array, capacity: number): Uint8Array {
  const next = new Uint8Array(capacity)
  next.set(source)
  return next
}

function growInt8s(source: Int8Array, capacity: number): Int8Array {
  const next = new Int8Array(capacity)
  next.set(source)
  return next
}

/**
 * Create an empty index. `cellSize` should be about the spacing between items in the
 * densest cluster (a forest at 12 m spacing wants 12-24 m; an urban grid at 24 m wants
 * 24-48 m); too small and items span many cells, too large and every query scans a crowd.
 */
export function createSpatialIndex(options: SpatialIndexOptions): SpatialIndex {
  return new UniformGridSpatialIndex(options)
}
