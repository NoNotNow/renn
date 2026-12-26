import * as THREE from 'three'
import { describe, it, expect, vi } from 'vitest'
import { loadWorld } from '@/loader/loadWorld'
import { createDefaultEntity, type AddableShapeType } from '@/data/entityDefaults'
import type { Entity, RennWorld } from '@/types/world'
import { getSceneUserData } from '@/types/sceneUserData'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { disposeStaleLoadWorldEntities } from '@/runtime/sceneRuntimeSessionLoad'
import {
  geometryCacheKey,
  geometryRefCount,
  materialCacheKey,
  primitiveGeometryKey,
  releaseAll,
  sharedAssetStats,
} from '@/loader/sharedAssets'

function minimalWorldWithShapes(): RennWorld {
  const types: AddableShapeType[] = ['box', 'sphere', 'cylinder', 'capsule', 'plane']
  const entities = types.map((t) => createDefaultEntity(t))
  return {
    version: '1.0',
    world: {
      gravity: [0, -9.81, 0],
      camera: { control: 'free', mode: 'follow', target: entities[0].id, distance: 10, height: 2 },
    },
    entities,
  }
}

function collectMeshes(obj: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = []
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) meshes.push(child)
  })
  return meshes
}

describe('loadWorld', () => {
  it('loads world with one entity of each primitive shape without throwing', async () => {
    const world = minimalWorldWithShapes()
    const result = await loadWorld(world)
    expect(result.entities).toHaveLength(5)
    expect(result.scene).toBeDefined()
    expect(result.world).toBe(world)
    expect(result.warnings).toEqual([])
  })

  it('loads hidden physics proxies without rendering their visuals', async () => {
    const world = minimalWorldWithShapes()
    world.entities[0]!.visible = false
    world.entities[1]!.colliderEnabled = false
    const { entities } = await loadWorld(world)
    expect(entities[0]!.mesh.visible).toBe(false)
    expect(entities[1]!.mesh.visible).toBe(true)
    expect(entities[1]!.entity.colliderEnabled).toBe(false)
  })

  it('returns one LoadedEntity per world entity with mesh and entity', async () => {
    const world = minimalWorldWithShapes()
    const { entities } = await loadWorld(world)
    for (const loaded of entities) {
      expect(loaded.entity).toBeDefined()
      expect(loaded.entity.id).toBeDefined()
      expect(loaded.mesh).toBeDefined()
      expect(loaded.mesh.name).toBe(loaded.entity.id)
    }
  })

  it('sets castShadow on default-size non-plane meshes and receiveShadow on all meshes', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [createDefaultEntity('box')],
    }
    const { entities } = await loadWorld(world)
    const meshes = collectMeshes(entities[0].mesh)
    expect(meshes.length).toBeGreaterThanOrEqual(1)
    for (const m of meshes) {
      expect(m.castShadow).toBe(true)
      expect(m.receiveShadow).toBe(true)
    }
  })

  it('skips castShadow for very small non-plane meshes (world AABB under threshold)', async () => {
    const tiny = createDefaultEntity('box')
    tiny.scale = [0.1, 0.1, 0.1]
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [tiny],
    }
    const { entities } = await loadWorld(world)
    const meshes = collectMeshes(entities[0].mesh)
    expect(meshes.length).toBeGreaterThanOrEqual(1)
    for (const m of meshes) {
      expect(m.castShadow).toBe(false)
      expect(m.receiveShadow).toBe(true)
    }
  })

  it('sets castShadow false on plane meshes, receiveShadow true', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [createDefaultEntity('plane')],
    }
    const { entities } = await loadWorld(world)
    const meshes = collectMeshes(entities[0].mesh)
    expect(meshes.length).toBeGreaterThanOrEqual(1)
    for (const m of meshes) {
      expect(m.castShadow).toBe(false)
      expect(m.receiveShadow).toBe(true)
    }
  })

  it('uses MeshStandardMaterial for primitives so they respond to lights', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [createDefaultEntity('box')],
    }
    const { entities } = await loadWorld(world)
    const mesh = entities[0].mesh
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    expect(mat).toBeInstanceOf(THREE.MeshStandardMaterial)
    expect(mat).not.toBeInstanceOf(THREE.MeshBasicMaterial)
  })

  it('sets directional shadow camera bounds based on the largest plane entity', async () => {
    const plane = createDefaultEntity('plane')
    plane.position = [10, 0, -20]
    plane.scale = [2, 3, 1]

    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [plane],
    }

    const { scene } = await loadWorld(world)
    const sceneUserData = getSceneUserData(scene)
    const dirLight = sceneUserData.directionalLight
    expect(dirLight).toBeDefined()

    const baseHalf = 100
    const halfX = baseHalf * Math.abs(plane.scale[0])
    const halfZ = baseHalf * Math.abs(plane.scale[1])
    const bound = Math.max(Math.abs(plane.position[0]) + halfX, Math.abs(plane.position[2]) + halfZ)
    const expectedExtent = Math.max(bound * 1.1, 40)

    const shadowCam = dirLight!.shadow.camera
    expect(shadowCam.left).toBeCloseTo(-expectedExtent)
    expect(shadowCam.right).toBeCloseTo(expectedExtent)
    expect(shadowCam.top).toBeCloseTo(expectedExtent)
    expect(shadowCam.bottom).toBeCloseTo(-expectedExtent)
  })

  it('applies linear fog when world.world.fog is set', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: {
        gravity: [0, -9.81, 0],
        skyColor: [0.5, 0.5, 0.5],
        fog: { color: [0.1, 0.2, 0.3], near: 15, far: 120 },
      },
      entities: [createDefaultEntity('box')],
    }
    const { scene } = await loadWorld(world)
    expect(scene.fog).toBeInstanceOf(THREE.Fog)
    const fog = scene.fog as THREE.Fog
    expect(fog.near).toBe(15)
    expect(fog.far).toBe(120)
    expect(fog.color.r).toBeCloseTo(0.1)
  })

  it('leaves fog disabled when world.world.fog is omitted', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [createDefaultEntity('box')],
    }
    const { scene } = await loadWorld(world)
    expect(scene.fog).toBeNull()
  })
})

// -------------------------------------------------------------------------------------------------
// Shared geometry/material cache through the real load path
// -------------------------------------------------------------------------------------------------

/**
 * 200 identical boxes (variant A) plus 50 identical spheres (variant B). Same shape dimensions and
 * same `MaterialRef` within a variant, so every entity of a variant is interchangeable.
 */
function twoVariantWorld(): RennWorld {
  const entities: Entity[] = []
  for (let i = 0; i < 250; i++) {
    const variantA = i < 200
    entities.push({
      id: `e${i}`,
      bodyType: 'static',
      shape: variantA
        ? { type: 'box', width: 1, height: 2, depth: 1 }
        : { type: 'sphere', radius: 0.75 },
      material: variantA
        ? { color: [0.2, 0.6, 0.3], roughness: 0.8 }
        : { color: [0.4, 0.4, 0.9] },
      position: [(i % 20) * 2, 0, Math.floor(i / 20) * 2],
    })
  }
  return { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities }
}

type SceneInventory = { geometries: number; materials: number }

/** Distinct geometry/material instances the scene actually draws with (mirrors the render benchmark). */
function sceneInventory(root: THREE.Object3D): SceneInventory {
  const geometries = new Set<string>()
  const materials = new Set<string>()
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return
    geometries.add(child.geometry.uuid)
    const slots = Array.isArray(child.material) ? child.material : [child.material]
    for (const slot of slots) materials.add(slot.uuid)
  })
  return { geometries: geometries.size, materials: materials.size }
}

function materialOf(mesh: THREE.Mesh): THREE.MeshStandardMaterial {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
  return mat as THREE.MeshStandardMaterial
}

describe('shared asset cache through the load path', () => {
  it('loads one geometry and one material per variant, isolates recolours and frees the caches on delete', async () => {
    releaseAll() // isolate from the worlds the tests above already loaded
    const { scene, entities } = await loadWorld(twoVariantWorld())
    const registry = RenderItemRegistry.create(entities, null)

    // 250 entities, two variants: 2 geometries and 2 materials, not 250 of each.
    expect(sceneInventory(scene)).toEqual({ geometries: 2, materials: 2 })
    expect(sharedAssetStats()).toMatchObject({ geometries: 2, materials: 2, geometryRefs: 250, materialRefs: 250 })

    // Entity 1 and 2 are both variant A, so they start on the same material instance.
    const first = registry.get('e0')!.mesh
    const second = registry.get('e1')!.mesh
    expect(materialOf(first)).toBe(materialOf(second))
    expect(first.geometry).toBe(second.geometry)

    // Recolour entity 1: clone-on-write hands it a material of its own, entity 2 keeps the base colour.
    const baseColor = materialOf(second).color.clone()
    registry.setColor('e0', 1, 0, 0)
    expect(materialOf(first)).not.toBe(materialOf(second))
    expect(materialCacheKey(materialOf(first))).toBeDefined()
    expect(materialOf(first).color.toArray()).toEqual([1, 0, 0])
    expect(materialOf(second).color.toArray()).toEqual(baseColor.toArray())

    // Changing a shape's dimensions keys a new geometry and releases the displaced one.
    const oldKey = geometryCacheKey(first.geometry)!
    expect(oldKey).toBe(primitiveGeometryKey({ type: 'box', width: 1, height: 2, depth: 1 }))
    const remodelled = registry.updateShape('e0', {
      ...registry.get('e0')!.entity,
      shape: { type: 'box', width: 3, height: 2, depth: 1 },
    })
    expect(remodelled).toBe(true)
    const newKey = geometryCacheKey(first.geometry)!
    expect(newKey).toBe(primitiveGeometryKey({ type: 'box', width: 3, height: 2, depth: 1 }))
    expect(newKey).not.toBe(oldKey)
    expect(geometryRefCount(oldKey)).toBe(199) // one box switched away from the variant
    expect(geometryRefCount(newKey)).toBe(1)

    // Every cached instance is disposed exactly once when the last holder releases it.
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    for (const { mesh } of entities) {
      mesh.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return
        geometries.add(child.geometry)
        const slots = Array.isArray(child.material) ? child.material : [child.material]
        for (const slot of slots) materials.add(slot)
      })
    }
    const geometryDisposes = [...geometries].map((g) => vi.spyOn(g, 'dispose'))
    const materialDisposes = [...materials].map((m) => vi.spyOn(m, 'dispose'))

    for (const { entity } of entities) registry.removeEntity(entity.id, scene)

    expect(sharedAssetStats()).toMatchObject({
      geometries: 0,
      materials: 0,
      geometryRefs: 0,
      materialRefs: 0,
    })
    for (const dispose of geometryDisposes) expect(dispose).toHaveBeenCalledTimes(1)
    for (const dispose of materialDisposes) expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('shares one placeholder box and material for entities that cannot be built', async () => {
    releaseAll()
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [{ id: 'no-shape-a' }, { id: 'no-shape-b' }],
    }
    const { entities } = await loadWorld(world)
    const [first, second] = entities.map((loaded) => loaded.mesh)

    expect(first!.geometry).toBe(second!.geometry)
    expect(first!.material).toBe(second!.material)
    expect(sharedAssetStats()).toMatchObject({ geometries: 1, materials: 1, geometryRefs: 2, materialRefs: 2 })

    const registry = RenderItemRegistry.create(entities, null)
    const geometryDispose = vi.spyOn(first!.geometry, 'dispose')
    const materialDispose = vi.spyOn(first!.material as THREE.Material, 'dispose')
    registry.clear()

    expect(geometryDispose).toHaveBeenCalledTimes(1)
    expect(materialDispose).toHaveBeenCalledTimes(1)
    expect(sharedAssetStats()).toMatchObject({ geometries: 0, materials: 0, geometryRefs: 0, materialRefs: 0 })
  })

  it('releases the meshes of a superseded load instead of leaking their cache references', async () => {
    releaseAll()
    const { entities } = await loadWorld(twoVariantWorld())
    expect(sharedAssetStats()).toMatchObject({ geometryRefs: 250, materialRefs: 250 })

    // A load that lost its generation is dropped before it reaches a registry (see
    // `executeSceneRuntimeLoadPath`); the meshes must go back to the cache, not vanish with it.
    disposeStaleLoadWorldEntities(entities)

    expect(sharedAssetStats()).toMatchObject({
      geometries: 0,
      materials: 0,
      geometryRefs: 0,
      materialRefs: 0,
    })
  })

  it('loads and tears down two worlds in sequence without leaking cache references', async () => {
    releaseAll()

    for (let pass = 0; pass < 2; pass += 1) {
      const { entities } = await loadWorld(twoVariantWorld())
      const registry = RenderItemRegistry.create(entities, null)
      expect(sharedAssetStats()).toMatchObject({ geometries: 2, materials: 2, geometryRefs: 250 })

      // Session teardown order: registry items first (each release), then the cache sweep.
      registry.clear()
      expect(sharedAssetStats()).toMatchObject({ geometries: 0, materials: 0, geometryRefs: 0, materialRefs: 0 })

      releaseAll() // idempotent: a second teardown path must find nothing to do
      expect(sharedAssetStats()).toMatchObject({
        geometries: 0,
        materials: 0,
        geometryRefs: 0,
        materialRefs: 0,
      })
    }
  })
})
