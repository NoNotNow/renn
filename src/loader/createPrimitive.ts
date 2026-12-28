import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js'
import { registerCharacterClips } from '@/runtime/characterAnimation'
import type { Shape, Vec3, Rotation, MaterialRef, TrimeshSimplificationConfig } from '@/types/world'
import type { DisposableAssetResolver } from './assetResolverImpl'
import { PLANE_GEOMETRY_MAX_EDGE, PLANE_GEOMETRY_SEGMENTS } from './planeGeometryConstants'
import {
  SHARED_ASSET_KEY_VERSION,
  acquireGeometry,
  acquireMaterial,
  ensureUniqueMaterial,
  materialCacheKey,
  materialKey,
  materialRefCount,
  primitiveGeometryKey,
  releaseMaterial,
} from './sharedAssets'
import { disposeVideoAwareMaterial } from '@/utils/videoTextureLifecycle'
import { eulerToQuaternion } from '@/utils/rotationUtils'
import { convertZUpToYUpIfNeeded, normalizeSceneToUnitCube } from '@/utils/normalizeModelToUnitCube'
import { hasModelMotion } from '@/runtime/modelMotion'
import { normalizeModelTextureUVs } from '@/utils/normalizeModelTextureUVs'
import { initVisualBaseFromShape } from '@/utils/visualBaseQuaternion'
import {
  countTrianglesInObject3D,
  extractMeshGeometryFromMesh,
  triangleCountForBufferGeometry,
} from '@/utils/geometryExtractor'
import {
  computeTargetTriangleCount,
  ensureMeshoptSimplifierReady,
  shouldSimplifyGeometry,
  simplifyGeometry,
} from '@/utils/meshSimplifier'

function colorFromRef(material: MaterialRef | undefined): THREE.Color {
  if (material?.color && Array.isArray(material.color)) {
    const [r, g, b] = material.color
    return new THREE.Color(r, g, b)
  }
  return new THREE.Color(0.7, 0.7, 0.7)
}

export type MaterialFromRefOptions = {
  /** When true, assigns MeshStandardMaterial.side = DoubleSide; otherwise FrontSide. */
  forceDoubleSided?: boolean
}

/**
 * Loads the texture clone a material for `material` owns.
 *
 * The resolver caches image data; each material still needs its own UV transform and sampler
 * settings even when several surfaces share that image, so the source is cloned and the
 * `MaterialRef`'s mapping is applied to the clone.
 */
async function cloneMapTexture(
  material: MaterialRef | undefined,
  assetResolver: DisposableAssetResolver | undefined
): Promise<THREE.Texture | null> {
  if (!material?.map || !assetResolver) return null

  const textureLoader = new THREE.TextureLoader()
  const sourceTexture = assetResolver.isVideoAsset(material.map)
    ? await assetResolver.loadVideoTexture(material.map)
    : await assetResolver.loadTexture(material.map, textureLoader)
  if (!sourceTexture) return null

  const texture = sourceTexture.clone()
  const [repeatU, repeatV] = material.mapRepeat ?? [1, 1, 0]
  texture.repeat.set(repeatU, repeatV)

  const wrapMap: Record<string, THREE.Wrapping> = {
    repeat: THREE.RepeatWrapping,
    clampToEdge: THREE.ClampToEdgeWrapping,
    mirroredRepeat: THREE.MirroredRepeatWrapping,
  }
  texture.wrapS = wrapMap[material.mapWrapS ?? 'repeat']
  texture.wrapT = wrapMap[material.mapWrapT ?? 'repeat']

  texture.offset.set(material.mapOffset?.[0] ?? 0, material.mapOffset?.[1] ?? 0)
  texture.rotation = material.mapRotation ?? 0
  texture.needsUpdate = true
  return texture
}

/** Synchronous material construction for `acquireMaterial`; `texture` is preloaded by the caller. */
function buildStandardMaterial(
  material: MaterialRef | undefined,
  forceDoubleSided: boolean,
  texture: THREE.Texture | null
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: colorFromRef(material),
    roughness: material?.roughness ?? 0.5,
    metalness: material?.metalness ?? 0,
    side: forceDoubleSided ? THREE.DoubleSide : THREE.FrontSide,
  })

  if (texture) {
    mat.map = texture
    mat.needsUpdate = true
  }

  // Opacity / transparency (default 1 = opaque)
  const rawOpacity = material?.opacity ?? 1
  const opacity = Math.min(1, Math.max(0, Number.isFinite(rawOpacity) ? rawOpacity : 1))
  mat.opacity = opacity
  mat.transparent = opacity < 1
  if (opacity < 1) {
    mat.depthWrite = false
  }

  return mat
}

/**
 * `onDispose` hook for cached materials: frees the texture clone the factory attached, once, when
 * the material's last reference is released. The cache disposes the material object itself, so this
 * hook only owns `map` (including the video element behind a `VideoTexture`).
 */
function releaseMaterialMap(material: THREE.Material): void {
  if (!(material instanceof THREE.MeshStandardMaterial) || !material.map) return
  const map = material.map
  if (map instanceof THREE.VideoTexture) {
    // Pause and detach the element before the texture goes away — the same teardown the
    // `disposeMaterialOrArray` path applies. The cache already disposed the material; a second
    // `dispose()` on a Material only re-dispatches its 'dispose' event.
    disposeVideoAwareMaterial(material)
  }
  map.dispose()
}

/**
 * Hands a material from `materialFromRef` back to the cache. Never call `dispose()` on a shared
 * material: the cache disposes it when the last holder releases. Materials the cache does not own
 * (GLTF output, headless proxies) are disposed here instead.
 */
export function releaseSharedMaterial(material: THREE.Material): void {
  const key = materialCacheKey(material)
  if (key !== undefined && releaseMaterial(key, material)) return
  disposeVideoAwareMaterial(material)
}

/**
 * Builds (or reuses) the material for `material`.
 *
 * Materials are cached by `materialKey(materialRef, { forceDoubleSided })`, so every entity with the
 * same `MaterialRef` and side draws with one shared `MeshStandardMaterial` and one texture clone
 * instead of one per entity. The returned material is **shared**: appearance edits must go through
 * `ensureUniqueMaterial` first (see `renderItemRegistryMeshSync`), and the caller releases it with
 * `releaseSharedMaterial` / `disposeMeshHierarchy` — never `dispose()`.
 */
export async function materialFromRef(
  material: MaterialRef | undefined,
  assetResolver?: DisposableAssetResolver,
  options?: MaterialFromRefOptions
): Promise<THREE.MeshStandardMaterial> {
  const forceDoubleSided = options?.forceDoubleSided === true
  // A textured ref resolved without an asset resolver yields an untextured material; give it its own
  // key so a later resolved call for the same ref does not inherit the texture-less cache entry.
  const unresolvedMap = material?.map != null && assetResolver == null
  const key = unresolvedMap
    ? `${materialKey(material, { forceDoubleSided })}|unresolved`
    : materialKey(material, { forceDoubleSided })

  // A cached material already owns its texture clone; only a first acquire decodes the source.
  let texture = materialRefCount(key) > 0 ? null : await cloneMapTexture(material, assetResolver)
  if (texture && materialRefCount(key) > 0) {
    // Two entities awaited the same map and both missed the cache; keep the winner's clone only.
    texture.dispose()
    texture = null
  }

  return acquireMaterial(key, () => buildStandardMaterial(material, forceDoubleSided, texture), {
    onDispose: releaseMaterialMap,
  })
}

function applyTransform(
  mesh: THREE.Mesh,
  position: Vec3,
  rotation: Rotation,
  scale: Vec3
): void {
  mesh.position.set(position[0], position[1], position[2])
  const quat = eulerToQuaternion(rotation)
  mesh.quaternion.copy(quat)
  mesh.scale.set(scale[0], scale[1], scale[2])
}

const DEFAULT_MODEL_POSITION: Vec3 = [0, 0, 0]
const DEFAULT_MODEL_ROTATION: Rotation = [0, 0, 0]
const DEFAULT_MODEL_SCALE: Vec3 = [1, 1, 1]

// -------------------------------------------------------------------------------------------------
// Literal cache keys for the helper assets the loader builds by hand
//
// `primitiveGeometryKey` / `materialKey` encode entity-facing shapes and refs; these few objects (a
// trimesh's invisible wrapper, a model-on-primitive's clickable root) have no shape or ref of their
// own, so they are keyed by a literal string in the same `type/version/...` form. The geometry locks
// onto the box the loader builds; the materials are loader-internal, so no `MaterialRef` can key
// onto them by accident.
// -------------------------------------------------------------------------------------------------

/** `BoxGeometry(0.01, 0.01, 0.01)` — the trimesh source wrapper (see `TRIMESH_WRAPPER_BOX_EDGE`). */
const TRIMESH_WRAPPER_GEOMETRY_KEY = `geo/${SHARED_ASSET_KEY_VERSION}/trimesh-wrapper/edge=0.01`
/** Invisible material of the trimesh source wrapper. */
const TRIMESH_WRAPPER_MATERIAL_KEY = `mat/${SHARED_ASSET_KEY_VERSION}/trimesh-wrapper/invisible`
/** Invisible `MeshBasicMaterial` of the clickable root of a model-on-primitive entity. */
const MODEL_ROOT_MATERIAL_KEY = `mat/${SHARED_ASSET_KEY_VERSION}/model-root/invisible`

function applyModelTransform(
  modelScene: THREE.Object3D,
  modelPosition: Vec3,
  modelRotation: Rotation,
  modelScale: Vec3
): void {
  modelScene.position.set(modelPosition[0], modelPosition[1], modelPosition[2])
  modelScene.rotation.set(modelRotation[0], modelRotation[1], modelRotation[2])
  modelScene.scale.set(modelScale[0], modelScale[1], modelScale[2])
}

export type OriginalMaterialEntry = { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }

function applySideToMeshMaterials(mesh: THREE.Mesh, side: THREE.Side): void {
  const m = mesh.material
  if (Array.isArray(m)) {
    for (const mat of m) {
      mat.side = side
    }
  } else {
    m.side = side
  }
}

/**
 * Clone-on-write for the material override a model scene carries.
 *
 * A model scene puts one cached material on every child mesh, and every entity sharing that
 * `MaterialRef` holds the same instance, so writing `side` in place would change every other entity
 * too. Each *distinct* cached material is cloned once — not once per child mesh: the entity holds a
 * single cache reference to it, so a second clone-on-write would spend that reference twice and free
 * the shared entry while other entities still draw with it. Every slot that used the original is
 * remapped to the copy.
 *
 * GLTF materials are already per-entity clones, and `ensureUniqueMaterial` leaves materials the cache
 * does not own untouched, so this is a no-op for unshared scenes.
 */
function isolateSharedModelMaterials(modelScene: THREE.Object3D, side: THREE.Side): void {
  const copies = new Map<THREE.Material, THREE.Material>()

  modelScene.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.material) return
    const slots = Array.isArray(child.material) ? child.material : [child.material]
    for (const material of slots) {
      if (copies.has(material)) continue
      if (materialCacheKey(material) === undefined || material.side === side) continue
      const holder: { material: THREE.Material } = { material }
      ensureUniqueMaterial(holder)
      if (holder.material !== material) copies.set(material, holder.material)
    }
  })
  if (copies.size === 0) return

  modelScene.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.material) return
    const current = child.material
    child.material = Array.isArray(current)
      ? current.map((material) => copies.get(material) ?? material)
      : copies.get(current) ?? current
  })
}

/**
 * Sets material.side on every mesh under a GLTF visual root.
 * When `forceDoubleSide`, all drawable materials use DoubleSide.
 * When `usingMaterialOverride` and not forced, uses FrontSide (no per-file sides on the shared override).
 * Otherwise restores each slot's side from `originalMaterialEntries` clones (file defaults).
 *
 * The override material is shared between entities, so it is cloned on write when needed (see
 * `isolateSharedModelMaterials`).
 */
export function applyModelVisualSides(
  modelScene: THREE.Object3D,
  originalMaterialEntries: OriginalMaterialEntry[] | undefined,
  forceDoubleSide: boolean,
  usingMaterialOverride: boolean
): void {
  const entries = originalMaterialEntries ?? []
  const entryMap = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>()
  for (const e of entries) {
    entryMap.set(e.mesh, e.material)
  }

  if (forceDoubleSide) {
    isolateSharedModelMaterials(modelScene, THREE.DoubleSide)
  } else if (usingMaterialOverride) {
    isolateSharedModelMaterials(modelScene, THREE.FrontSide)
  }

  modelScene.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.material) return
    if (forceDoubleSide) {
      applySideToMeshMaterials(child, THREE.DoubleSide)
      return
    }
    if (usingMaterialOverride) {
      applySideToMeshMaterials(child, THREE.FrontSide)
      return
    }
    const stored = entryMap.get(child)
    if (!stored) {
      applySideToMeshMaterials(child, THREE.FrontSide)
      return
    }
    const cur = child.material
    if (Array.isArray(cur) && Array.isArray(stored)) {
      if (cur.length === stored.length) {
        for (let i = 0; i < cur.length; i++) {
          cur[i]!.side = stored[i]!.side
        }
      } else {
        applySideToMeshMaterials(child, THREE.FrontSide)
      }
      return
    }
    if (!Array.isArray(cur) && !Array.isArray(stored)) {
      cur.side = stored.side
      return
    }
    applySideToMeshMaterials(child, THREE.FrontSide)
  })
}

/**
 * Collect cloned materials from every mesh in the scene for later restore.
 *
 * Deliberately *not* cached: GLTF materials (and their textures) belong to the loaded file, are
 * cloned per entity so "clear material override" can restore them, and are disposed as loader-owned
 * objects by `disposeMeshHierarchy`. Only the override material that replaces them is shared.
 */
function collectOriginalMaterialClones(scene: THREE.Object3D): OriginalMaterialEntry[] {
  const entries: OriginalMaterialEntry[] = []
  scene.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material) {
      const mat = child.material
      const cloned = Array.isArray(mat) ? mat.map((m) => m.clone()) : mat.clone()
      entries.push({ mesh: child, material: cloned })
    }
  })
  return entries
}

/** GLTF visual subtree + stored material clones for an entity root mesh (model-on-primitive or trimesh). */
export function resolveGltfVisualContext(root: THREE.Mesh): {
  modelScene: THREE.Object3D
  originalMaterialEntries: OriginalMaterialEntry[] | undefined
} | null {
  if (root.userData.isTrimeshSource === true) {
    return {
      modelScene: root.userData.trimeshScene as THREE.Object3D,
      originalMaterialEntries: root.userData.originalMaterialEntries as OriginalMaterialEntry[] | undefined,
    }
  }
  if (root.userData.usesModel === true && root.children[0]) {
    return {
      modelScene: root.children[0]!,
      originalMaterialEntries: root.userData.originalMaterialEntries as OriginalMaterialEntry[] | undefined,
    }
  }
  return null
}

/**
 * Reduces triangle count for rendering (proportional per mesh) using the same simplification
 * settings as physics. Must run before `applyModelTransform`.
 * Preserves UVs and per-vertex `color` (when present) and recomputes vertex normals so textured
 * `MeshStandardMaterial` and **Use model colors** (`vertexColors`) still render correctly.
 *
 * Imported-model geometry deliberately stays per entity instead of going through the shared cache:
 * every step of the model import mutates vertex data of this entity's clone (`normalizeSceneToUnitCube`
 * re-clones, simplification swaps geometry and disposes the original), and the wrapper's own fallback
 * box is what `primitiveGeometryKey` keys. Sharing imported vertex data would need `modelGeometryKey`
 * plus an import pipeline that builds the geometry once and then only clones/references it; that is a
 * separate change. Ownership therefore follows the GLTF scene: `disposeMeshHierarchy` disposes it
 * directly instead of releasing a cache reference.
 */
export async function applyTrimeshVisualSimplification(
  modelScene: THREE.Object3D,
  simplification: TrimeshSimplificationConfig
): Promise<boolean> {
  await ensureMeshoptSimplifierReady()
  const totalTris = countTrianglesInObject3D(modelScene)
  if (!shouldSimplifyGeometry(totalTris, simplification)) return false

  const targetTotal = Math.min(
    computeTargetTriangleCount(totalTris, simplification),
    simplification.maxTriangles ?? totalTris
  )

  const meshes: THREE.Mesh[] = []
  modelScene.updateWorldMatrix(true, true)
  modelScene.traverse((c) => {
    if (c instanceof THREE.Mesh && c.geometry) meshes.push(c)
  })
  if (meshes.length === 0) return false

  const meshTrisList = meshes.map((m) => triangleCountForBufferGeometry(m.geometry))
  let lastNonZero = -1
  for (let i = 0; i < meshTrisList.length; i++) {
    if (meshTrisList[i]! > 0) lastNonZero = i
  }
  let acc = 0
  const budgets: number[] = []
  for (let i = 0; i < meshes.length; i++) {
    const mt = meshTrisList[i]!
    if (mt === 0) {
      budgets.push(0)
      continue
    }
    if (i === lastNonZero) {
      budgets.push(Math.max(0, targetTotal - acc))
    } else {
      const p = Math.floor((mt / totalTris) * targetTotal)
      budgets.push(p)
      acc += p
    }
  }

  let changed = false
  for (let i = 0; i < meshes.length; i++) {
    const mesh = meshes[i]!
    const meshTris = meshTrisList[i]!
    const meshTarget = Math.max(1, Math.min(meshTris, budgets[i] ?? 0))
    if (meshTris <= meshTarget) continue

    const sub: TrimeshSimplificationConfig = {
      ...simplification,
      enabled: true,
      maxTriangles: meshTarget,
      targetReduction: undefined,
    }
    const extracted = extractMeshGeometryFromMesh(mesh)
    if (!extracted) continue
    const result = simplifyGeometry(extracted, sub)
    if (result.reductionPercentage <= 0) continue
    const newGeom = new THREE.BufferGeometry()
    newGeom.setAttribute('position', new THREE.BufferAttribute(result.vertices, 3))
    newGeom.setIndex(new THREE.BufferAttribute(result.indices, 1))
    const nVerts = result.vertices.length / 3
    if (result.uvs && result.uvs.length === nVerts * 2) {
      newGeom.setAttribute('uv', new THREE.BufferAttribute(result.uvs, 2))
    }
    if (result.colors && result.colors.length === nVerts * 3) {
      newGeom.setAttribute('color', new THREE.BufferAttribute(result.colors, 3))
    }
    newGeom.computeVertexNormals()
    mesh.geometry.dispose()
    mesh.geometry = newGeom
    changed = true
  }
  return changed
}

/**
 * Creates a Three.js mesh for the given shape and material.
 * Does not set position/rotation/scale; caller applies those.
 *
 * IMPORTANT: geometry and material come from the shared asset cache. The caller owns one reference
 * to each and releases them with `disposeMeshHierarchy` (or `releaseGeometry` / `releaseSharedMaterial`)
 * — never with `dispose()`.
 */
export type CreatePrimitiveMeshOptions = {
  /** Applies to loaded trimesh GLTF visuals only. */
  doubleSided?: boolean
}

export async function createPrimitiveMesh(
  shape: Shape,
  materialRef: MaterialRef | undefined,
  assetResolver?: DisposableAssetResolver,
  modelPosition?: Vec3,
  modelRotation?: Rotation,
  modelScale?: Vec3,
  options?: CreatePrimitiveMeshOptions
): Promise<THREE.Mesh> {
  const pos = modelPosition ?? DEFAULT_MODEL_POSITION
  const rot = modelRotation ?? DEFAULT_MODEL_ROTATION
  const scl = modelScale ?? DEFAULT_MODEL_SCALE
  const mat = await materialFromRef(materialRef, assetResolver)
  let geometry: THREE.BufferGeometry

  // Dimensions and segment counts stay literal here on purpose: these constructor calls are the
  // single source `sharedAssets.test.ts` parses to prove the exported SEGMENT_* constants (which
  // `primitiveGeometryKey` encodes) still match what the loader builds, and
  // `createPrimitive.test.ts` checks the built geometry against the same constants. The cache key
  // comes from `primitiveGeometryKey(shape)`, so the two can only drift together — and then the
  // build fails instead of silently forking a key.
  switch (shape.type) {
    case 'box':
      geometry = acquireGeometry(primitiveGeometryKey(shape), () => new THREE.BoxGeometry(shape.width, shape.height, shape.depth))
      break
    case 'sphere':
      geometry = acquireGeometry(primitiveGeometryKey(shape), () => new THREE.SphereGeometry(shape.radius, 32, 32))
      break
    case 'cylinder':
      geometry = acquireGeometry(primitiveGeometryKey(shape), () => new THREE.CylinderGeometry(shape.radius, shape.radius, shape.height, 32))
      break
    case 'capsule':
      geometry = acquireGeometry(primitiveGeometryKey(shape), () => new THREE.CapsuleGeometry(shape.radius, Math.max(0, shape.height - 2 * shape.radius), 8, 16))
      break
    case 'cone':
      geometry = acquireGeometry(primitiveGeometryKey(shape), () => new THREE.ConeGeometry(shape.radius, shape.height, 32))
      break
    case 'pyramid':
      geometry = acquireGeometry(primitiveGeometryKey(shape), () => new THREE.ConeGeometry(shape.baseSize / Math.SQRT2, shape.height, 4))
      break
    case 'plane':
      geometry = acquireGeometry(primitiveGeometryKey(shape), () => new THREE.PlaneGeometry(PLANE_GEOMETRY_MAX_EDGE, PLANE_GEOMETRY_MAX_EDGE, PLANE_GEOMETRY_SEGMENTS, PLANE_GEOMETRY_SEGMENTS))
      break
    case 'trimesh': {
      // Load model if assetResolver is available
      if (shape.model && assetResolver) {
        const gltfLoader = new GLTFLoader()
        try {
          const gltf = await assetResolver.loadModel(shape.model, gltfLoader)
          if (gltf) {
            // Clone the loaded scene to create a new instance
            const modelScene = gltf.scene.clone(true)
            convertZUpToYUpIfNeeded(modelScene)
            normalizeSceneToUnitCube(modelScene)
            normalizeModelTextureUVs(modelScene)
            let trimeshGeometriesSimplified = false
            if (shape.simplification) {
              trimeshGeometriesSimplified = await applyTrimeshVisualSimplification(modelScene, shape.simplification)
            }
            // Store cloned materials for later restore when user clears override
            const originalMaterialEntries = collectOriginalMaterialClones(modelScene)
            const usingMatOverride = materialRef !== undefined
            if (usingMatOverride) {
              const material = await materialFromRef(materialRef, assetResolver, {
                forceDoubleSided: options?.doubleSided === true,
              })
              modelScene.traverse((child) => {
                if (child instanceof THREE.Mesh) {
                  child.material = material
                }
              })
            }
            applyModelVisualSides(modelScene, originalMaterialEntries, !!options?.doubleSided, usingMatOverride)
            const wrapperMesh = new THREE.Mesh(
              acquireGeometry(
                TRIMESH_WRAPPER_GEOMETRY_KEY,
                () => new THREE.BoxGeometry(0.01, 0.01, 0.01),
              ),
              acquireMaterial(
                TRIMESH_WRAPPER_MATERIAL_KEY,
                () => new THREE.MeshStandardMaterial({ visible: false }),
              ),
            )
            wrapperMesh.layers.set(1)
            wrapperMesh.add(modelScene)
            applyModelTransform(modelScene, pos, rot, scl)
            wrapperMesh.userData.isTrimeshSource = true
            wrapperMesh.userData.trimeshModel = shape.model
            wrapperMesh.userData.trimeshScene = modelScene
            wrapperMesh.userData.trimeshGeometriesSimplified = trimeshGeometriesSimplified
            wrapperMesh.userData.originalMaterialEntries = originalMaterialEntries
            // The wrapper carries its own material, so the one built above is only an outstanding
            // reference now — hand it straight back instead of leaking it.
            releaseSharedMaterial(mat)
            return wrapperMesh
          }
        } catch (error) {
          console.error(`[createPrimitive] Failed to load trimesh model ${shape.model}:`, error)
        }
      }
      console.warn('[createPrimitive] Trimesh model not loaded, using box fallback')
      geometry = acquireGeometry(primitiveGeometryKey(shape), () => new THREE.BoxGeometry(1, 1, 1))
      break
    }
    default:
      geometry = acquireGeometry(primitiveGeometryKey(shape), () => new THREE.BoxGeometry(1, 1, 1))
  }

  return new THREE.Mesh(geometry, mat)
}

/**
 * Creates only the Three.js geometry for a primitive shape (no mesh, no material).
 * Returns null for trimesh shapes — those require a full mesh rebuild.
 * Dimensions come from the shape; entity scale is applied via mesh.scale separately.
 *
 * The returned geometry is **shared** (cached by `primitiveGeometryKey`): the caller holds one
 * reference and must release it with `releaseGeometry` / `disposeMeshHierarchy`, never `dispose()`.
 */
export function createShapeGeometry(shape: Shape): THREE.BufferGeometry | null {
  const key = primitiveGeometryKey(shape)
  // Same literal constructor arguments as `createPrimitiveMesh` (see the drift note there).
  switch (shape.type) {
    case 'box':
      return acquireGeometry(key, () => new THREE.BoxGeometry(shape.width, shape.height, shape.depth))
    case 'sphere':
      return acquireGeometry(key, () => new THREE.SphereGeometry(shape.radius, 32, 32))
    case 'cylinder':
      return acquireGeometry(key, () => new THREE.CylinderGeometry(shape.radius, shape.radius, shape.height, 32))
    case 'capsule':
      return acquireGeometry(key, () => new THREE.CapsuleGeometry(shape.radius, Math.max(0, shape.height - 2 * shape.radius), 8, 16))
    case 'cone':
      return acquireGeometry(key, () => new THREE.ConeGeometry(shape.radius, shape.height, 32))
    case 'pyramid':
      return acquireGeometry(key, () => new THREE.ConeGeometry(shape.baseSize / Math.SQRT2, shape.height, 4))
    case 'plane':
      return acquireGeometry(key, () => new THREE.PlaneGeometry(PLANE_GEOMETRY_MAX_EDGE, PLANE_GEOMETRY_MAX_EDGE, PLANE_GEOMETRY_SEGMENTS, PLANE_GEOMETRY_SEGMENTS))
    case 'trimesh':
      return null
    default:
      return null
  }
}

/**
 * Builds a mesh for an entity: primitive from shape (or placeholder for trimesh/model).
 * Applies position, rotation, scale from entity.
 * If modelId is provided, loads and uses the 3D model for visuals (shape still used for physics).
 * modelPosition, modelRotation and modelScale apply only to the 3D model/trimesh child (relative to item).
 * modelSimplification decimates the visual GLTF only (physics stays the primitive).
 */
export async function buildEntityMesh(
  shape: Shape | undefined,
  materialRef: MaterialRef | undefined,
  position: Vec3,
  rotation: Rotation,
  scale: Vec3,
  assetResolver?: DisposableAssetResolver,
  modelId?: string,
  modelPosition?: Vec3,
  modelRotation?: Rotation,
  modelScale?: Vec3,
  modelSimplification?: TrimeshSimplificationConfig,
  doubleSided?: boolean
): Promise<THREE.Mesh> {
  const s = shape ?? { type: 'box' as const, width: 1, height: 1, depth: 1 }
  const pos = modelPosition ?? DEFAULT_MODEL_POSITION
  const rot = modelRotation ?? DEFAULT_MODEL_ROTATION
  const scl = modelScale ?? DEFAULT_MODEL_SCALE

  // If entity.model is specified, try to load it: shape-sized root (clickable) + model child (visual only)
  if (modelId && assetResolver) {
    const gltfLoader = new GLTFLoader()
    try {
      const gltf = await assetResolver.loadModel(modelId, gltfLoader)
      if (gltf) {
        let skinned = false
        gltf.scene.traverse((node) => { if (node instanceof THREE.SkinnedMesh) skinned = true })
        const hasClips = !!gltf.animations?.length
        let modelScene = skinned ? cloneSkeleton(gltf.scene) : gltf.scene.clone(true)
        convertZUpToYUpIfNeeded(modelScene)
        const articulated = hasModelMotion(modelScene)
        const vehicleRig = !!modelScene.getObjectByName('VehicleDoorPivot')
        if (articulated || hasClips || skinned || vehicleRig) {
          // Preserve authored pivots and skinning beneath a separate normalization transform.
          const box = new THREE.Box3().setFromObject(modelScene)
          const size = box.getSize(new THREE.Vector3())
          const maxDimension = Math.max(size.x, size.y, size.z)
          if (maxDimension > 0) {
            const normalization = new THREE.Group()
            normalization.userData.modelMotionCoordinateSpace = true
            normalization.scale.setScalar(1 / maxDimension)
            normalization.position.copy(box.getCenter(new THREE.Vector3())).multiplyScalar(-1 / maxDimension)
            normalization.add(modelScene)
            modelScene = new THREE.Group()
            modelScene.add(normalization)
          }
          modelScene.traverse((child) => {
            if (child instanceof THREE.Mesh) child.geometry = child.geometry.clone()
          })
        } else {
          normalizeSceneToUnitCube(modelScene)
        }
        normalizeModelTextureUVs(modelScene)
        const originalMaterialEntries = collectOriginalMaterialClones(modelScene)
        const usingMatOverride = materialRef !== undefined
        if (usingMatOverride) {
          const material = await materialFromRef(materialRef, assetResolver, {
            forceDoubleSided: doubleSided === true,
          })
          modelScene.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.material = material
            }
          })
        }
        if (modelSimplification?.enabled) {
          await applyTrimeshVisualSimplification(modelScene, modelSimplification)
        }
        applyModelVisualSides(modelScene, originalMaterialEntries, doubleSided === true, usingMatOverride)
        // Root mesh uses shape-sized geometry so the full shape is the clickable area (raycast hits this)
        const shapeGeometry = createShapeGeometry(s)
        const geometry = shapeGeometry ?? acquireGeometry(primitiveGeometryKey(s), () => new THREE.BoxGeometry(1, 1, 1))
        const resultMesh = new THREE.Mesh(
          geometry,
          acquireMaterial(MODEL_ROOT_MATERIAL_KEY, () => new THREE.MeshBasicMaterial({ visible: false }))
        )
        resultMesh.add(modelScene)
        applyModelTransform(modelScene, pos, rot, scl)
        applyTransform(resultMesh, position, rotation, scale)
        initVisualBaseFromShape(resultMesh, s.type)
        resultMesh.userData.usesModel = true
        if (articulated) resultMesh.userData.hasModelMotion = true
        if (hasClips) registerCharacterClips(resultMesh, modelScene, gltf.animations)
        resultMesh.userData.modelId = modelId
        resultMesh.userData.originalMaterialEntries = originalMaterialEntries
        return resultMesh
      }
    } catch (error) {
      console.error(`Failed to load entity model ${modelId}:`, error)
    }
  }

  // Default: create mesh from shape
  const mesh = await createPrimitiveMesh(s, materialRef, assetResolver, pos, rot, scl, { doubleSided })
  applyTransform(mesh, position, rotation, scale)
  initVisualBaseFromShape(mesh, s.type)
  return mesh
}
