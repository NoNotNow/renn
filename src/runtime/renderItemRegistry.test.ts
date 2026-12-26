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
