import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import * as THREE from 'three'
import { validateWorldDocument } from '@/schema/validate'
import { migrateWorldDocument } from '@/scripts/migrateWorld'
import type { RennWorld, Entity, Vec3, Rotation } from '@/types/world'
import {
  clampVideoTextureMaxAnisotropy,
  DEFAULT_GRAVITY,
  DEFAULT_POSITION,
  DEFAULT_ROTATION,
  DEFAULT_SCALE,
  resolveFogSettings,
} from '@/types/world'
import { buildEntityMesh } from './createPrimitive'
import { separateOverlappingSurfaces } from './surfaceDepthSeparation'
import {
  FALLBACK_BOX_EDGE,
  SHARED_ASSET_KEY_VERSION,
  acquireGeometry,
  acquireMaterial,
} from './sharedAssets'
import { syncShapeWireframeOverlay } from './shapeWireframeOverlay'
import {
  createAssetResolver,
  createAssetResolverFromGetter,
  type DisposableAssetResolver,
} from './assetResolverImpl'
import { isVideoMapAsset } from '@/utils/videoManager'
import { getSceneUserData } from '@/types/sceneUserData'
import { eulerToQuaternion } from '@/utils/rotationUtils'
import {
  applyDirectionalShadowCameraSettings,
  DIRECTIONAL_LIGHT_OFFSET_DISTANCE,
  resolveDirectionalShadowSettings,
  updateMeshCastShadowFromWorldAabb,
  writeDirectionalShadowSettings,
} from '@/utils/shadowBounds'
import { ensureMeshoptSimplifierReady } from '@/utils/meshSimplifier'
import { applySceneFog } from '@/utils/sceneFog'
import { createWorldLights } from './worldLights'

export interface LoadedEntity {
  entity: Entity
  mesh: THREE.Mesh
}

export interface LoadWorldResult {
  scene: THREE.Scene
  entities: LoadedEntity[]
  world: RennWorld
  assetResolver: DisposableAssetResolver | null
  /** Non-fatal schema drift messages (e.g. stripped unknown JSON fields). */
  warnings: string[]
}

/** Asset map or a getter so the resolver stays aligned with live maps (e.g. SceneView `assetsRef`). */
export type LoadWorldAssetsArg = Map<string, Blob> | (() => Map<string, Blob>)

// -------------------------------------------------------------------------------------------------
// Placeholder assets for entities that cannot be built
//
// These are shared like every other loader asset, so a world with many broken entities costs one
// box and one material instead of one per failure. The geometry key mirrors the cache's
// `default` branch so a placeholder box also shares with primitive fallbacks; the materials are
// loader-internal, so no `MaterialRef` can collide with them.
// -------------------------------------------------------------------------------------------------

/** `BoxGeometry(1, 1, 1)` shared with `primitiveGeometryKey`'s fallback branch. */
const PLACEHOLDER_GEOMETRY_KEY = `geo/${SHARED_ASSET_KEY_VERSION}/box-fallback/edge=${FALLBACK_BOX_EDGE}`
/** Grey material for an entity without a shape. */
const MISSING_SHAPE_MATERIAL_KEY = `mat/${SHARED_ASSET_KEY_VERSION}/placeholder/missing-shape`
/** Red wireframe material for an entity whose mesh failed to build. */
const FAILED_LOAD_MATERIAL_KEY = `mat/${SHARED_ASSET_KEY_VERSION}/placeholder/failed-load`

function placeholderBox(materialKey: string, createMaterial: () => THREE.MeshStandardMaterial): THREE.Mesh {
  return new THREE.Mesh(
    acquireGeometry(PLACEHOLDER_GEOMETRY_KEY, () => new THREE.BoxGeometry(1, 1, 1)),
    acquireMaterial(materialKey, createMaterial),
  )
}

/**
 * Loads a world document: validates, builds Three.js scene and entity meshes.
 * Does not run physics or scripts; caller attaches physics and script runner.
 */
export async function loadWorld(
  worldData: unknown,
  assets?: LoadWorldAssetsArg
): Promise<LoadWorldResult> {
  worldData = resolveGlobalCharacters(worldData as RennWorld)
  const warnings: string[] = []
  migrateWorldDocument(worldData, warnings)
  validateWorldDocument(worldData, {
    tolerateAdditionalProperties: true,
    logAdditionalProperties: true,
    warningsOut: warnings,
  })
  const world = worldData as RennWorld

  await ensureMeshoptSimplifierReady()

  const scene = new THREE.Scene()
  const userData = getSceneUserData(scene)

  userData.gravity = world.world.gravity ?? DEFAULT_GRAVITY

  const ambient = world.world.ambientLight
  if (ambient) {
    const [r, g, b] = ambient
    scene.add(new THREE.AmbientLight(new THREE.Color(r, g, b), 1))
  }

  const dirLightConfig = world.world.directionalLight
  const dirDirection = dirLightConfig?.direction ?? [1, 2, 1]
  const dirColor = dirLightConfig?.color ?? [1, 0.98, 0.9]
  const dirIntensity = dirLightConfig?.intensity ?? 1.2

  // Viewer-anchored shadow coverage: the ortho box follows the camera at a fixed radius instead of
  // spanning the largest ground plane, so texel density is a property of the settings, not the world.
  // A change to either setting rewrites `world.directionalLight`, which `worldChangesRequireSceneRebuild`
  // treats as a scene-rebuilding world edit, so the new values arrive here through a normal reload.
  const shadowSettings = resolveDirectionalShadowSettings(dirLightConfig)

  const dirLight = new THREE.DirectionalLight(
    new THREE.Color(dirColor[0], dirColor[1], dirColor[2]),
    dirIntensity
  )
  const [dx, dy, dz] = dirDirection
  const dist = DIRECTIONAL_LIGHT_OFFSET_DISTANCE
  dirLight.position.set(dx * dist, dy * dist, dz * dist)
  dirLight.target.position.set(0, 0, 0)
  dirLight.castShadow = true
  // Map size, bias/normalBias and the ortho depth range. The extent is set here around the load-time
  // focus (world origin, before any camera exists); the frame loop re-centres and texel-snaps it.
  const shadowExtent = applyDirectionalShadowCameraSettings(dirLight, dirDirection, shadowSettings)
  const shadowCam = dirLight.shadow.camera
  shadowCam.left = -shadowExtent
  shadowCam.right = shadowExtent
  shadowCam.top = shadowExtent
  shadowCam.bottom = -shadowExtent
  shadowCam.updateProjectionMatrix()
  scene.add(dirLight)
  scene.add(dirLight.target)
  userData.directionalLight = dirLight
  // Settings for `syncDirectionalLightShadowFocusToCamera` (per-frame fit), resolved and clamped once.
  writeDirectionalShadowSettings(scene, shadowSettings)

  // Extra world-space lights (`world.pointLights` / `world.spotLights`), additive and optional.
  // A world that lists neither creates nothing here, so its light set stays ambient + directional.
  const extraLights = createWorldLights(scene, world.world)
  if (extraLights.length > 0) userData.worldLights = extraLights

  const skyColor = world.world.skyColor
  if (skyColor) {
    const [r, g, b] = skyColor
    scene.background = new THREE.Color(r, g, b)
  }

  applySceneFog(scene, resolveFogSettings(world.world.fog, skyColor))

  userData.camera = world.world.camera ?? { control: 'free', mode: 'follow', target: '', distance: 10, height: 2 }
  userData.world = world

  const videoTextureMaxAnisotropy = clampVideoTextureMaxAnisotropy(world.world.videoTextureMaxAnisotropy)

  // Create asset resolver if assets are provided (getter = same URLs for scene lifetime; do not dispose mid-load)
  const assetResolver: DisposableAssetResolver | null =
    assets === undefined && !world.entities.some(entity => entity.characterRef)
      ? null
      : typeof assets === 'function'
        ? createAssetResolverFromGetter(assets, {
            isVideoAsset: (id) => isVideoMapAsset(id, world.assets, assets()),
            videoTextureMaxAnisotropy,
          })
        : createAssetResolver(assets ?? new Map(), {
            isVideoAsset: (id) => isVideoMapAsset(id, world.assets, assets ?? new Map()),
            videoTextureMaxAnisotropy,
          })

  const entities: LoadedEntity[] = []
  const shadowAabbBox = new THREE.Box3()
  const shadowAabbSize = new THREE.Vector3()

  for (const entity of world.entities) {
    const loaded = await buildLoadedEntity(entity, assetResolver ?? undefined, shadowAabbBox, shadowAabbSize)
    scene.add(loaded.mesh)
    entities.push(loaded)
  }

  separateOverlappingSurfaces(entities)

  return { scene, entities, world, assetResolver, warnings }
}

/** Build a single entity mesh (and metadata) without adding it to a scene. */
export async function buildLoadedEntity(
  entity: Entity,
  assetResolver?: DisposableAssetResolver | null,
  shadowAabbBox: THREE.Box3 = new THREE.Box3(),
  shadowAabbSize: THREE.Vector3 = new THREE.Vector3(),
): Promise<LoadedEntity> {
  const position: Vec3 = entity.position ?? DEFAULT_POSITION
  const rotation: Rotation = entity.rotation ?? DEFAULT_ROTATION
  const scale: Vec3 = entity.scale ?? DEFAULT_SCALE

  const shape = entity.shape
  let mesh: THREE.Mesh
  try {
    mesh = shape
      ? await buildEntityMesh(
          shape,
          entity.material,
          position,
          rotation,
          scale,
          assetResolver ?? undefined,
          entity.model,
          entity.modelPosition,
          entity.modelRotation,
          entity.modelScale,
          entity.shape?.type !== 'trimesh' ? entity.modelSimplification : undefined,
          entity.doubleSided,
        )
      : placeholderBox(MISSING_SHAPE_MATERIAL_KEY, () => new THREE.MeshStandardMaterial({ color: 0x888888 }))
  } catch (err) {
    console.warn(`[loadWorld] Failed to build mesh for entity "${entity.id}", using placeholder:`, err)
    mesh = placeholderBox(FAILED_LOAD_MATERIAL_KEY, () => new THREE.MeshStandardMaterial({ color: 0xff4444, wireframe: true }))
    mesh.position.set(position[0], position[1], position[2])
    mesh.quaternion.copy(eulerToQuaternion(rotation))
    mesh.scale.set(scale[0], scale[1], scale[2])
  }

  mesh.visible = entity.visible !== false
  mesh.name = entity.id
  mesh.userData.entityId = entity.id
  mesh.userData.entity = entity
  mesh.userData.bodyType = entity.bodyType ?? 'static'
  const isPlane = shape?.type === 'plane'
  mesh.updateMatrixWorld(true)
  mesh.traverse((child) => {
    child.userData.entityId = entity.id
    child.userData.entity = entity
    if (child instanceof THREE.Mesh) {
      updateMeshCastShadowFromWorldAabb(child, isPlane, shadowAabbBox, shadowAabbSize)
      // Character parts can be smaller than the general prop threshold. They
      // still need to cast onto neighbouring parts of the same character.
      if (entity.characterRef && child !== mesh) {
        child.userData.characterShadowCaster = true
        child.castShadow = true
      }
      child.receiveShadow = true
    }
  })

  if (mesh instanceof THREE.Mesh) {
    syncShapeWireframeOverlay(mesh, entity)
  }

  return { entity, mesh }
}
