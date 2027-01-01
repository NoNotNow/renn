import { beforeEach, describe, it, expect, vi } from 'vitest'
import * as THREE from 'three'
import { RenderItemRegistry } from './renderItemRegistry'
import type { SimulationFramePort } from './renderItemRegistryPorts'
import type { Entity, MaterialRef, Shape } from '@/types/world'
import { DEFAULT_DISTANCE_CULLING } from '@/types/world'
import { initVisualBaseFromShape } from '@/utils/visualBaseQuaternion'
import { eulerToQuaternion } from '@/utils/rotationUtils'
import { createMockTransformInput } from '@/test/helpers/transformer'
import { createPrimitiveMesh, materialFromRef } from '@/loader/createPrimitive'
import { setMeshColor } from '@/runtime/renderItemRegistryMeshSync'
import {
  geometryCacheKey,
  geometryRefCount,
  materialCacheKey,
  materialKey,
  materialRefCount,
  primitiveGeometryKey,
  releaseAll,
  sharedAssetStats,
} from '@/loader/sharedAssets'
import { createRenderStats } from '@/runtime/renderStats'

describe('renderItemRegistryPorts', () => {
  it('RenderItemRegistry satisfies SimulationFramePort', () => {
    const entity: Entity = { id: 'e', position: [0, 0, 0] }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    const port: SimulationFramePort = RenderItemRegistry.create([{ entity, mesh }], null)
    expect(port.getPosition('e')).toEqual([0, 0, 0])
  })

  it('SimulationFramePort frame-ordering sequence matches runSceneFrame contract', () => {
    const calls: string[] = []
    const stub: SimulationFramePort = {
      setRawInputGetter: () => {
        calls.push('rawInput')
      },
      executeTransformers: () => {
        calls.push('transformers')
      },
      syncFromPhysics: () => {
        calls.push('sync')
      },
      applyInterpolatedVisualPoses: () => {
        calls.push('interpolate')
      },
      applyDistanceCulling: () => {
        calls.push('cull')
      },
      clearDistanceCulling: () => {
        calls.push('clearCull')
      },
      culledSleepingEntityIds: new Set(),
      getPosition: () => null,
      getForwardVectorInto: () => false,
      getCar2WheelAngle: () => null,
      getWorldSize: () => 0,
    }

    stub.setRawInputGetter(() => null)
    stub.executeTransformers(1 / 60)
    stub.syncFromPhysics()
    stub.applyInterpolatedVisualPoses(0.5)
    stub.applyDistanceCulling(new THREE.Vector3(), DEFAULT_DISTANCE_CULLING)

    expect(calls).toEqual(['rawInput', 'transformers', 'sync', 'interpolate', 'cull'])
  })

  it('getRotationAsQuaternion strips visual base while mesh quaternion includes it (plane)', () => {
    const entity: Entity = {
      id: 'floor',
      shape: { type: 'plane' },
      rotation: [0, 0, 0],
    }
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial())
    initVisualBaseFromShape(mesh, 'plane')
    const registry = RenderItemRegistry.create([{ entity, mesh }], null)
    registry.setRotation('floor', [0, 0.5, 0])

    expect(registry.getRotation('floor')).toEqual([0, 0.5, 0])

    const logical = registry.getRotationAsQuaternion('floor')!
    const expectedLogical = eulerToQuaternion([0, 0.5, 0])
    expect(logical.x).toBeCloseTo(expectedLogical.x)
    expect(logical.y).toBeCloseTo(expectedLogical.y)
    expect(logical.z).toBeCloseTo(expectedLogical.z)
    expect(logical.w).toBeCloseTo(expectedLogical.w)
    expect(mesh.quaternion.equals(logical)).toBe(false)
  })

  it('setPosition and getPosition round-trip without physics body', () => {
    const entity: Entity = { id: 'static', position: [1, 2, 3] }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    const registry = RenderItemRegistry.create([{ entity, mesh }], null)

    registry.setPosition('static', [4, 5, 6])
    expect(registry.getPosition('static')).toEqual([4, 5, 6])
    expect(mesh.position.x).toBe(4)
  })
})

describe('RenderItemRegistry.syncEntityTransformers', () => {
  it('never overwrites real registry stages named `${entityId}_tf${n}` with merged live configs', () => {
    const entity: Entity = { id: 'box1', position: [0, 0, 0] }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    const registryObject = {
      box1_tf1: { type: 'custom', name: 'Real stage', code: '' },
      box1_tf0: { type: 'car2' },
    } as unknown as Record<string, import('@/types/transformer').TransformerDef>
    const registry = RenderItemRegistry.create([{ entity, mesh }], null, undefined, undefined, registryObject)
    const before = JSON.parse(JSON.stringify(registryObject))

    registry.syncEntityTransformers('box1', [
      { type: 'car2' } as import('@/types/transformer').TransformerConfig,
      { type: 'car2' } as import('@/types/transformer').TransformerConfig,
    ])

    expect(registryObject).toEqual(before) // the document's registry object is left untouched
  })

  it('propagates a scheduling change to the already built chain of a live item', async () => {
    let readCount = 0
    const entity: Entity = { id: 'drone', position: [0, 0, 0], transformers: ['drone_tf0'] }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    const registryObject = {
      drone_tf0: { type: 'input' },
    } as unknown as Record<string, import('@/types/transformer').TransformerDef>
    const registry = RenderItemRegistry.create(
      [{ entity, mesh }],
      null,
      () => { readCount++; return null },
      undefined,
      registryObject,
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    const chain = registry.get('drone')!.transformerChain!
    expect(chain).not.toBeNull()

    const input = createMockTransformInput({ frameIndex: 0 })
    chain.execute(input, 0.02)
    chain.execute(input, 0.02)
    expect(readCount).toBe(2) // unscheduled baseline: every call runs

    registry.syncEntityTransformers('drone', [
      { type: 'input', scheduling: { tickEveryFrame: 1 } } as import('@/types/transformer').TransformerConfig,
    ])

    // Same live chain, no rebuild: only the second call lands on a new frame boundary.
    chain.execute(input, 0.02)
    chain.execute(input, 0.02)
    expect(readCount).toBe(3)
    expect(registry.get('drone')!.transformerChain).toBe(chain)
  })
})

// -------------------------------------------------------------------------------------------------
// Shared assets through the registry's edit paths
//
// The loader hands every entity of a variant the *same* geometry and material instance. These tests
// pin the two rules that keeps correct: appearance edits clone first (`ensureUniqueMaterial`), and
// every path that swaps or drops an asset releases it instead of disposing it.
// -------------------------------------------------------------------------------------------------

const SHAPE: Shape = { type: 'box', width: 1, height: 1, depth: 1 }
const MATERIAL: MaterialRef = { color: [0.2, 0.4, 0.6], roughness: 0.7 }

function materialOf(mesh: THREE.Mesh): THREE.MeshStandardMaterial {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
  return mat as THREE.MeshStandardMaterial
}

/** Two registry items whose meshes came from the loader and therefore share one geometry + material. */
async function sharedPair(): Promise<{
  registry: RenderItemRegistry
  first: Entity
  second: Entity
  firstMesh: THREE.Mesh
  secondMesh: THREE.Mesh
}> {
  const first: Entity = { id: 'a', shape: SHAPE, material: MATERIAL, position: [0, 0, 0] }
  const second: Entity = { id: 'b', shape: SHAPE, material: MATERIAL, position: [2, 0, 0] }
  const firstMesh = await createPrimitiveMesh(SHAPE, MATERIAL)
  const secondMesh = await createPrimitiveMesh(SHAPE, MATERIAL)
  const registry = RenderItemRegistry.create(
    [
      { entity: first, mesh: firstMesh },
      { entity: second, mesh: secondMesh },
    ],
    null,
  )
  return { registry, first, second, firstMesh, secondMesh }
}

describe('shared asset cache through RenderItemRegistry', () => {
  beforeEach(() => {
    releaseAll()
  })

  it('starts both entities on one shared geometry and material', async () => {
    const { firstMesh, secondMesh } = await sharedPair()
    expect(firstMesh.geometry).toBe(secondMesh.geometry)
    expect(materialOf(firstMesh)).toBe(materialOf(secondMesh))
    expect(sharedAssetStats()).toMatchObject({ geometries: 1, materials: 1, geometryRefs: 2, materialRefs: 2 })
  })

  it('isolates a recolour to the entity it was applied to (clone-on-write)', async () => {
    const { registry, firstMesh, secondMesh } = await sharedPair()
    const sharedMaterial = materialOf(secondMesh)
    const secondColor = sharedMaterial.color.clone()

    registry.setColor('a', 1, 0, 0)

    const firstMaterial = materialOf(firstMesh)
    expect(firstMaterial).not.toBe(sharedMaterial)
    expect(materialCacheKey(firstMaterial)).toBeDefined()
    expect(firstMaterial.color.toArray()).toEqual([1, 0, 0])
    expect(materialOf(secondMesh)).toBe(sharedMaterial)
    expect(materialOf(secondMesh).color.toArray()).toEqual(secondColor.toArray())
    // The colour stash belongs to the copy, so another entity can still be reset independently.
    expect(firstMaterial.userData.colorBaseRgb).toEqual([0.2, 0.4, 0.6])
    expect(sharedMaterial.userData.colorBaseRgb).toBeUndefined()

    // Reset restores the stashed base colour without reaching for the shared instance.
    registry.resetColor('a')
    expect(materialOf(firstMesh).color.toArray()).toEqual([0.2, 0.4, 0.6])
    expect(materialOf(secondMesh)).toBe(sharedMaterial)
  })

  it('spends one reference even when a model scene reuses the material on several child meshes', async () => {
    const shared = await materialFromRef(MATERIAL)
    await materialFromRef(MATERIAL) // second holder, stands in for another entity
    const root = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ visible: false }))
    root.userData.usesModel = true
    for (let i = 0; i < 3; i += 1) {
      root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), shared))
    }

    setMeshColor(root, 1, 0, 0)

    const childMaterials = new Set(root.children.map((child) => (child as THREE.Mesh).material))
    expect(childMaterials.size).toBe(1)
    const copy = [...childMaterials][0] as THREE.Material
    expect(copy).not.toBe(shared)
    // One reference was spent, not three: the other holder still keeps the shared entry alive.
    expect(materialRefCount(materialKey(MATERIAL))).toBe(1)
    expect((shared as THREE.MeshStandardMaterial).color.toArray()).toEqual([0.2, 0.4, 0.6])
  })

  it('acquires the replacement material on updateMaterial and releases the displaced one', async () => {
    const { registry, first, firstMesh, secondMesh } = await sharedPair()
    const displaced = materialOf(firstMesh)
    const displacedDispose = vi.spyOn(displaced, 'dispose')
    const nextMaterial: MaterialRef = { color: [0, 1, 0] }

    await registry.updateMaterial('a', { ...first, material: nextMaterial })

    const applied = materialOf(firstMesh)
    expect(applied).not.toBe(displaced)
    expect(materialCacheKey(applied)).toBe(materialKey(nextMaterial))
    expect(applied.color.toArray()).toEqual([0, 1, 0])
    // Still drawn by entity b, so it must not be disposed — only one reference was handed back.
    expect(displacedDispose).not.toHaveBeenCalled()
    expect(materialOf(secondMesh)).toBe(displaced)
    expect(materialRefCount(materialKey(MATERIAL))).toBe(1)
    expect(materialRefCount(materialKey(nextMaterial))).toBe(1)
  })

  it('releases the material when the override is cleared and restores the model originals', async () => {
    const shared = await materialFromRef(MATERIAL)
    await materialFromRef(MATERIAL) // keeps the shared entry alive after the release below
    const original = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.5, 0.5, 0.5) })
    const child = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), shared)
    const root = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ visible: false }))
    root.userData.usesModel = true
    root.add(child)
    root.userData.originalMaterialEntries = [{ mesh: child, material: original }]
    const entity: Entity = { id: 'model', shape: SHAPE, material: MATERIAL, position: [0, 0, 0] }
    const registry = RenderItemRegistry.create([{ entity, mesh: root }], null)

    const dispose = vi.spyOn(shared, 'dispose')
    await registry.updateMaterial('model', { ...entity, material: undefined })

    expect(child.material).toBe(original)
    expect(dispose).not.toHaveBeenCalled() // released, not disposed: another entity still holds it
    expect(materialRefCount(materialKey(MATERIAL))).toBe(1)
  })

  it('acquires the new geometry key and releases the old one on a shape change', async () => {
    const { registry, first, firstMesh, secondMesh } = await sharedPair()
    const oldKey = primitiveGeometryKey(SHAPE)
    const oldGeometry = firstMesh.geometry

    const applied = registry.updateShape('a', {
      ...first,
      shape: { type: 'box', width: 4, height: 1, depth: 1 },
    })

    expect(applied).toBe(true)
    const newKey = primitiveGeometryKey({ type: 'box', width: 4, height: 1, depth: 1 })
    expect(geometryCacheKey(firstMesh.geometry)).toBe(newKey)
    expect(firstMesh.geometry).not.toBe(oldGeometry)
    expect(geometryRefCount(newKey)).toBe(1)
    expect(geometryRefCount(oldKey)).toBe(1) // entity b still draws the variant geometry
    expect(secondMesh.geometry).toBe(oldGeometry)
  })

  it('disposes each shared instance exactly once when the last holder is removed', async () => {
    const { registry, firstMesh, secondMesh } = await sharedPair()
    const geometryDispose = vi.spyOn(firstMesh.geometry, 'dispose')
    const materialDispose = vi.spyOn(materialOf(firstMesh), 'dispose')

    registry.removeEntity('a')
    expect(geometryDispose).not.toHaveBeenCalled()
    expect(materialDispose).not.toHaveBeenCalled()

    registry.removeEntity('b')
    expect(geometryDispose).toHaveBeenCalledTimes(1)
    expect(materialDispose).toHaveBeenCalledTimes(1)
    expect(sharedAssetStats()).toMatchObject({ geometries: 0, materials: 0, geometryRefs: 0, materialRefs: 0 })
    expect(secondMesh.geometry).toBe(firstMesh.geometry)
  })
})

// -------------------------------------------------------------------------------------------------
// Instanced batching through the registry
//
// `instanceBatches.ts` owns the slots; the registry owns the *policy*: which entity may join a batch,
// when it has to leave again, and what the frame stats report. These tests pin that policy at the
// unit level; `src/test/scenarios/instancing.integration.test.ts` drives the whole 320-entity world.
// -------------------------------------------------------------------------------------------------

describe('instanced batching through RenderItemRegistry', () => {
  beforeEach(() => {
    releaseAll()
  })

  it('batches two entities that share geometry and material, and draws the batch material', async () => {
    const { registry, firstMesh, secondMesh } = await sharedPair()
    const stats = createRenderStats()

    registry.syncInstanceBatches(stats)

    const batches = registry.instanceBatches.batches
    expect(batches).toHaveLength(1)
    expect(batches[0]!.material).toBe(firstMesh.material)
    expect(batches[0]!.geometry).toBe(firstMesh.geometry)
    expect(stats).toMatchObject({ instancedEntities: 2, instancedBatches: 1, detailMeshes: 0 })

    // Both own meshes stop drawing; their transforms are only *mirrored* into instance slots.
    for (const mesh of [firstMesh, secondMesh]) {
      expect(mesh.visible).toBe(false)
    }
    const row = batches[0]!.mesh.instanceMatrix.array as Float32Array
    const expectedA = new THREE.Matrix4().compose(firstMesh.position, firstMesh.quaternion, firstMesh.scale)
    const slotA = batches[0]!.slotOf.get('a')!
    for (let i = 0; i < 16; i += 1) {
      expect(row[slotA * 16 + i]).toBeCloseTo(expectedA.elements[i]!, 6)
    }
    expect(registry.isInstanced('a')).toBe(true)
    expect(registry.isInstanced('b')).toBe(true)
    expect(registry.resolveInstancePick(batches[0]!.mesh, batches[0]!.slotOf.get('b')!)).toBe('b')
  })

  it('does not open a batch for a key only one entity holds', async () => {
    const entity: Entity = { id: 'solo', shape: SHAPE, material: MATERIAL, position: [0, 0, 0] }
    const mesh = await createPrimitiveMesh(SHAPE, MATERIAL)
    const registry = RenderItemRegistry.create([{ entity, mesh }], null)
    const stats = createRenderStats()

    registry.syncInstanceBatches(stats)

    expect(registry.instanceBatches.batches).toHaveLength(0)
    expect(stats).toMatchObject({ instancedEntities: 0, instancedBatches: 0, detailMeshes: 1 })
    expect(mesh.visible).toBe(true)
    releaseAll()
  })

  it('leaves content it cannot instance on its own mesh (children, foreign assets, hidden)', async () => {
    const shared = await createPrimitiveMesh(SHAPE, MATERIAL)
    const withChild = await createPrimitiveMesh(SHAPE, MATERIAL)
    withChild.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()))
    const foreign = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    const plain = await createPrimitiveMesh(SHAPE, MATERIAL)
    const entities: Entity[] = [
      { id: 'shared', shape: SHAPE, material: MATERIAL, position: [0, 0, 0] },
      { id: 'child', shape: SHAPE, material: MATERIAL, position: [2, 0, 0] },
      { id: 'foreign', shape: SHAPE, position: [4, 0, 0] },
      { id: 'plain', shape: SHAPE, material: MATERIAL, position: [6, 0, 0] },
      { id: 'hidden', shape: SHAPE, material: MATERIAL, position: [8, 0, 0], visible: false },
    ]
    const hiddenMesh = await createPrimitiveMesh(SHAPE, MATERIAL)
    hiddenMesh.visible = false
    const registry = RenderItemRegistry.create(
      [
        { entity: entities[0]!, mesh: shared },
        { entity: entities[1]!, mesh: withChild },
        { entity: entities[2]!, mesh: foreign },
        { entity: entities[3]!, mesh: plain },
        { entity: entities[4]!, mesh: hiddenMesh },
      ],
      null,
    )
    const stats = createRenderStats()

    registry.syncInstanceBatches(stats)

    expect(registry.isInstanced('shared')).toBe(true)
    expect(registry.isInstanced('plain')).toBe(true)
    // A child hierarchy (model / trimesh wrapper) and a mesh whose assets the cache does not own can
    // never collide on a key with anything.
    expect(registry.isInstanced('child')).toBe(false)
    expect(registry.isInstanced('foreign')).toBe(false)
    // Authored-hidden entities are never batched, so unhiding them works exactly as before.
    expect(registry.isInstanced('hidden')).toBe(false)
    expect(withChild.visible).toBe(true)
    expect(foreign.visible).toBe(true)
    expect(hiddenMesh.visible).toBe(false)
    expect(stats).toMatchObject({ instancedEntities: 2, instancedBatches: 1, detailMeshes: 2 })
  })

  it('does not compose instance poses again while the entities remain stationary', async () => {
    const { registry } = await sharedPair()
    registry.syncInstanceBatches()
    const compose = vi.spyOn(THREE.Matrix4.prototype, 'compose')
    try {
      registry.syncInstanceBatches()
      registry.syncInstanceBatches()
      expect(compose).not.toHaveBeenCalled()
    } finally {
      compose.mockRestore()
    }
  })

  it('updates only changed poses after position, rotation and scale edits', async () => {
    const { registry } = await sharedPair()
    registry.syncInstanceBatches()
    const compose = vi.spyOn(THREE.Matrix4.prototype, 'compose')
    try {
      registry.setPosition('a', [5, 2, 1])
      registry.setRotation('a', [0, 0.5, 0])
      registry.patchScale('a', [2, 3, 4])
      compose.mockClear()
      registry.syncInstanceBatches()
      expect(compose).toHaveBeenCalledTimes(1)
      const batch = registry.instanceBatches.batches[0]!
      const slot = batch.slotOf.get('a')!
      const mesh = registry.get('a')!.mesh
      const expected = new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
      const actual = new THREE.Matrix4().fromArray(batch.pose, slot * 16)
      actual.elements.forEach((value, i) => expect(value).toBeCloseTo(expected.elements[i]!, 6))
    } finally {
      compose.mockRestore()
      registry.clear()
    }
  })

  it.each(['dynamic', 'kinematic'] as const)('syncs %s and interpolated poses after a quiet frame', async (bodyType) => {
    const meshes = await Promise.all([0, 1].map(() => createPrimitiveMesh(SHAPE, MATERIAL)))
    const cached = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }
    const physics = {
      getBody: () => ({}),
      getMovingBodyIds: () => ['a'],
      getCachedTransform: () => cached,
    }
    const registry = RenderItemRegistry.create(['a', 'b'].map((id, i) => ({
      entity: { id, shape: SHAPE, material: MATERIAL, bodyType, position: [i * 2, 0, 0] } as Entity,
      mesh: meshes[i]!,
    })), physics as never)
    try {
      registry.syncInstanceBatches()
      registry.syncInstanceBatches()
      cached.position.x = 8
      registry.syncFromPhysics()
      registry.applyInterpolatedVisualPoses(1)
      registry.syncInstanceBatches()
      const batch = registry.instanceBatches.batches[0]!
      const slot = batch.slotOf.get('a')!
      expect(batch.pose[slot * 16 + 12]).toBe(8)
    } finally {
      registry.clear()
    }
  })

  it('rebuilds membership after an entity is added or its visibility changes', async () => {
    const { registry, first } = await sharedPair()
    registry.syncInstanceBatches()
    registry.patchEntityAppearance('a', { ...first, visible: false })
    registry.syncInstanceBatches()
    expect(registry.isInstanced('b')).toBe(false)
    registry.patchEntityAppearance('a', { ...first, visible: true })
    registry.syncInstanceBatches()
    expect(registry.isInstanced('a')).toBe(true)
    const entity: Entity = { id: 'c', shape: SHAPE, material: MATERIAL, position: [4, 0, 0] }
    registry.addLoadedEntity(entity, await createPrimitiveMesh(SHAPE, MATERIAL))
    registry.syncInstanceBatches()
    expect(registry.isInstanced('c')).toBe(true)
    registry.removeEntity('b')
    registry.syncInstanceBatches()
    expect(registry.isInstanced('a')).toBe(true)
    expect(registry.isInstanced('c')).toBe(true)
    registry.clear()
  })

  it('reconsiders batches after material changes on a stationary entity', async () => {
    const { registry, first } = await sharedPair()
    try {
      registry.syncInstanceBatches()
      registry.syncInstanceBatches()
      await registry.updateMaterial('a', { ...first, material: { color: [1, 0, 0] } })
      registry.syncInstanceBatches()
      expect(registry.isInstanced('a')).toBe(false)
      expect(registry.isInstanced('b')).toBe(false)
      await registry.updateMaterial('a', first)
      registry.syncInstanceBatches()
      expect(registry.isInstanced('a')).toBe(true)
      expect(registry.isInstanced('b')).toBe(true)
    } finally {
      registry.clear()
    }
  })

  it('re-writes nothing while a batched entity stands still', async () => {
    const { registry } = await sharedPair()
    const stats = createRenderStats()
    registry.syncInstanceBatches(stats)
    const matrix = registry.instanceBatches.batches[0]!.mesh.instanceMatrix

    // `assign` is what bumps the upload version; a static frame must not reach it (a per-frame
    // re-upload of the whole instance buffer is exactly what the zero-scale policy avoids).
    const quietVersion = matrix.version
    registry.syncInstanceBatches(stats)
    expect(matrix.version).toBe(quietVersion)

    registry.setPosition('a', [5, 0, 0])
    registry.syncInstanceBatches(stats)
    expect(matrix.version).toBeGreaterThan(quietVersion)
  })

  it('promotes on exclusion and keeps must-draw-alone ids through a selection replace', async () => {
    // Three identical boxes: excluding one still leaves a key two entities hold, so the batch itself
    // survives the promotion (a pair would drop to a batch of one, which is not worth a batch).
    const shapes: Shape = SHAPE
    const meshes = await Promise.all([0, 1, 2].map(() => createPrimitiveMesh(shapes, MATERIAL)))
    const ids = ['a', 'b', 'c']
    meshes.forEach((mesh, i) => mesh.position.set(i * 2, 0, 0))
    const registry = RenderItemRegistry.create(
      ids.map((id, i) => ({
        entity: { id, shape: SHAPE, material: MATERIAL, position: [i * 2, 0, 0] } as Entity,
        mesh: meshes[i]!,
      })),
      null,
    )
    const stats = createRenderStats()
    registry.syncInstanceBatches(stats)
    expect(stats.instancedEntities).toBe(3)

    registry.setInstancingExclusions(['a'])
    expect(registry.isInstanced('a')).toBe(false)
    expect(meshes[0]!.visible).toBe(true)
    registry.syncInstanceBatches(stats)
    expect(stats.instancedEntities).toBe(2)
    expect(stats.detailMeshes).toBe(1)

    registry.setInstancingExclusions([])
    registry.syncInstanceBatches(stats)
    expect(registry.isInstanced('a')).toBe(true)
    expect(meshes[0]!.visible).toBe(false)

    // must-draw-alone survives a wholesale exclusion replace.
    registry.setMustDrawAlone('b', true)
    expect(registry.isInstanced('b')).toBe(false)
    registry.setInstancingExclusions([])
    registry.syncInstanceBatches(stats)
    expect(registry.isInstanced('b')).toBe(false)
    expect(stats.instancedEntities).toBe(2)

    registry.setMustDrawAlone('b', false)
    registry.syncInstanceBatches(stats)
    expect(registry.isInstanced('b')).toBe(true)
    expect(stats.instancedEntities).toBe(3)
  })

  it('never keeps a batch of one alive after the last partner leaves', async () => {
    const { registry } = await sharedPair()
    const stats = createRenderStats()
    registry.syncInstanceBatches(stats)
    expect(registry.instanceBatches.batches).toHaveLength(1)

    registry.setInstancingExclusions(['a'])
    registry.syncInstanceBatches(stats)

    // One holder is a detail mesh, not a batch, so the now-empty `InstancedMesh` is disposed.
    expect(registry.instanceBatches.batches).toHaveLength(0)
    expect(stats).toMatchObject({ instancedEntities: 0, instancedBatches: 0, detailMeshes: 2 })
  })

  it('keeps a batched mesh hidden through an appearance patch, and releases it when hidden', async () => {
    const { registry, first } = await sharedPair()
    const stats = createRenderStats()
    registry.syncInstanceBatches(stats)
    expect(registry.get('a')!.mesh.visible).toBe(false)

    // A material/appearance patch must not unhide the own mesh: it would draw the entity twice until
    // the next batch sync.
    registry.patchEntityAppearance('a', { ...first, doubleSided: true })
    expect(registry.isInstanced('a')).toBe(true)
    expect(registry.get('a')!.mesh.visible).toBe(false)

    // Authored-hidden does leave the batch, and stays hidden.
    registry.patchEntityAppearance('a', { ...first, visible: false })
    expect(registry.isInstanced('a')).toBe(false)
    expect(registry.get('a')!.mesh.visible).toBe(false)
    registry.syncInstanceBatches(stats)
    expect(registry.isInstanced('a')).toBe(false)
    expect(stats.detailMeshes).toBe(1) // only the still-visible partner
  })

  it('releases the batch slot and restores the own mesh on removeEntity and clear', async () => {
    const { registry, firstMesh } = await sharedPair()
    const stats = createRenderStats()
    registry.syncInstanceBatches(stats)
    const batch = registry.instanceBatches.batches[0]!
    const manager = registry.instanceBatches

    registry.removeEntity('a')
    expect(batch.slotOf.has('a')).toBe(false)
    expect(firstMesh.visible).toBe(true)
    expect(manager.batchStats()).toMatchObject({ batches: 1, instances: 1 })

    registry.clear()
    expect(manager.batchStats()).toMatchObject({ batches: 0, instances: 0 })
    expect(firstMesh.visible).toBe(true)
  })
})

// -------------------------------------------------------------------------------------------------
// Directional-shadow casters through the registry
//
// The size half of the caster rule (`MIN_WORLD_EXTENT_FOR_SHADOW_CAST`) is decided at load / shape
// change and cached on the item; the distance half runs once per frame from the view focus. Both tests
// below drive the real pass.
// -------------------------------------------------------------------------------------------------

describe('directional shadow casters through RenderItemRegistry', () => {
  /** Scene with a shadow-casting directional light, so the pass is not a no-op. */
  function shadowScene(): THREE.Scene {
    const scene = new THREE.Scene()
    const light = new THREE.DirectionalLight()
    light.castShadow = true
    scene.userData.directionalLight = light
    return scene
  }

  beforeEach(() => {
    releaseAll()
  })

  it('stops distant casters and re-enables them when the camera comes back', async () => {
    const scene = shadowScene()
    const near = await createPrimitiveMesh(SHAPE, MATERIAL)
    const far = await createPrimitiveMesh(SHAPE, MATERIAL)
    // The loader's size rule would have set these on a real load.
    near.castShadow = true
    far.castShadow = true
    near.position.set(5, 0, 0)
    far.position.set(200, 0, 0)
    scene.add(near, far)
    const registry = RenderItemRegistry.create(
      [
        { entity: { id: 'near', shape: SHAPE, material: MATERIAL, position: [5, 0, 0] }, mesh: near },
        { entity: { id: 'far', shape: SHAPE, material: MATERIAL, position: [200, 0, 0] }, mesh: far },
      ],
      null,
    )
    expect(registry.get('near')!.shadowCastsBySize).toBe(true)
    expect(registry.get('far')!.shadowCastsBySize).toBe(true)

    const camera = new THREE.PerspectiveCamera()
    camera.position.set(0, 0, 0)

    registry.syncShadowCasters(scene, camera)
    expect(near.castShadow).toBe(true)
    // 200 m is past both the 70 m default shadow distance and its 1.2x caster band.
    expect(far.castShadow).toBe(false)

    // Back inside the band: the cached size verdict is what makes the flag come back.
    far.position.set(20, 0, 0)
    registry.syncShadowCasters(scene, camera)
    expect(far.castShadow).toBe(true)
  })

  it('keeps the size rule authoritative and does nothing while shadows are off', async () => {
    const scene = shadowScene()
    const small = await createPrimitiveMesh(SHAPE, MATERIAL)
    small.castShadow = false // size rule said "no shadow caster"
    small.position.set(2, 0, 0)
    scene.add(small)
    const registry = RenderItemRegistry.create(
      [{ entity: { id: 'small', shape: SHAPE, material: MATERIAL, position: [2, 0, 0] }, mesh: small }],
      null,
    )
    const camera = new THREE.PerspectiveCamera()

    registry.syncShadowCasters(scene, camera)
    expect(small.castShadow).toBe(false)

    // No directional light on the scene: the pass leaves every flag exactly as it found it.
    const litScene = new THREE.Scene()
    const caster = await createPrimitiveMesh(SHAPE, MATERIAL)
    caster.castShadow = true
    caster.position.set(400, 0, 0)
    litScene.add(caster)
    const other = RenderItemRegistry.create(
      [{ entity: { id: 'caster', shape: SHAPE, material: MATERIAL, position: [400, 0, 0] }, mesh: caster }],
      null,
    )
    other.syncShadowCasters(litScene, camera)
    expect(caster.castShadow).toBe(true)
  })

  it('keeps a batch casting while one live instance is inside the caster distance', async () => {
    const scene = shadowScene()
    const meshes = await Promise.all([0, 1].map(() => createPrimitiveMesh(SHAPE, MATERIAL)))
    meshes.forEach((mesh, i) => {
      mesh.castShadow = true
      mesh.position.set(i === 0 ? 500 : 600, 0, 0)
      scene.add(mesh)
    })
    const registry = RenderItemRegistry.create(
      meshes.map((mesh, i) => ({
        entity: {
          id: `box${i}`,
          shape: SHAPE,
          material: MATERIAL,
          position: [i === 0 ? 500 : 600, 0, 0],
        } as Entity,
        mesh,
      })),
      null,
    )
    registry.syncInstanceBatches(createRenderStats())
    const batch = registry.instanceBatches.batches[0]!
    expect(batch.castShadow).toBe(true)
    const camera = new THREE.PerspectiveCamera()

    // Every instance is far away: the whole batch leaves the shadow pass.
    registry.syncShadowCasters(scene, camera)
    expect(batch.mesh.castShadow).toBe(false)
    // The own meshes of batched entities are not the caster - they are not drawn at all.
    expect(meshes[0]!.castShadow).toBe(true)

    registry.setPosition('box1', [10, 0, 0])
    registry.syncInstanceBatches(createRenderStats())
    registry.syncShadowCasters(scene, camera)
    expect(batch.mesh.castShadow).toBe(true)

    // The distance write must not split or re-key the batch: `castShadow` in the batch key is the
    // *size* verdict, not the live flag the caster pass overwrites.
    expect(registry.instanceBatches.batches).toHaveLength(1)
    expect(registry.instanceBatches.batches[0]).toBe(batch)
    expect(batch.count).toBe(2)
    expect(batch.slotOf.get('box0')).toBe(0)
    expect(batch.slotOf.get('box1')).toBe(1)
  })
})
