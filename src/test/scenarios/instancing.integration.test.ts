/**
 * Integration: automatic InstancedMesh batching inside the render registry.
 *
 * The fixture is a registry-level world with **300 identical boxes** (same shared geometry + shared
 * material, so the same batch key) plus **20 unique entities** (one geometry each, so 20 keys held by
 * a single entity). No WebGL, no physics: this proves the wiring between
 * `RenderItemRegistry` and `instanceBatches`, not the drawer.
 *
 * What is asserted, in the order the render path does it:
 * - one batch for the 300 identical boxes, 20 detail meshes for the unique props;
 * - a batched entity's own mesh does not draw and its instance row equals its mesh transform;
 * - selection promotes exactly one entity and deselecting re-batches it;
 * - a per-entity colour write promotes first and never touches the batch material;
 * - deleting a batched entity releases its slot and leaves the other rows intact;
 * - distance culling hides the *instance* (zero-scale row) and leaves `mesh.visible` alone;
 * - a teardown + rebuild in the same process starts from zero batches with no leaked slots.
 */

import { describe, it, expect, afterEach } from 'vitest'
import * as THREE from 'three'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { createPrimitiveMesh } from '@/loader/createPrimitive'
import { releaseAll, sharedAssetStats } from '@/loader/sharedAssets'
import { createRenderStats } from '@/runtime/renderStats'
import { resolveDistanceCullingSettings, type Entity, type MaterialRef, type Shape } from '@/types/world'
import type { CullingCamera } from '@/utils/screenSpaceCulling'
import type { CullingViewContext } from '@/runtime/renderItemRegistryDistanceCulling'
import type { LoadedEntity } from '@/loader/loadWorld'
import type { InstanceBatch } from '@/runtime/instanceBatches'

const IDENTICAL_BOXES = 300
const UNIQUE_ENTITIES = 20

const BOX: Shape = { type: 'box', width: 1, height: 1, depth: 1 }
const MATERIAL: MaterialRef = { color: [0.6, 0.6, 0.6] }

const VIEWPORT_HEIGHT_PX = 900
const FOV_RADIANS = (55 * Math.PI) / 180

type Fixture = {
  scene: THREE.Scene
  registry: RenderItemRegistry
  ids: string[]
}

/**
 * 300 identical boxes on a grid, plus 20 entities whose box width differs so each gets its own
 * shared geometry (and therefore its own batch key, held by one entity).
 */
async function buildFixture(): Promise<Fixture> {
  const scene = new THREE.Scene()
  const loaded: LoadedEntity[] = []
  const ids: string[] = []

  for (let i = 0; i < IDENTICAL_BOXES; i += 1) {
    const id = `box${i}`
    const entity: Entity = {
      id,
      shape: BOX,
      material: MATERIAL,
      position: [(i % 20) * 2, 0, Math.floor(i / 20) * 2],
    }
    const mesh = await createPrimitiveMesh(BOX, MATERIAL)
    mesh.position.set(entity.position![0], entity.position![1], entity.position![2])
    scene.add(mesh)
    loaded.push({ entity, mesh })
    ids.push(id)
  }

  for (let i = 0; i < UNIQUE_ENTITIES; i += 1) {
    const id = `unique${i}`
    const shape: Shape = { type: 'box', width: 1.5 + i * 0.25, height: 2, depth: 3 }
    const entity: Entity = { id, shape, material: MATERIAL, position: [-40, 0, i * 4] }
    const mesh = await createPrimitiveMesh(shape, MATERIAL)
    mesh.position.set(entity.position![0], entity.position![1], entity.position![2])
    scene.add(mesh)
    loaded.push({ entity, mesh })
    ids.push(id)
  }

  return { scene, registry: RenderItemRegistry.create(loaded, null), ids }
}

function settingsForCulling(minScreenPixels: number) {
  const resolved = resolveDistanceCullingSettings({
    maxDistance: 2000,
    minScreenPixels,
  })
  if (!resolved) throw new Error('distance culling settings did not resolve')
  return resolved
}

const cullingCamera: CullingCamera = {
  positionX: 0,
  positionY: 0,
  positionZ: 0,
  fovRadians: FOV_RADIANS,
  viewportHeightPx: VIEWPORT_HEIGHT_PX,
}

const cullingView: CullingViewContext = {
  viewportHeightPx: VIEWPORT_HEIGHT_PX,
  fovRadians: FOV_RADIANS,
}

/** The 16-float instance row the batch currently draws for `entityId`. */
function instanceRow(batch: InstanceBatch, entityId: string): Float32Array {
  const slot = batch.slotOf.get(entityId)
  if (slot === undefined) throw new Error(`${entityId} is not in ${batch.id}`)
  const array = batch.mesh.instanceMatrix.array as Float32Array
  return array.subarray(slot * 16, slot * 16 + 16)
}

/** Instance row of `entityId` equals the transform `mesh` currently carries. */
function expectInstanceMatchesMesh(batch: InstanceBatch, entityId: string, mesh: THREE.Mesh): void {
  const expected = new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
  const row = instanceRow(batch, entityId)
  for (let i = 0; i < 16; i += 1) {
    expect(row[i]).toBeCloseTo(expected.elements[i]!, 6)
  }
}

/** True when the drawn row has a zeroed 3x3 basis (the documented cull write). */
function isZeroScaled(row: Float32Array): boolean {
  for (let i = 0; i < 12; i += 1) {
    if (row[i] !== 0) return false
  }
  return row[15] === 1
}

describe('instancing integration (render registry)', () => {
  let fixture: Fixture | null = null

  afterEach(() => {
    fixture?.registry.clear()
    fixture = null
    // Every mesh went through the shared-asset cache; `clear()` handed the references back already.
    releaseAll()
  })

  it('batches 300 identical boxes into one InstancedMesh and leaves 20 entities as detail meshes', async () => {
    fixture = await buildFixture()
    const { registry, scene, ids } = fixture
    const stats = createRenderStats()

    registry.syncInstanceBatches(stats)

    expect(stats.instancedEntities).toBe(IDENTICAL_BOXES)
    expect(stats.instancedBatches).toBe(1)
    expect(stats.detailMeshes).toBe(UNIQUE_ENTITIES)
    // The split covers the whole world exactly once.
    expect(stats.instancedEntities + stats.detailMeshes).toBe(ids.length)

    const batch = registry.instanceBatches.batches[0]!
    expect(batch.count).toBe(IDENTICAL_BOXES)
    expect(batch.mesh.count).toBe(IDENTICAL_BOXES)
    // A batch mesh is a scene root, so frustum culling and picking see it like an entity mesh.
    expect(batch.mesh.userData.instancingBatch).toBe(true)
    expect(scene.children.includes(batch.mesh)).toBe(true)

    for (let i = 0; i < IDENTICAL_BOXES; i += 1) {
      const item = registry.get(`box${i}`)!
      expect(registry.isInstanced(`box${i}`)).toBe(true)
      // Batched: the own mesh must not draw, but it must keep its transform and visibility intent.
      expect(item.mesh.visible).toBe(false)
      expectInstanceMatchesMesh(batch, `box${i}`, item.mesh)
    }

    for (let i = 0; i < UNIQUE_ENTITIES; i += 1) {
      const item = registry.get(`unique${i}`)!
      expect(registry.isInstanced(`unique${i}`)).toBe(false)
      expect(item.mesh.visible).toBe(true)
      expect(item.mesh.parent).toBe(scene)
    }

    // Picking: the instance id under a ray resolves back to the entity.
    const slot = batch.slotOf.get('box123')!
    expect(registry.resolveInstancePick(batch.mesh, slot)).toBe('box123')
    expect(registry.resolveInstancePick(batch.mesh, batch.count + 5)).toBeNull()
  })

  it('promotes exactly the selected entity and re-batches it on deselect', async () => {
    fixture = await buildFixture()
    const { registry } = fixture
    const stats = createRenderStats()

    registry.syncInstanceBatches(stats)
    const batch = registry.instanceBatches.batches[0]!
    expect(batch.count).toBe(IDENTICAL_BOXES)

    registry.setInstancingExclusions(['box7'])
    registry.syncInstanceBatches(stats)

    expect(registry.isInstanced('box7')).toBe(false)
    expect(registry.get('box7')!.mesh.visible).toBe(true)
    expect(batch.count).toBe(IDENTICAL_BOXES - 1)
    expect(stats.instancedEntities).toBe(IDENTICAL_BOXES - 1)
    expect(stats.instancedBatches).toBe(1)
    // The promoted entity is drawn as its own mesh, so the detail count grows by exactly one
    // (21 = 20 unique props + the selected box; `instanced + detail` still covers all 320 entities).
    expect(stats.detailMeshes).toBe(UNIQUE_ENTITIES + 1)
    expect(stats.instancedEntities + stats.detailMeshes).toBe(IDENTICAL_BOXES + UNIQUE_ENTITIES)
    // Exactly one entity left the batch: everyone else still draws through it, unchanged.
    for (const id of ['box6', 'box8', 'box299']) {
      expect(registry.isInstanced(id)).toBe(true)
      expectInstanceMatchesMesh(batch, id, registry.get(id)!.mesh)
    }
    // And the promoted mesh was not moved: batching only changes how a mesh is submitted.
    expect(registry.get('box7')!.mesh.position.toArray()).toEqual([14, 0, 0])

    registry.setInstancingExclusions([])
    registry.syncInstanceBatches(stats)

    expect(registry.isInstanced('box7')).toBe(true)
    expect(registry.get('box7')!.mesh.visible).toBe(false)
    expect(stats.instancedEntities).toBe(IDENTICAL_BOXES)
    expect(stats.detailMeshes).toBe(UNIQUE_ENTITIES)
  })

  it('promotes a batched entity for a colour write without touching the batch material', async () => {
    fixture = await buildFixture()
    const { registry } = fixture
    const stats = createRenderStats()

    registry.syncInstanceBatches(stats)
    const batch = registry.instanceBatches.batches[0]!
    const batchMaterial = batch.material as THREE.MeshStandardMaterial
    expect(batchMaterial.color.toArray()).toEqual([0.6, 0.6, 0.6])
    const neighbourMesh = registry.get('box11')!.mesh
    const neighbourMaterial = neighbourMesh.material as THREE.MeshStandardMaterial

    registry.setColor('box42', 1, 0, 0)

    // Promoted before the write: the entity owns its mesh and its own (clone-on-write) material.
    expect(registry.isInstanced('box42')).toBe(false)
    expect(registry.get('box42')!.mesh.visible).toBe(true)
    const own = registry.get('box42')!.mesh.material as THREE.MeshStandardMaterial
    expect(own).not.toBe(batchMaterial)
    expect(own.color.toArray()).toEqual([1, 0, 0])
    // Neither the batch nor another instance changed colour.
    expect(batchMaterial.color.toArray()).toEqual([0.6, 0.6, 0.6])
    expect(neighbourMaterial.color.toArray()).toEqual([0.6, 0.6, 0.6])

    registry.syncInstanceBatches(stats)
    // The clone is a per-entity override, so it keeps drawing on its own mesh.
    expect(registry.isInstanced('box42')).toBe(false)
    expect(stats.instancedEntities).toBe(IDENTICAL_BOXES - 1)
    expect(stats.detailMeshes).toBe(UNIQUE_ENTITIES + 1)
    expect(registry.getColor('box42')).toEqual([1, 0, 0])
    expect(registry.getColor('box11')).toEqual([0.6, 0.6, 0.6])
  })

  it('releases the slot of a deleted batched entity and keeps the other rows intact', async () => {
    fixture = await buildFixture()
    const { registry, scene } = fixture
    const stats = createRenderStats()

    registry.syncInstanceBatches(stats)
    const batch = registry.instanceBatches.batches[0]!
    const survivor = 'box299'
    const deletedMesh = registry.get('box150')!.mesh
    const beforeDelete = Float32Array.from(instanceRow(batch, survivor))

    registry.removeEntity('box150', scene)
    registry.syncInstanceBatches(stats)

    expect(batch.count).toBe(IDENTICAL_BOXES - 1)
    expect(batch.slotOf.has('box150')).toBe(false)
    expect(batch.slotOwner.includes('box150')).toBe(false)
    expect(registry.resolveInstancePick(batch.mesh, batch.count)).toBeNull()
    expect(stats.instancedEntities).toBe(IDENTICAL_BOXES - 1)
    // The swap-with-last release moved the last row into the freed slot; every row still describes
    // its own entity.
    expect(Array.from(instanceRow(batch, survivor))).toEqual(Array.from(beforeDelete))
    expectInstanceMatchesMesh(batch, survivor, registry.get(survivor)!.mesh)
    expectInstanceMatchesMesh(batch, 'box0', registry.get('box0')!.mesh)
    // The deleted entity is gone from the registry and its mesh left the scene.
    expect(registry.get('box150')).toBeUndefined()
    expect(scene.children.includes(deletedMesh)).toBe(false)
  })

  it('hides a distance-culled batched entity by its instance row, not by mesh.visible', async () => {
    fixture = await buildFixture()
    const { registry } = fixture
    const stats = createRenderStats()
    const settings = settingsForCulling(6)

    registry.syncInstanceBatches(stats)
    const batch = registry.instanceBatches.batches[0]!
    const item = registry.get('box12')!
    expect(registry.isInstanced('box12')).toBe(true)
    expect(item.mesh.visible).toBe(false)
    expect(isZeroScaled(instanceRow(batch, 'box12'))).toBe(false)

    // Move it far out of the pixel budget, then run the real culling pass + the batch sync.
    registry.setPosition('box12', [1500, 0, 0])
    registry.applyScreenSpaceCulling([cullingCamera], settings, cullingView, stats)
    registry.syncInstanceBatches(stats)

    expect(item.distanceCulled).toBe(true)
    // The own mesh is *not* the cull target while batched - promotion must still restore exactly.
    expect(item.mesh.visible).toBe(false)
    expect(isZeroScaled(instanceRow(batch, 'box12'))).toBe(true)
    expect(registry.instanceBatches.isInstanceVisible(batch, 'box12')).toBe(false)
    expect(stats.instancedEntities).toBe(IDENTICAL_BOXES - 1)
    // A zero-scale row keeps the pose, so the pick map and the batch bounds stay valid.
    const slot = batch.slotOf.get('box12')!
    expect(registry.resolveInstancePick(batch.mesh, slot)).toBeNull()

    registry.setPosition('box12', [0, 0, 0])
    registry.applyScreenSpaceCulling([cullingCamera], settings, cullingView, stats)
    registry.syncInstanceBatches(stats)

    expect(item.distanceCulled).toBe(false)
    expect(isZeroScaled(instanceRow(batch, 'box12'))).toBe(false)
    expectInstanceMatchesMesh(batch, 'box12', item.mesh)
    expect(registry.resolveInstancePick(batch.mesh, batch.slotOf.get('box12')!)).toBe('box12')
    expect(stats.instancedEntities).toBe(IDENTICAL_BOXES)
    // Culling never wrote the authored visibility flag, so a later promotion restores a visible mesh.
    registry.setInstancingExclusions(['box12'])
    registry.syncInstanceBatches(stats)
    expect(item.mesh.visible).toBe(true)
  })

  it('starts a second run in the same process from zero batches, with no leaked slots', async () => {
    const first = await buildFixture()
    const stats = createRenderStats()
    first.registry.syncInstanceBatches(stats)
    const firstManager = first.registry.instanceBatches
    expect(stats.instancedEntities).toBe(IDENTICAL_BOXES)
    expect(firstManager.batchStats()).toMatchObject({ batches: 1, instances: IDENTICAL_BOXES })

    // Teardown exactly like a scene runtime restart: batches first, then the shared assets.
    first.registry.clear()
    releaseAll()
    expect(firstManager.batchStats()).toMatchObject({ batches: 0, instances: 0, capacity: 0 })
    // Nothing is left holding a shared geometry/material reference.
    expect(sharedAssetStats()).toMatchObject({ geometries: 0, materials: 0, geometryRefs: 0, materialRefs: 0 })

    fixture = await buildFixture()
    const freshStats = createRenderStats()
    fixture.registry.syncInstanceBatches(freshStats)

    expect(freshStats.instancedEntities).toBe(IDENTICAL_BOXES)
    expect(freshStats.instancedBatches).toBe(1)
    expect(freshStats.detailMeshes).toBe(UNIQUE_ENTITIES)
    const fresh = fixture.registry.instanceBatches
    expect(fresh.batchStats()).toMatchObject({
      batches: 1,
      instances: IDENTICAL_BOXES,
      // No slot is occupied by an id from the previous run.
      capacity: IDENTICAL_BOXES,
    })
    expect(fresh.batches[0]!.slotOf.has('box0')).toBe(true)
    expect(fresh.batches[0]!.mesh).not.toBe(firstManager.batches[0]?.mesh)
  })
})
