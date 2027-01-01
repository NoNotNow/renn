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
import {
  DEFAULT_SHADOW_DISTANCE,
  DEFAULT_SHADOW_MAP_SIZE,
  readDirectionalShadowSettingsInto,
  shadowCasterExclusionDistance,
  shouldCastShadowAtDistance,
  updateMeshCastShadowFromWorldAabb,
  type ResolvedDirectionalShadowSettings,
} from '@/utils/shadowBounds'
import { getSceneUserData } from '@/types/sceneUserData'
import { setVisualBaseFromShape } from '@/utils/visualBaseQuaternion'
import type { RenderItem } from './renderItem'
import type { InstanceBatch } from './instanceBatches'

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

/** Reused settings scratch: the caster pass reads the directional shadow settings once per frame. */
const _casterPassSettings: ResolvedDirectionalShadowSettings = {
  shadowDistance: DEFAULT_SHADOW_DISTANCE,
  shadowMapSize: DEFAULT_SHADOW_MAP_SIZE,
}

/**
 * Distance half of the directional-shadow caster rule, for every item of one frame.
 *
 * The **size** half (`MIN_WORLD_EXTENT_FOR_SHADOW_CAST`, plus "planes never cast") is decided once,
 * when a mesh is loaded or its shape changes, and cached on `RenderItem.shadowCastsBySize`. This pass
 * multiplies it with {@link shouldCastShadowAtDistance} measured from the view focus (the camera), so
 * an object far outside `world.directionalLight.shadowDistance` stops entering the shadow pass instead
 * of paying for a shadow that is already clipped by the shadow map. The cut-off band is
 * `1.2 x shadowDistance`, i.e. entirely outside the shadow frustum, so nothing pops.
 *
 * Settings are read **once per pass**, never per item. The whole pass is allocation-free: no world
 * vectors, no closures, and the per-batch rule uses a squared-distance compare.
 *
 * Batched items: an `InstancedMesh` carries a single `castShadow` for the whole batch, so a batch keeps
 * casting while at least one live instance is inside the caster distance. The own meshes of batched
 * entities are skipped - they are not drawn at all while the batch draws them.
 *
 * No-op while the scene's directional light does not cast shadows: nothing renders them, and rewriting
 * the flags would only churn.
 */
export function syncShadowCastersForPass(
  items: Iterable<RenderItem>,
  scene: THREE.Scene,
  camera: THREE.Camera,
  batches?: readonly InstanceBatch[],
): void {
  if (getSceneUserData(scene).directionalLight?.castShadow !== true) return
  const settings = readDirectionalShadowSettingsInto(scene, _casterPassSettings)
  const shadowDistance = settings.shadowDistance
  const eyeX = camera.position.x
  const eyeY = camera.position.y
  const eyeZ = camera.position.z

  for (const item of items) {
    // Drawn by a batch, not by its own mesh (see the batch rule below).
    if (item.instanceBatch) continue
    const p = item.mesh.position
    const dx = p.x - eyeX
    const dy = p.y - eyeY
    const dz = p.z - eyeZ
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
    const withinShadowDistance = shouldCastShadowAtDistance(distance, shadowDistance)
    item.mesh.castShadow = item.shadowCastsBySize && withinShadowDistance
    // Keep small character parts in the shadow pass while the character is
    // nearby, even when those parts are below the general prop size threshold.
    if (item.entity.characterRef && item.characterShadowInRange !== withinShadowDistance) {
      item.mesh.traverse((child) => {
        if (child instanceof THREE.Mesh && child.userData.characterShadowCaster) {
          child.castShadow = withinShadowDistance
        }
      })
      item.characterShadowInRange = withinShadowDistance
    }
  }

  if (!batches || batches.length === 0) return
  // Same threshold as `shouldCastShadowAtDistance`, squared so the per-instance loop needs no sqrt.
  const exclusion = shadowCasterExclusionDistance(shadowDistance)
  const exclusionSq = exclusion * exclusion
  for (const batch of batches) {
    // The batch key already folds in the size verdict of every entity it holds.
    if (batch.castShadow !== true) continue
    const pose = batch.pose
    let anyNear = false
    for (let slot = 0; slot < batch.count; slot += 1) {
      const offset = slot * 16
      const dx = pose[offset + 12] - eyeX
      const dy = pose[offset + 13] - eyeY
      const dz = pose[offset + 14] - eyeZ
      if (dx * dx + dy * dy + dz * dz <= exclusionSq) {
        anyNear = true
        break
      }
    }
    batch.mesh.castShadow = anyNear
  }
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

/**
 * Writes a per-entity colour into the mesh's own (clone-on-write) material.
 *
 * **Batched entities must be promoted first.** A mesh drawn through an `InstancedMesh` has no own
 * draw and its material is the shared one the whole batch uses, so the caller
 * (`RenderItemRegistry.setColor` / `resetColor`) releases the batch slot before calling this - that
 * is what keeps the write off the batch material and off every other instance's colour.
 */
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
  // While the entity is batched its own mesh must stay hidden (the batch manager owns that flag):
  // writing it here would draw the entity twice until the next batch sync. `RenderItemRegistry`
  // releases the batch slot when the entity turns invisible, and restores the flag then.
  if (!item.instanceBatch) mesh.visible = entity.visible !== false && !item.renderCulled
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
  // Remember the size verdict: the per-frame caster pass multiplies it with the distance rule and
  // writes the result to `mesh.castShadow`, so the two halves must stay separable.
  item.shadowCastsBySize = mesh.castShadow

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
 *
 * **Batched entities must be promoted first** (`RenderItemRegistry.updateMaterial` does): the
 * displaced material may be the batch material every other instance draws with, so this entity has
 * to be out of the batch before it swaps its own reference.
 */
export async function updateEntityMaterialSync(
  item: RenderItem,
  material: Entity['material'],
  assetResolver: DisposableAssetResolver | undefined,
  request: {
    isCurrent: () => boolean
    doubleSided: () => Entity['doubleSided']
    beforeCommit: () => void
  },
): Promise<void> {
  const mesh = item.mesh
  const isModelMesh = mesh.userData.usesModel === true || mesh.userData.isTrimeshSource === true
  const entries = mesh.userData.originalMaterialEntries as
    | Array<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }>
    | undefined
  // The originals belong to the model until it is disposed, even while an override is active.
  const released = new Set((entries ?? []).flatMap(entry => entry.material))
  if (isModelMesh && material === undefined) {
    if (!request.isCurrent()) return
    request.beforeCommit()
    if (entries && entries.length > 0) {
      for (const { mesh: childMesh, material: storedMat } of entries) {
        const current = childMesh.material
        childMesh.material = storedMat
        if (current !== storedMat) releaseMaterialSlots(current, released)
      }
    }
  } else {
    let forceDoubleSided = request.doubleSided() === true
    let newMat = await materialFromRef(material, assetResolver, { forceDoubleSided })
    // The model-side setting may change independently while a texture is loading.
    while (request.isCurrent() && forceDoubleSided !== (request.doubleSided() === true)) {
      releaseSharedMaterial(newMat)
      forceDoubleSided = request.doubleSided() === true
      newMat = await materialFromRef(material, assetResolver, { forceDoubleSided })
    }
    if (!request.isCurrent()) {
      releaseSharedMaterial(newMat)
      return
    }
    request.beforeCommit()
    if (isModelMesh) {
      let assigned = false
      mesh.traverse((child) => {
        if (child === mesh) return
        if (child instanceof THREE.Mesh) {
          const old = child.material
          child.material = newMat
          assigned = true
          releaseMaterialSlots(old, released)
        }
      })
      if (!assigned) releaseSharedMaterial(newMat)
    } else {
      const old = mesh.material
      mesh.material = newMat
      releaseMaterialSlots(old, new Set<THREE.Material>())
    }
  }
  const newEntity: Entity = { ...item.entity, material, doubleSided: request.doubleSided() }
  if (newEntity.material === undefined) delete newEntity.material
  if (newEntity.doubleSided === undefined) delete newEntity.doubleSided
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
