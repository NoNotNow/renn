import { describe, it, expect, vi } from 'vitest'
import * as THREE from 'three'
import { findEntityRootForPicking } from '@/utils/entityPicking'
import {
  ASSIGN_REJECTED,
  InstanceBatch,
  canBatchTogether,
  createInstanceBatchManager,
  instanceBatchKey,
  type InstanceBatchManager,
} from './instanceBatches'

// -------------------------------------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------------------------------------

/** Local (== world, the batch mesh stays at identity) matrix for a pose. */
function pose(x: number, y: number, z: number, scale = 1): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion(),
    new THREE.Vector3(scale, scale, scale),
  )
}

function readInstance(mesh: THREE.InstancedMesh, slot: number): THREE.Matrix4 {
  const matrix = new THREE.Matrix4()
  mesh.getMatrixAt(slot, matrix)
  return matrix
}

function expectMatrixCloseTo(actual: THREE.Matrix4, expected: THREE.Matrix4): void {
  const a = actual.elements
  const b = expected.elements
  for (let i = 0; i < 16; i += 1) expect(a[i]).toBeCloseTo(b[i], 5)
}

/** Length of the matrix X basis column: 0 for a zero-scale (culled) instance row. */
function basisLength(matrix: THREE.Matrix4): number {
  const e = matrix.elements
  return Math.hypot(e[0], e[1], e[2])
}

function makeEntityMesh(position: THREE.Vector3, visible = true): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
  mesh.position.copy(position)
  mesh.visible = visible
  mesh.updateMatrix()
  return mesh
}

/** Small cone: `ConeGeometry(1, 3, 8)` has a bounding sphere of radius ~1.803 around the origin. */
function newGeometry(): THREE.BufferGeometry {
  return new THREE.ConeGeometry(1, 3, 8)
}

function newMaterial(color = 0x33aa55): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color })
}

/** Shadow flags every fixture batch is acquired with, so `acquireBatch` calls agree on the key. */
const FLAGS = { castShadow: true, receiveShadow: true } as const

interface Fixture {
  manager: InstanceBatchManager
  geometry: THREE.BufferGeometry
  material: THREE.MeshStandardMaterial
  batch: InstanceBatch
}

function setup(
  managerOptions?: Parameters<typeof createInstanceBatchManager>[0],
  batchOptions?: { initialCapacity?: number; maxBatchSize?: number; parent?: THREE.Object3D | null },
): Fixture {
  const manager = createInstanceBatchManager(managerOptions)
  const geometry = newGeometry()
  const material = newMaterial()
  const batch = manager.acquireBatch({ geometry, material, flags: FLAGS }, batchOptions)
  return { manager, geometry, material, batch }
}

// -------------------------------------------------------------------------------------------------
// Batch key
// -------------------------------------------------------------------------------------------------

describe('instanceBatchKey', () => {
  it('is stable for the same objects and flags', () => {
    const geometry = newGeometry()
    const material = newMaterial()
    const flags = { castShadow: true, receiveShadow: false, renderOrder: 2 }

    expect(instanceBatchKey(geometry, material, flags)).toBe(instanceBatchKey(geometry, material, flags))
    expect(canBatchTogether({ geometry, material, flags }, { geometry, material, flags })).toBe(true)
    // Same data, different objects: the cache guarantees one object per signature, so this is not batchable.
    expect(canBatchTogether({ geometry, material, flags }, { geometry: newGeometry(), material, flags })).toBe(false)
  })

  it('separates every drawn-state difference the key carries', () => {
    const geometry = newGeometry()
    const material = newMaterial()
    const base = instanceBatchKey(geometry, material, {})
    expect(instanceBatchKey(geometry, newMaterial(), {})).not.toBe(base)
    expect(instanceBatchKey(geometry, material, { castShadow: true })).not.toBe(base)
    expect(instanceBatchKey(geometry, material, { receiveShadow: true })).not.toBe(base)
    expect(instanceBatchKey(geometry, material, { renderOrder: 1 })).not.toBe(base)
    expect(instanceBatchKey(geometry, material, { transparent: true })).not.toBe(base)
  })

  it('reads transparency from the material when no flag overrides it', () => {
    const geometry = newGeometry()
    const opaque = newMaterial()
    const transparent = newMaterial()
    transparent.transparent = true
    const key = instanceBatchKey(geometry, opaque)
    expect(key).not.toBeNull()
    expect(key!.endsWith('/0')).toBe(true)
    expect(instanceBatchKey(geometry, transparent)!.endsWith('/1')).toBe(true)
  })

  it('refuses content an InstancedMesh cannot draw as one batch', () => {
    const geometry = newGeometry()
    const material = newMaterial()
    expect(instanceBatchKey(null, material)).toBeNull()
    expect(instanceBatchKey(geometry, null)).toBeNull()
    expect(instanceBatchKey(geometry, [material])).toBeNull()
    expect(canBatchTogether({ geometry, material: [material] }, { geometry, material: [material] })).toBe(false)
    expect(canBatchTogether(null, null)).toBe(false)
  })
})

// -------------------------------------------------------------------------------------------------
// Batching
// -------------------------------------------------------------------------------------------------

describe('instance batches', () => {
  it('compacts mobile draws while preserving picking, poses, and promotion', () => {
    const { manager, batch } = setup()
    const poses = [pose(1, 0, 0), pose(2, 0, 0), pose(3, 0, 0), pose(4, 0, 0)]
    for (let i = 0; i < poses.length; i += 1) {
      manager.assign(batch, `e${i}`, poses[i], { mesh: makeEntityMesh(new THREE.Vector3(i + 1, 0, 0)) })
    }
    manager.setInstanceVisible(batch, 'e0', false)
    manager.setInstanceVisible(batch, 'e2', false)
    manager.setMobileCompaction(batch, true)
    expect(batch.mesh.count).toBe(2)
    const visible = [manager.resolvePick(batch.mesh, 0), manager.resolvePick(batch.mesh, 1)]
    expect(visible.sort()).toEqual(['e1', 'e3'])
    expect(manager.resolvePick(batch.mesh, 2)).toBeNull()
    for (const id of visible) {
      const slot = manager.slotOf(batch, id!)
      expectMatrixCloseTo(readInstance(batch.mesh, slot), poses[Number(id![1])])
    }

    manager.setInstanceVisible(batch, 'e0', true)
    manager.setMobileCompaction(batch, true)
    expect(batch.mesh.count).toBe(3)
    expect(manager.resolvePick(batch.mesh, manager.slotOf(batch, 'e0'))).toBe('e0')
    expect(manager.promote('e3')).toBe(true)
    manager.setMobileCompaction(batch, true)
    expect(batch.mesh.count).toBe(2)
    expect(manager.restore('e3')).not.toBe(ASSIGN_REJECTED)
    manager.setMobileCompaction(batch, true)
    expect(batch.mesh.count).toBe(3)
    manager.setMobileCompaction(batch, false)
    expect(batch.mesh.count).toBe(4)
    expect(manager.resolvePick(batch.mesh, manager.slotOf(batch, 'e2'))).toBeNull()
  })

  it('does not resubmit hidden rows when their poses change in mobile mode', () => {
    const { manager, batch } = setup()
    manager.assign(batch, 'hidden', pose(1, 0, 0))
    manager.assign(batch, 'visible', pose(2, 0, 0))
    manager.setInstanceVisible(batch, 'hidden', false)
    manager.setMobileCompaction(batch, true)
    manager.assign(batch, 'hidden', pose(3, 0, 0), { visible: false })
    manager.setMobileCompaction(batch, true)
    expect(batch.mesh.count).toBe(1)
    manager.setInstanceVisible(batch, 'hidden', true)
    manager.setMobileCompaction(batch, true)
    expect(batch.mesh.count).toBe(2)
    expectMatrixCloseTo(readInstance(batch.mesh, manager.slotOf(batch, 'hidden')), pose(3, 0, 0))
  })

  it('draws two entities with one InstancedMesh whose matrices match the inputs', () => {
    const { manager, geometry, material, batch } = setup()
    const first = pose(1, 2, 3)
    const second = pose(-4, 5, -6, 2)

    expect(manager.assign(batch, 'tree-a', first)).toBe(0)
    expect(manager.assign(batch, 'tree-b', second)).toBe(1)

    const mesh = batch.mesh
    expect(mesh).toBeInstanceOf(THREE.InstancedMesh)
    expect(mesh.geometry).toBe(geometry)
    expect(mesh.material).toBe(material)
    expect(mesh.count).toBe(2)
    expect(batch.capacity).toBeGreaterThanOrEqual(2)
    expectMatrixCloseTo(readInstance(mesh, 0), first)
    expectMatrixCloseTo(readInstance(mesh, 1), second)
    // World-space instance matrices, so the batch node itself must stay at the origin.
    expect(mesh.matrixAutoUpdate).toBe(false)
    expect(mesh.position.equals(new THREE.Vector3(0, 0, 0))).toBe(true)
    expect(mesh.instanceMatrix.usage).toBe(THREE.DynamicDrawUsage)
    // Shadows come from the key, so instanced trees still cast.
    expect(mesh.castShadow).toBe(true)
    expect(mesh.receiveShadow).toBe(true)
    expect(mesh.frustumCulled).toBe(true)
  })

  it('marks the mesh as a pickable scene root that is not an entity root', () => {
    const { batch } = setup()
    expect(batch.mesh.userData.instancingBatch).toBe(true)
    expect(typeof batch.mesh.userData.instanceBatchId).toBe('string')
    expect(typeof batch.mesh.userData.instanceBatchKey).toBe('string')
    // Deliberately no entityId: the picker must resolve batch hits through resolvePick instead of
    // mistaking the whole batch for one entity.
    expect(findEntityRootForPicking(batch.mesh)).toBeNull()
  })

  it('reuses the batch for the same key and opens a separate one for another material', () => {
    const { manager, geometry, material, batch } = setup()
    const same = manager.acquireBatch({ geometry, material, flags: FLAGS })
    expect(same).toBe(batch)

    const other = manager.acquireBatch({ geometry, material: newMaterial(0xff0000) })
    expect(other).not.toBe(batch)
    expect(manager.batchStats().batches).toBe(2)
  })

  it('moves only the assigned entity when one pose changes', () => {
    const { manager, batch } = setup()
    const moved = pose(9, 9, 9)
    manager.assign(batch, 'a', pose(0, 0, 0))
    manager.assign(batch, 'b', pose(1, 0, 0))

    expect(manager.assign(batch, 'a', moved)).toBe(0)
    expectMatrixCloseTo(readInstance(batch.mesh, 0), moved)
    expectMatrixCloseTo(readInstance(batch.mesh, 1), pose(1, 0, 0))
    expect(batch.count).toBe(2)
  })

  it('hides the entity mesh while batched and keeps its own transform untouched', () => {
    const { manager, batch } = setup()
    const mesh = makeEntityMesh(new THREE.Vector3(7, 8, 9))
    manager.assign(batch, 'a', pose(7, 8, 9), { mesh })

    expect(mesh.visible).toBe(false)
    expect(mesh.position.equals(new THREE.Vector3(7, 8, 9))).toBe(true)
    expect(mesh.matrix.equals(new THREE.Matrix4().makeTranslation(7, 8, 9))).toBe(true)
  })
})

// -------------------------------------------------------------------------------------------------
// Release (swap-with-last)
// -------------------------------------------------------------------------------------------------

describe('release', () => {
  it('swap-with-last keeps every other entity matrix', () => {
    const { manager, batch } = setup()
    const a = pose(0, 0, 0)
    const b = pose(10, 0, 0)
    const c = pose(20, 0, 0)
    manager.assign(batch, 'a', a)
    manager.assign(batch, 'b', b)
    manager.assign(batch, 'c', c)

    expect(manager.release(batch, 'b')).toBe(true)

    expect(batch.count).toBe(2)
    expect(batch.mesh.count).toBe(2)
    expect(manager.slotOf(batch, 'a')).toBe(0)
    expect(manager.slotOf(batch, 'c')).toBe(1)
    expect(manager.slotOf(batch, 'b')).toBe(ASSIGN_REJECTED)
    expectMatrixCloseTo(readInstance(batch.mesh, 0), a)
    expectMatrixCloseTo(readInstance(batch.mesh, 1), c)
    expect(manager.release(batch, 'b')).toBe(false)
  })

  it('reuses the freed slot instead of growing', () => {
    const { manager, batch } = setup({ initialCapacity: 4 })
    manager.assign(batch, 'a', pose(0, 0, 0))
    manager.assign(batch, 'b', pose(1, 0, 0))
    manager.assign(batch, 'c', pose(2, 0, 0))
    manager.release(batch, 'b')

    const d = pose(3, 0, 0)
    expect(manager.assign(batch, 'd', d)).toBe(2)
    expect(batch.count).toBe(3)
    expect(batch.capacity).toBe(4)
    expect(manager.batchStats().capacityGrowths).toBe(0)
    expectMatrixCloseTo(readInstance(batch.mesh, 2), d)
  })

  it('restores the entity mesh exactly as it was', () => {
    const { manager, batch } = setup()
    const mesh = makeEntityMesh(new THREE.Vector3(1, 0, 0))
    manager.assign(batch, 'a', pose(1, 0, 0), { mesh })
    expect(mesh.visible).toBe(false)

    manager.release(batch, 'a')
    expect(mesh.visible).toBe(true)
  })

  it('keeps a caller-hidden entity hidden after release', () => {
    const { manager, batch } = setup()
    const mesh = makeEntityMesh(new THREE.Vector3(1, 0, 0), false)
    manager.assign(batch, 'a', pose(1, 0, 0), { mesh })
    manager.release(batch, 'a')
    expect(mesh.visible).toBe(false)
  })
})

// -------------------------------------------------------------------------------------------------
// Promotion
// -------------------------------------------------------------------------------------------------

describe('promotion', () => {
  it('gives the entity its own mesh back, removes its instance and is idempotent', () => {
    const { manager, batch } = setup()
    const mesh = makeEntityMesh(new THREE.Vector3(4, 5, 6))
    manager.assign(batch, 'a', pose(4, 5, 6), { mesh })
    manager.assign(batch, 'b', pose(7, 7, 7))

    expect(manager.promote('a', 'selection')).toBe(true)

    expect(mesh.visible).toBe(true)
    expect(mesh.position.equals(new THREE.Vector3(4, 5, 6))).toBe(true)
    expect(batch.count).toBe(1)
    expect(batch.mesh.count).toBe(1)
    expect(manager.slotOf(batch, 'a')).toBe(ASSIGN_REJECTED)
    expect(manager.entityBatch('a')).toBeNull()
    expect(manager.isPromoted('a')).toBe(true)
    expect(manager.promotionReason('a')).toBe('selection')
    expect(manager.batchStats().promotions).toBe(1)

    // Second call is a no-op: no extra counter, no visibility flip.
    expect(manager.promote('a')).toBe(false)
    expect(manager.batchStats().promotions).toBe(1)
    expect(mesh.visible).toBe(true)
  })

  it('re-batches a promoted entity into a reused slot', () => {
    const { manager, batch } = setup({ initialCapacity: 2 })
    const mesh = makeEntityMesh(new THREE.Vector3(0, 0, 0))
    manager.assign(batch, 'a', pose(0, 0, 0), { mesh })
    manager.promote('a')
    expect(batch.count).toBe(0)

    const back = pose(1, 2, 3)
    expect(manager.restore('a')).toBe(0)
    expect(manager.isPromoted('a')).toBe(false)
    expect(mesh.visible).toBe(false)
    // `restore` without a matrix reuses the pose captured at promotion.
    expectMatrixCloseTo(readInstance(batch.mesh, 0), pose(0, 0, 0))

    // And a plain assign re-batches too, into the next free slot.
    manager.assign(batch, 'b', back)
    expect(batch.count).toBe(2)
    expect(batch.capacity).toBe(2)
    expect(manager.batchStats().capacityGrowths).toBe(0)
  })

  it('restores the pose the entity had when it was promoted', () => {
    const { manager, batch } = setup()
    const mesh = makeEntityMesh(new THREE.Vector3(0, 0, 0))
    const taken = pose(3, 1, 4)
    manager.assign(batch, 'a', taken, { mesh })
    manager.promote('a')
    manager.restore('a')
    expectMatrixCloseTo(readInstance(batch.mesh, 0), taken)
  })

  it('refuses to promote an entity without a registered mesh (it would vanish)', () => {
    const { manager, batch } = setup()
    manager.assign(batch, 'ghost', pose(0, 0, 0))
    expect(manager.promote('ghost')).toBe(false)
    expect(batch.count).toBe(1)
    expect(manager.batchStats().refusedPromotions).toBe(1)
  })

  it('honours mustDrawAlone as a promotion trigger and as an assign guard', () => {
    const { manager, batch } = setup()
    const mesh = makeEntityMesh(new THREE.Vector3(0, 0, 0))
    manager.registerEntityMesh('video', mesh, { mustDrawAlone: true })

    expect(manager.assign(batch, 'video', pose(0, 0, 0))).toBe(ASSIGN_REJECTED)
    expect(batch.count).toBe(0)

    manager.setMustDrawAlone('video', false)
    expect(manager.assign(batch, 'video', pose(0, 0, 0))).toBe(0)
    expect(mesh.visible).toBe(false)

    // Setting it while batched promotes on the spot.
    expect(manager.setMustDrawAlone('video', true)).toBe(true)
    expect(manager.isPromoted('video')).toBe(true)
    expect(mesh.visible).toBe(true)
    expect(batch.count).toBe(0)
  })

  it('unregistering an entity releases its slot and restores its mesh', () => {
    const { manager, batch } = setup()
    const mesh = makeEntityMesh(new THREE.Vector3(0, 0, 0))
    manager.assign(batch, 'a', pose(0, 0, 0), { mesh })
    expect(manager.unregisterEntity('a')).toBe(true)
    expect(batch.count).toBe(0)
    expect(mesh.visible).toBe(true)
    expect(manager.promote('a')).toBe(false)
  })
})

// -------------------------------------------------------------------------------------------------
// Per-instance culling: zero-scale policy
// -------------------------------------------------------------------------------------------------

describe('per-instance visibility (zero-scale policy)', () => {
  it('writes a degenerate row so a culled instance cannot draw, and restores the pose on show', () => {
    const { manager, batch } = setup()
    const at = pose(5, 1, -2)
    const slot = manager.assign(batch, 'a', at)
    expect(slot).toBe(0)

    expect(manager.setInstanceVisible(batch, 'a', false)).toBe(true)
    const hiddenRow = readInstance(batch.mesh, 0)
    expect(basisLength(hiddenRow)).toBe(0)
    expect(hiddenRow.elements[13]).toBeCloseTo(1, 5) // translation kept
    expect(batch.activeInstances).toBe(0)
    expect(batch.count).toBe(1) // still live: the slot is not released
    expect(batch.mesh.count).toBe(1) // and the draw range did not move
    expect(manager.isInstanceVisible(batch, 'a')).toBe(false)

    expect(manager.setInstanceVisible(batch, 'a', true)).toBe(true)
    expectMatrixCloseTo(readInstance(batch.mesh, 0), at)
    expect(batch.activeInstances).toBe(1)
  })

  it('really stops rendering: a raycaster cannot hit a zero-scaled instance', () => {
    const { manager } = setup()
    const geometry = new THREE.BoxGeometry(2, 2, 2)
    const mesh = manager.acquireBatch({ geometry, material: newMaterial() })
    const visible = manager.assign(mesh, 'visible', pose(0, 0, 0))
    const culled = manager.assign(mesh, 'culled', pose(10, 0, 0))
    manager.updateBatchBounds(mesh)

    // Rays sited so they would hit the instance if it still had a non-degenerate matrix.
    const visibleRay = new THREE.Raycaster(new THREE.Vector3(0, 6, 0), new THREE.Vector3(0, -1, 0))
    const culledRay = new THREE.Raycaster(new THREE.Vector3(10, 6, 0), new THREE.Vector3(0, -1, 0))
    const hitIds = (ray: THREE.Raycaster) =>
      new Set(ray.intersectObject(mesh.mesh, false).map((hit) => hit.instanceId))

    expect(hitIds(visibleRay)).toEqual(new Set([visible]))
    expect(hitIds(culledRay)).toEqual(new Set([culled]))

    manager.setInstanceVisible(mesh, 'culled', false)
    // Zero-area triangles: the geometry test alone stops the hit, no picker flag involved.
    expect(culledRay.intersectObject(mesh.mesh, false)).toHaveLength(0)
    expect(hitIds(visibleRay)).toEqual(new Set([visible]))

    manager.setInstanceVisible(mesh, 'culled', true)
    expect(hitIds(culledRay)).toEqual(new Set([culled]))
  })

  it('keeps the pick map and the slot index stable across a cull', () => {
    const { manager, batch } = setup()
    manager.assign(batch, 'a', pose(0, 0, 0))
    manager.assign(batch, 'b', pose(1, 0, 0))
    manager.setInstanceVisible(batch, 'a', false)

    expect(manager.slotOf(batch, 'a')).toBe(0)
    expect(manager.resolvePick(batch.mesh, 0)).toBeNull() // culled: not pickable
    expect(manager.resolvePick(batch.mesh, 1)).toBe('b')

    manager.setInstanceVisible(batch, 'a', true)
    expect(manager.resolvePick(batch.mesh, 0)).toBe('a')
  })

  it('reports a lower draw range through setBatchVisibleCount without rewriting matrices', () => {
    const { manager, batch } = setup()
    manager.assign(batch, 'a', pose(0, 0, 0))
    manager.assign(batch, 'b', pose(1, 0, 0))
    manager.assign(batch, 'c', pose(2, 0, 0))

    manager.setBatchVisibleCount(batch, 2)
    expect(batch.drawCount).toBe(2)
    expect(batch.mesh.count).toBe(2)
    expect(batch.count).toBe(3)
    expect(manager.resolvePick(batch.mesh, 2)).toBeNull()
    expectMatrixCloseTo(readInstance(batch.mesh, 2), pose(2, 0, 0))

    manager.setBatchVisibleCount(batch, 99)
    expect(batch.drawCount).toBe(3)
  })
})

// -------------------------------------------------------------------------------------------------
// Picking
// -------------------------------------------------------------------------------------------------

describe('picking round-trip', () => {
  it('maps instanceId to the caller entity id and never to a stale one', () => {
    const { manager, batch } = setup()
    manager.assign(batch, 'first', pose(0, 0, 0))
    manager.assign(batch, 'second', pose(1, 0, 0))
    manager.assign(batch, 'third', pose(2, 0, 0))

    expect(manager.resolvePick(batch.mesh, 0)).toBe('first')
    expect(manager.resolvePick(batch.mesh, 1)).toBe('second')
    expect(manager.resolvePick(batch.mesh, 2)).toBe('third')

    manager.release(batch, 'second')
    expect(manager.resolvePick(batch.mesh, 1)).toBe('third') // swap-with-last
    expect(manager.resolvePick(batch.mesh, 2)).toBeNull() // released slot, no stale id
    expect(manager.resolvePick(batch.mesh, 3)).toBeNull() // beyond the draw range
    expect(manager.resolvePick(batch.mesh, -1)).toBeNull()
    expect(manager.resolvePick(batch.mesh, 1.5)).toBeNull()
    expect(manager.resolvePick(new THREE.Mesh(), 0)).toBeNull()
    expect(manager.resolvePick(null, 0)).toBeNull()
  })

  it('resolves hits on the replacement mesh after a growth', () => {
    const { manager, batch } = setup({ initialCapacity: 1 })
    const oldMesh = batch.mesh
    manager.assign(batch, 'a', pose(0, 0, 0))
    manager.assign(batch, 'b', pose(1, 0, 0))
    expect(batch.mesh).not.toBe(oldMesh)

    expect(manager.resolvePick(batch.mesh, 1)).toBe('b')
    expect(manager.resolvePick(oldMesh, 1)).toBeNull()
    expect(manager.batchForMesh(oldMesh)).toBeNull()
  })
})

// -------------------------------------------------------------------------------------------------
// Growth
// -------------------------------------------------------------------------------------------------

describe('capacity growth', () => {
  it('doubles twice for 5 entities at initial capacity 2 and preserves every matrix', () => {
    const { manager, batch } = setup({}, { initialCapacity: 2 })
    const geometryDispose = vi.spyOn(batch.geometry, 'dispose')
    const materialDispose = vi.spyOn(batch.material, 'dispose')
    const firstMesh = batch.mesh
    const firstMeshDispose = vi.fn()
    firstMesh.addEventListener('dispose', firstMeshDispose)

    const matrices = ['a', 'b', 'c', 'd', 'e'].map((_, index) => pose(index * 3, index, -index))
    matrices.forEach((matrix, index) => {
      expect(manager.assign(batch, `e${index}`, matrix)).toBe(index)
    })

    const stats = manager.batchStats()
    expect(stats.capacityGrowths).toBe(2)
    expect(batch.capacity).toBe(8)
    expect(batch.count).toBe(5)
    expect(batch.mesh.count).toBe(5)
    expect(batch.mesh).not.toBe(firstMesh)
    expect(firstMeshDispose).toHaveBeenCalledTimes(1)
    expect(geometryDispose).not.toHaveBeenCalled()
    expect(materialDispose).not.toHaveBeenCalled()

    matrices.forEach((matrix, index) => {
      expectMatrixCloseTo(readInstance(batch.mesh, index), matrix)
      expect(manager.resolvePick(batch.mesh, index)).toBe(`e${index}`)
    })
  })

  it('re-attaches the replacement mesh to the parent it was given', () => {
    const scene = new THREE.Scene()
    const { manager, batch } = setup({}, { initialCapacity: 1, parent: scene })
    expect(scene.children).toEqual([batch.mesh])

    manager.assign(batch, 'a', pose(0, 0, 0))
    manager.assign(batch, 'b', pose(1, 0, 0))

    expect(scene.children).toHaveLength(1)
    expect(scene.children[0]).toBe(batch.mesh)
    expect(batch.mesh.parent).toBe(scene)
  })

  it('honours maxBatchSize by refusing and letting the caller open a second batch', () => {
    const { manager, geometry, material, batch } = setup({}, { maxBatchSize: 2 })
    manager.assign(batch, 'a', pose(0, 0, 0))
    manager.assign(batch, 'b', pose(1, 0, 0))
    expect(manager.assign(batch, 'c', pose(2, 0, 0))).toBe(ASSIGN_REJECTED)
    expect(batch.count).toBe(2)
    expect(batch.isFull).toBe(true)
    expect(manager.batchStats().rejectedAssignments).toBe(1)

    const second = manager.acquireBatch({ geometry, material, flags: FLAGS })
    expect(second).not.toBe(batch)
    expect(manager.assign(second, 'c', pose(2, 0, 0))).toBe(0)
    expect(manager.batchStats().batches).toBe(2)
  })

  it('starts at the manager default capacity so a load-time batch does not reallocate', () => {
    const manager = createInstanceBatchManager({ initialCapacity: 512 })
    const batch = manager.acquireBatch({ geometry: newGeometry(), material: newMaterial() })
    expect(batch.capacity).toBe(512)
    for (let i = 0; i < 512; i += 1) manager.assign(batch, `id-${i}`, pose(i, 0, 0))
    expect(manager.batchStats().capacityGrowths).toBe(0)
  })
})

// -------------------------------------------------------------------------------------------------
// Whole-batch bounds
// -------------------------------------------------------------------------------------------------

describe('whole-batch bounds', () => {
  it('recomputes only when the instance set or its extents changed, plus on demand', () => {
    const { manager, batch } = setup()
    manager.assign(batch, 'a', pose(0, 0, 0))

    expect(batch.mesh.boundingSphere).toBeNull()
    expect(batch.boundsDirty).toBe(true)
    expect(manager.updateBatchBounds(batch)).toBe(true)
    const sphere = batch.mesh.boundingSphere
    expect(sphere).not.toBeNull()
    expect(sphere!.radius).toBeGreaterThan(1)
    expect(sphere!.containsPoint(new THREE.Vector3(0, 0, 0))).toBe(true)
    expect(manager.batchStats().boundsRecomputes).toBe(1)

    const compute = vi.spyOn(batch.mesh, 'computeBoundingSphere')
    expect(manager.updateBatchBounds(batch)).toBe(false)
    // A move that stays inside the cached sphere must not cost a rebuild.
    manager.assign(batch, 'a', pose(0.2, 0, 0))
    expect(batch.boundsDirty).toBe(false)
    expect(manager.updateBatchBounds(batch)).toBe(false)
    expect(compute).not.toHaveBeenCalled()

    // A move that leaves it must invalidate.
    const far = pose(500, 0, 0)
    manager.assign(batch, 'a', far)
    expect(batch.boundsDirty).toBe(true)
    expect(manager.updateBatchBounds(batch)).toBe(true)
    expect(batch.mesh.boundingSphere!.containsPoint(new THREE.Vector3(500, 0, 0))).toBe(true)

    // Structural change invalidates too.
    manager.assign(batch, 'b', pose(0, 0, 0))
    expect(batch.boundsDirty).toBe(true)
    expect(manager.updateAllBatchBounds()).toBe(1)
    // Periodic refresh, even when nothing is dirty.
    expect(manager.updateBatchBounds(batch, { force: true })).toBe(true)
  })
})

// -------------------------------------------------------------------------------------------------
// Stats
// -------------------------------------------------------------------------------------------------

describe('batchStats', () => {
  it('reports one batch for identical content, two for a different material, and draws saved', () => {
    const { manager, geometry, batch } = setup()

    manager.assign(batch, 'a', pose(0, 0, 0))
    manager.assign(batch, 'b', pose(1, 0, 0))
    manager.assign(batch, 'c', pose(2, 0, 0))
    let stats = manager.batchStats()
    expect(stats.batches).toBe(1)
    expect(stats.instances).toBe(3)
    expect(stats.drawsSaved).toBe(2)
    expect(stats.drawsSaved).toBe(stats.instances - stats.batches)

    const other = manager.acquireBatch({ geometry, material: newMaterial(0xffffff) })
    manager.assign(other, 'd', pose(3, 0, 0))
    stats = manager.batchStats()
    expect(stats.batches).toBe(2)
    expect(stats.instances).toBe(4)
    expect(stats.drawsSaved).toBe(2)
    expect(stats.activeInstances).toBe(4)
    expect(stats.capacity).toBe(batch.capacity + other.capacity)

    manager.setInstanceVisible(batch, 'a', false)
    expect(manager.batchStats().activeInstances).toBe(3)
  })
})

// -------------------------------------------------------------------------------------------------
// Teardown
// -------------------------------------------------------------------------------------------------

describe('teardown', () => {
  it('disposes only the InstancedMesh and its instance buffers, never the shared geometry/material', () => {
    const { manager, geometry, material, batch } = setup()
    const mesh = batch.mesh
    const geometryDispose = vi.spyOn(geometry, 'dispose')
    const materialDispose = vi.spyOn(material, 'dispose')
    const meshDisposed = vi.fn()
    mesh.addEventListener('dispose', meshDisposed)

    const entityMesh = makeEntityMesh(new THREE.Vector3(0, 0, 0))
    manager.assign(batch, 'a', pose(0, 0, 0), { mesh: entityMesh })
    manager.updateBatchBounds(batch)

    manager.disposeAll()

    expect(meshDisposed).toHaveBeenCalledTimes(1)
    expect(geometryDispose).not.toHaveBeenCalled()
    expect(materialDispose).not.toHaveBeenCalled()
    expect(entityMesh.visible).toBe(true)
    expect(batch.disposed).toBe(true)
    expect(batch.mesh.count).toBe(0)
    expect(manager.batchForMesh(mesh)).toBeNull()
    expect(manager.batchStats().batches).toBe(0)
    expect(manager.batchStats().instances).toBe(0)

    // Idempotent, and a disposed batch refuses further work.
    expect(() => manager.disposeAll()).not.toThrow()
    expect(manager.assign(batch, 'a', pose(0, 0, 0))).toBe(ASSIGN_REJECTED)
    expect(manager.resolvePick(mesh, 0)).toBeNull()
  })

  it('disposeBatch leaves other batches alone', () => {
    const { manager, batch } = setup()
    const other = manager.acquireBatch({ geometry: newGeometry(), material: newMaterial(0x0000ff) })
    manager.assign(batch, 'a', pose(0, 0, 0))
    manager.assign(other, 'b', pose(0, 0, 0))

    manager.disposeBatch(batch)
    expect(batch.disposed).toBe(true)
    expect(other.disposed).toBe(false)
    expect(manager.batchStats().batches).toBe(1)
    expect(manager.resolvePick(other.mesh, 0)).toBe('b')
  })
})

// -------------------------------------------------------------------------------------------------
// Rejected writes
// -------------------------------------------------------------------------------------------------

describe('non-finite matrices', () => {
  it('rejects a non-finite matrix instead of corrupting a slot', () => {
    const { manager, batch } = setup()
    const good = pose(1, 2, 3)
    const slot = manager.assign(batch, 'a', good)
    expect(slot).toBe(0)

    const broken = new THREE.Matrix4()
    broken.elements[12] = Number.NaN
    expect(manager.assign(batch, 'a', broken)).toBe(ASSIGN_REJECTED)
    // The existing row is untouched.
    expectMatrixCloseTo(readInstance(batch.mesh, 0), good)

    const infinite = new THREE.Matrix4()
    infinite.elements[5] = Number.POSITIVE_INFINITY
    expect(manager.assign(batch, 'new-entity', infinite)).toBe(ASSIGN_REJECTED)
    expect(batch.count).toBe(1)
    expect(batch.slotOf.has('new-entity')).toBe(false)
    expect(manager.batchStats().rejectedAssignments).toBe(2)

    // setInstanceVisible guards the same way.
    expect(manager.setInstanceVisible(batch, 'a', true, broken)).toBe(false)
    expectMatrixCloseTo(readInstance(batch.mesh, 0), good)
  })
})
