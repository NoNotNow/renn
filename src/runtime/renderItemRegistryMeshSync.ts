import * as THREE from 'three'
import type { Entity, Vec3, Rotation } from '@/types/world'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import {
  applyModelVisualSides,
  createShapeGeometry,
  materialFromRef,
  releaseSharedMaterial,
  resolveGltfVisualContext,
} from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import {
  ensureUniqueMaterial,
  geometryCacheKey,
  materialCacheKey,
  releaseGeometry,
} from '@/loader/sharedAssets'
import { syncShapeWireframeOverlay } from '@/loader/shapeWireframeOverlay'
import { updateMeshCastShadowFromWorldAabb } from '@/utils/shadowBounds'
import { setVisualBaseFromShape } from '@/utils/visualBaseQuaternion'
import type { RenderItem } from './renderItem'

const shapeUpdateShadowBox = new THREE.Box3()
const shapeUpdateShadowSize = new THREE.Vector3()

/**
 * Drops one reference to a cached geometry; disposes geometries the cache does not own (imported
 * models, headless proxies). Never `dispose()` a geometry that came out of `createShapeGeometry`.
 */
function releaseGeometryOrDispose(geometry: THREE.BufferGeometry): void {
  const key = geometryCacheKey(geometry)
  if (key !== undefined && releaseGeometry(key, geometry)) return
  geometry.dispose()
}

/**
 * Drops one reference to a cached material (sharing or clone-on-write copy); disposes loader-owned
 * materials (GLTF output) the way the pre-cache path did — with the texture clone the material
 * carries, which the cache's `onDispose` hook handles for cached materials.
 */
function releaseMeshMaterial(material: THREE.Material): void {
  if (materialCacheKey(material) !== undefined) {
    releaseSharedMaterial(material)
    return
  }
  if (material instanceof THREE.MeshStandardMaterial && material.map) {
    material.map.dispose()
  }
  material.dispose()
}

/** Releases a material slot (or array) once per identity, tracking what this call already freed. */
function releaseMaterialSlots(
  slot: THREE.Material | THREE.Material[] | null | undefined,
  released: Set<THREE.Material>,
): void {
  if (!slot) return
  if (Array.isArray(slot)) {
    for (const material of slot) releaseMaterialSlots(material, released)
    return
  }
  if (released.has(slot)) return
  released.add(slot)
  releaseMeshMaterial(slot)
}

/**
 * Releases every distinct geometry and material in the mesh hierarchy once.
 *
 * Releases are deduplicated by object identity because one acquisition can be attached to several
 * meshes (a model scene puts one override material on every child) — releasing per slot would
 * spend the entity's single reference more than once.
 */
function releaseMeshHierarchy(mesh: THREE.Mesh): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()

  const releaseSlot = (slot: THREE.Material | THREE.Material[]): void => {
    releaseMaterialSlots(slot, materials)
  }

  mesh.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    if (obj.geometry && !geometries.has(obj.geometry)) {
      geometries.add(obj.geometry)
      releaseGeometryOrDispose(obj.geometry)
    }
    if (obj.material) releaseSlot(obj.material)
  })

  const entries = mesh.userData.originalMaterialEntries as Array<{ mesh: THREE.Mesh; material: THREE.Material }> | undefined
  if (entries) {
    for (const { material: storedMat } of entries) {
      releaseSlot(storedMat)
    }
    delete mesh.userData.originalMaterialEntries
  }
}

/**
 * Dispose the mesh hierarchy's GPU resources: cached geometry/material references are released back
 * to the shared cache (it disposes them at the last holder), GLTF-owned ones are disposed directly.
 * Disposes stored originalMaterialEntries.
 */
export function disposeMeshHierarchy(mesh: THREE.Mesh): void {
  releaseMeshHierarchy(mesh)
}

/**
 * Clone-on-write every distinct cached material used in `root` once, then remap every slot.
 *
 * Shared materials are acquired once per entity but a model scene puts the same instance on several
 * child meshes, so a per-slot `ensureUniqueMaterial` would spend one reference repeatedly and free
 * the shared entry while other entities still draw with it. Materials the cache does not own (GLTF
 * clones) are left alone, so this costs nothing on an unshared hierarchy.
 */
function isolateHierarchyMaterials(root: THREE.Object3D): void {
  const copies = new Map<THREE.Material, THREE.Material>()

  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.material) return
    const slots = Array.isArray(child.material) ? child.material : [child.material]
    for (const material of slots) {
      if (copies.has(material) || materialCacheKey(material) === undefined) continue
      const holder: { material: THREE.Material } = { material }
      ensureUniqueMaterial(holder)
      if (holder.material !== material) copies.set(material, holder.material)
    }
  })
  if (copies.size === 0) return

  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.material) return
    const current = child.material
    child.material = Array.isArray(current)
      ? current.map((material) => copies.get(material) ?? material)
      : copies.get(current) ?? current
  })
}

export function setMeshColor(mesh: THREE.Mesh, r: number, g: number, b: number): void {
  // The material may be shared with other entities; give this one its own copy before writing.
  isolateHierarchyMaterials(mesh)
  const setColorOn = (mat: THREE.Material) => {
    if ('color' in mat && mat.color instanceof THREE.Color) {
      // stash the base color once so resetMeshColor can restore it (transformers can only set, never read)
      if (!mat.userData.colorBaseRgb) mat.userData.colorBaseRgb = [mat.color.r, mat.color.g, mat.color.b]
      mat.color.setRGB(r, g, b)
    }
  }
  if (mesh.userData.usesModel === true || mesh.userData.isTrimeshSource === true) {
    mesh.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material]
        mats.forEach(setColorOn)
      }
    })
  } else if (mesh.material) {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    mats.forEach(setColorOn)
  }
}

/** Restore the material colors stashed by setMeshColor (no-op for materials never overridden). */
export function resetMeshColor(mesh: THREE.Mesh): void {
  // Clone-on-write before the write, same as setMeshColor: the base colour belongs to this entity.
  isolateHierarchyMaterials(mesh)
  const resetOn = (mat: THREE.Material) => {
    const base = mat.userData.colorBaseRgb
    if (base && 'color' in mat && mat.color instanceof THREE.Color) mat.color.setRGB(base[0], base[1], base[2])
  }
  if (mesh.userData.usesModel === true || mesh.userData.isTrimeshSource === true) {
    mesh.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material]
        mats.forEach(resetOn)
      }
    })
  } else if (mesh.material) {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    mats.forEach(resetOn)
  }
}

export function getMeshColor(mesh: THREE.Mesh): [number, number, number] | null {
  const readColorFrom = (mat: THREE.Material): [number, number, number] | null => {
    if ('color' in mat && mat.color instanceof THREE.Color) {
      return [mat.color.r, mat.color.g, mat.color.b]
    }
    return null
  }
  if (mesh.userData.usesModel === true || mesh.userData.isTrimeshSource === true) {
    let result: [number, number, number] | null = null
    mesh.traverse((child) => {
      if (result !== null) return
      if (child instanceof THREE.Mesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material]
        for (const mat of mats) {
          result = readColorFrom(mat)
          if (result !== null) return
        }
      }
    })
    return result
  }
  if (mesh.material) {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const mat of mats) {
      const c = readColorFrom(mat)
      if (c !== null) return c
    }
  }
  return null
}

export function syncAllShapeWireframeOverlaysForItems(
  entities: Entity[],
  getItem: (id: string) => RenderItem | undefined,
): void {
  for (const entity of entities) {
    const item = getItem(entity.id)
    if (!item) continue
    const mesh = item.mesh
    if (!(mesh instanceof THREE.Mesh) || mesh.userData.usesModel !== true) continue
    syncShapeWireframeOverlay(mesh, entity)
  }
}

export type ModelTransformPatch = {
  modelPosition?: Vec3
  modelRotation?: Rotation
  modelScale?: Vec3
  doubleSided?: boolean
}

/**
 * Apply model transform to mesh hierarchy and entity snapshot; rebuild trimesh collider when needed.
 * Caller should refresh culling world size after this returns.
 */
export function applyModelTransformSync(
  id: string,
  item: RenderItem,
  patch: ModelTransformPatch,
  physicsWorld: PhysicsWorld | null,
): Entity {
  const mesh = item.mesh
  const modelScene =
    (mesh.userData.trimeshScene as THREE.Object3D | undefined) ??
    (mesh.userData.usesModel === true && mesh.children.length > 0 ? mesh.children[0] : null)
  const merged: Entity = { ...item.entity, ...patch }
  if ('doubleSided' in patch && !patch.doubleSided) {
    delete merged.doubleSided
  } else if ('doubleSided' in patch && patch.doubleSided) {
    merged.doubleSided = true
  }
  const nextEntity = merged

  const modelVisualTransformChanges =
    patch.modelPosition !== undefined ||
    patch.modelRotation !== undefined ||
    patch.modelScale !== undefined
  if (modelScene && modelVisualTransformChanges) {
    const modelPosition: Vec3 = nextEntity.modelPosition ?? [0, 0, 0]
    const modelRotation: Rotation = nextEntity.modelRotation ?? [0, 0, 0]
    const modelScale: Vec3 = nextEntity.modelScale ?? [1, 1, 1]
    modelScene.position.set(modelPosition[0], modelPosition[1], modelPosition[2])
    modelScene.rotation.set(modelRotation[0], modelRotation[1], modelRotation[2])
    modelScene.scale.set(modelScale[0], modelScale[1], modelScale[2])
  }

  item.entity = nextEntity
  if (mesh.userData.entity !== undefined) {
    mesh.userData.entity = nextEntity
  }

  if (
    modelVisualTransformChanges &&
    item.entity.shape?.type === 'trimesh' &&
    physicsWorld
  ) {
    physicsWorld.updateShape(id, item.entity, mesh)
  }

  const ctx = resolveGltfVisualContext(mesh)
  if (ctx) {
    applyModelVisualSides(
      ctx.modelScene,
      ctx.originalMaterialEntries,
      nextEntity.doubleSided === true,
      nextEntity.material !== undefined,
    )
  }

  return nextEntity
}

/** Sync registry entity snapshot and GLTF material sides (no material allocation). */
export function patchEntityAppearanceSync(item: RenderItem, entity: Entity): void {
  const mesh = item.mesh
  item.entity = entity
  mesh.userData.entity = entity
  mesh.visible = entity.visible !== false && !item.distanceCulled
  const ctx = resolveGltfVisualContext(mesh)
  if (!ctx) return
  applyModelVisualSides(
    ctx.modelScene,
    ctx.originalMaterialEntries,
    entity.doubleSided === true,
    entity.material !== undefined,
  )
}

/**
 * Hot-swap mesh geometry and rebuild physics collider for a primitive shape change.
 * Returns false for trimesh shapes (caller must full-reload).
 */
export function updateEntityShapeSync(
  id: string,
  item: RenderItem,
  newEntity: Entity,
  physicsWorld: PhysicsWorld | null,
): boolean {
  if (newEntity.shape?.type === 'trimesh') return false

  const newGeometry = createShapeGeometry(newEntity.shape ?? { type: 'box', width: 1, height: 1, depth: 1 })
  if (!newGeometry) return false

  const mesh = item.mesh
  const wasFlatShape = item.entity.shape?.type === 'plane'
  const isNowFlatShape = newEntity.shape?.type === 'plane'

  if (wasFlatShape !== isNowFlatShape) {
    const currentRotation = item.getRotation()
    setVisualBaseFromShape(mesh, newEntity.shape?.type)
    item.setRotation(currentRotation)
  }

  const oldGeometry = mesh.geometry
  mesh.geometry = newGeometry
  // `createShapeGeometry` acquires one reference for the new key; the displaced geometry is handed
  // back to the cache (other entities of the same variant may still hold it) instead of disposed.
  // Re-applying the same shape re-acquires the same instance, so the release balances that acquire.
  releaseGeometryOrDispose(oldGeometry)

  mesh.updateMatrixWorld(true)
  updateMeshCastShadowFromWorldAabb(
    mesh,
    newEntity.shape?.type === 'plane',
    shapeUpdateShadowBox,
    shapeUpdateShadowSize,
  )

  item.entity = newEntity
  mesh.userData.entity = newEntity

  if (physicsWorld) {
    physicsWorld.updateShape(id, newEntity, mesh)
  }

  syncShapeWireframeOverlay(mesh, newEntity)

  return true
}

/**
 * Replace mesh material from MaterialRef or restore model originals when material is cleared.
 *
 * The replacement comes from the shared cache and the displaced material is *released* (not
 * disposed): other entities of the same `MaterialRef` may still draw with it. Releases are
 * deduplicated by identity because one cached material can sit on several child meshes.
 */
export async function updateEntityMaterialSync(
  item: RenderItem,
  newEntity: Entity,
  assetResolver?: DisposableAssetResolver,
): Promise<void> {
  const mesh = item.mesh
  const isModelMesh = mesh.userData.usesModel === true || mesh.userData.isTrimeshSource === true
  if (isModelMesh && newEntity.material === undefined) {
    const entries = mesh.userData.originalMaterialEntries as
      | Array<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }>
      | undefined
    if (entries && entries.length > 0) {
      const released = new Set<THREE.Material>()
      for (const { mesh: childMesh, material: storedMat } of entries) {
        const current = childMesh.material
        childMesh.material = storedMat
        if (current !== storedMat) releaseMaterialSlots(current, released)
      }
    }
  } else {
    const newMat = await materialFromRef(newEntity.material, assetResolver, {
      forceDoubleSided: newEntity.doubleSided === true,
    })
    if (isModelMesh) {
      const released = new Set<THREE.Material>()
      mesh.traverse((child) => {
        if (child === mesh) return
        if (child instanceof THREE.Mesh) {
          const old = child.material
          child.material = newMat
          releaseMaterialSlots(old, released)
        }
      })
    } else {
      const old = mesh.material
      mesh.material = newMat
      releaseMaterialSlots(old, new Set<THREE.Material>())
    }
  }
  item.entity = newEntity
  mesh.userData.entity = newEntity
  if (isModelMesh) {
    const ctx = resolveGltfVisualContext(mesh)
    if (ctx) {
      applyModelVisualSides(
        ctx.modelScene,
        ctx.originalMaterialEntries,
        newEntity.doubleSided === true,
        newEntity.material !== undefined,
      )
    }
  }
}
