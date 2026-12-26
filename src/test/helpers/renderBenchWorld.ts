/**
 * Synthetic render-path benchmark worlds (CPU side, no WebGL).
 *
 * Entities are real `Entity` documents from `src/types/world.ts`; one mesh per entity
 * is produced by the real loader path (`buildLoadedEntity` in `@/loader/loadWorld`,
 * which calls `buildEntityMesh` / `createPrimitiveMesh` and `materialFromRef`).
 *
 * Sharing: the real loader allocates a fresh `BoxGeometry` and `MeshStandardMaterial`
 * per entity. A benchmark world of repeated props must instead share one geometry and
 * material per *variant*, otherwise a batching/instancing pass has nothing to batch.
 * So each variant is built once through `buildLoadedEntity` and instances reuse the
 * prototype mesh's geometry and material, mirroring the metadata work that
 * `buildLoadedEntity` does per entity (name, `userData.entityId` / `entity` /
 * `bodyType`, pose + visual base quaternion, shadow flags, `visible`).
 *
 * Deterministic: scatter uses a seeded PRNG, so a given (kind, count) always yields
 * the same world. Positions, variant mix and extents are documented in
 * `agent-context/perf-render-baseline.md`.
 */

import * as THREE from 'three'
import type { Entity, MaterialRef, Shape, Vec3, Rotation } from '@/types/world'
import { DEFAULT_POSITION, DEFAULT_ROTATION, DEFAULT_SCALE } from '@/types/world'
import { buildLoadedEntity } from '@/loader/loadWorld'
import { RenderItem } from '@/runtime/renderItem'
import { computeMeshWorldMaxExtent } from '@/utils/meshWorldExtent'
import { eulerToQuaternion } from '@/utils/rotationUtils'
import { applyVisualBase, setVisualBaseFromShape } from '@/utils/visualBaseQuaternion'

export type RenderBenchWorldKind = 'forest' | 'urban' | 'dynamic'

/** Entity counts per world shape, as used by the baseline report. */
export const RENDER_BENCH_ENTITY_COUNTS: Record<RenderBenchWorldKind, readonly number[]> = {
  forest: [1000, 5000, 10000],
  urban: [1000, 5000],
  dynamic: [500, 1500],
}

export type RenderBenchWorld = {
  kind: RenderBenchWorldKind
  entityCount: number
  entities: Entity[]
  meshes: THREE.Mesh[]
  /** `RenderItem` per entity, built the way `RenderItemRegistry.create` builds them. */
  renderItems: RenderItem[]
  /** Flat scene holding every entity mesh (direct children only). */
  scene: THREE.Scene
  /** Distinct shape+material variants; equals the unique geometry/material count. */
  variantCount: number
  /** Side length of the square the entities are scattered over, in metres. */
  extentM: number
  dispose(): void
}

type VariantSpec = {
  shape: Shape
  material: MaterialRef
  /** Relative pick weight when scattering. */
  weight: number
  /** Scale range applied to the entity (not to the shared geometry). */
  scale?: [number, number]
  bodyType?: Entity['bodyType']
}

// ---------------------------------------------------------------------------
// Deterministic PRNG (mulberry32)
// ---------------------------------------------------------------------------

function createRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------------------------------------------------------------------------
// World shapes
// ---------------------------------------------------------------------------

/**
 * Forest: small tree-like props (cones, boxes, pyramids) over a large area.
 * Four variants, two shared materials families (trunk brown, foliage greens).
 */
const FOREST_VARIANTS: readonly VariantSpec[] = [
  {
    shape: { type: 'cone', radius: 1.6, height: 3.2 },
    material: { color: [0.18, 0.45, 0.2], roughness: 0.9 },
    weight: 4,
    scale: [0.8, 1.3],
  },
  {
    shape: { type: 'cone', radius: 1.2, height: 2.6 },
    material: { color: [0.14, 0.36, 0.17], roughness: 0.9 },
    weight: 3,
    scale: [0.9, 1.4],
  },
  {
    shape: { type: 'pyramid', baseSize: 2.2, height: 4.5 },
    material: { color: [0.2, 0.42, 0.22], roughness: 0.85 },
    weight: 2,
    scale: [0.7, 1.2],
  },
  {
    shape: { type: 'box', width: 0.4, height: 2.4, depth: 0.4 },
    material: { color: [0.3, 0.22, 0.15], roughness: 0.95 },
    weight: 1,
    scale: [0.9, 1.5],
  },
]

/** Urban: buildings and slabs at mixed scales, plus one huge ground plane. */
const URBAN_VARIANTS: readonly VariantSpec[] = [
  {
    shape: { type: 'box', width: 8, height: 18, depth: 8 },
    material: { color: [0.62, 0.63, 0.66], roughness: 0.75, metalness: 0.1 },
    weight: 4,
    scale: [0.6, 1.6],
  },
  {
    shape: { type: 'box', width: 12, height: 8, depth: 10 },
    material: { color: [0.72, 0.7, 0.66], roughness: 0.8 },
    weight: 3,
    scale: [0.7, 1.8],
  },
  {
    shape: { type: 'box', width: 20, height: 4, depth: 14 },
    material: { color: [0.58, 0.56, 0.54], roughness: 0.85 },
    weight: 2,
    scale: [0.5, 1.5],
  },
  {
    shape: { type: 'box', width: 0.4, height: 6, depth: 12 },
    material: { color: [0.5, 0.5, 0.52], roughness: 0.9 },
    weight: 2,
    scale: [0.8, 1.4],
  },
  {
    // Large ground plane: worldSize = 200, so the size-ratio rule never culls it.
    shape: { type: 'plane' },
    material: { color: [0.28, 0.3, 0.3], roughness: 0.95 },
    weight: 1,
    scale: [1, 1],
  },
]

/** Dynamic: mixed-size physics props (all `bodyType: 'dynamic'`). */
const DYNAMIC_VARIANTS: readonly VariantSpec[] = [
  {
    shape: { type: 'box', width: 1, height: 1, depth: 1 },
    material: { color: [0.75, 0.35, 0.25], roughness: 0.6 },
    weight: 4,
    scale: [0.5, 2],
    bodyType: 'dynamic',
  },
  {
    shape: { type: 'sphere', radius: 0.5 },
    material: { color: [0.25, 0.45, 0.75], roughness: 0.4, metalness: 0.2 },
    weight: 3,
    scale: [0.5, 2],
    bodyType: 'dynamic',
  },
  {
    shape: { type: 'cylinder', radius: 0.4, height: 1.2 },
    material: { color: [0.85, 0.75, 0.3], roughness: 0.5 },
    weight: 2,
    scale: [0.5, 1.8],
    bodyType: 'dynamic',
  },
  {
    shape: { type: 'capsule', radius: 0.35, height: 1.4 },
    material: { color: [0.4, 0.75, 0.5], roughness: 0.55 },
    weight: 1,
    scale: [0.6, 1.6],
    bodyType: 'dynamic',
  },
]

function variantsFor(kind: RenderBenchWorldKind): readonly VariantSpec[] {
  switch (kind) {
    case 'forest':
      return FOREST_VARIANTS
    case 'urban':
      return URBAN_VARIANTS
    case 'dynamic':
      return DYNAMIC_VARIANTS
  }
}

/** Mean XZ spacing between entities per world shape, in metres. */
function spacingFor(kind: RenderBenchWorldKind): number {
  switch (kind) {
    case 'forest':
      return 12
    case 'urban':
      return 24
    case 'dynamic':
      return 4
  }
}

/** Approximate half-height of a variant at unit scale, to sit props on the ground. */
function halfHeightOf(shape: Shape): number {
  switch (shape.type) {
    case 'box':
      return shape.height / 2
    case 'sphere':
      return shape.radius
    case 'cylinder':
      return shape.height / 2
    case 'capsule':
      return shape.height / 2
    case 'cone':
    case 'pyramid':
      return shape.height / 2
    case 'plane':
      return 0
    case 'trimesh':
      return 0.5
  }
}

function pickVariant(variants: readonly VariantSpec[], r: number): number {
  const total = variants.reduce((s, v) => s + v.weight, 0)
  let acc = 0
  const target = r * total
  for (let i = 0; i < variants.length; i++) {
    acc += variants[i]!.weight
    if (target < acc) return i
  }
  return variants.length - 1
}

// ---------------------------------------------------------------------------
// Mesh instantiation from a prototype built by the real loader
// ---------------------------------------------------------------------------

/**
 * Mirrors the metadata + pose work `buildLoadedEntity` performs, but reuses the
 * prototype mesh's geometry and material so the variant stays shared.
 */
function instantiateMesh(prototype: THREE.Mesh, entity: Entity): THREE.Mesh {
  const mesh = new THREE.Mesh(prototype.geometry, prototype.material)
  const position: Vec3 = entity.position ?? DEFAULT_POSITION
  const rotation: Rotation = entity.rotation ?? DEFAULT_ROTATION
  const scale: Vec3 = entity.scale ?? DEFAULT_SCALE

  mesh.position.set(position[0], position[1], position[2])
  const quat = eulerToQuaternion(rotation)
  setVisualBaseFromShape(mesh, entity.shape?.type)
  applyVisualBase(quat, mesh)
  mesh.quaternion.copy(quat)
  mesh.scale.set(scale[0], scale[1], scale[2])

  mesh.visible = entity.visible !== false
  mesh.name = entity.id
  mesh.userData.entityId = entity.id
  mesh.userData.entity = entity
  mesh.userData.bodyType = entity.bodyType ?? 'static'
  // Shadow flags come from the prototype (AABB-based castShadow decision).
  mesh.castShadow = prototype.castShadow
  mesh.receiveShadow = prototype.receiveShadow
  mesh.updateMatrixWorld(true)
  return mesh
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

/**
 * Builds a synthetic benchmark world of `entityCount` entities for `kind`.
 * Never touches physics, scripts, React or WebGL.
 */
export async function buildRenderBenchWorld(
  kind: RenderBenchWorldKind,
  entityCount: number,
): Promise<RenderBenchWorld> {
  const variants = variantsFor(kind)
  const rng = createRng(hashSeed(kind, entityCount))
  const spacing = spacingFor(kind)
  const extentM = Math.sqrt(entityCount) * spacing

  // One prototype per variant through the real loader path.
  const prototypes: THREE.Mesh[] = []
  for (let i = 0; i < variants.length; i++) {
    const spec = variants[i]!
    const protoEntity: Entity = {
      id: `renderBench_proto_${kind}_${i}`,
      bodyType: spec.bodyType ?? 'static',
      shape: spec.shape,
      material: spec.material,
      position: [0, 0, 0],
    }
    const loaded = await buildLoadedEntity(protoEntity, null)
    prototypes.push(loaded.mesh)
  }

  const entities: Entity[] = []
  const meshes: THREE.Mesh[] = []
  const renderItems: RenderItem[] = []

  for (let i = 0; i < entityCount; i++) {
    const vi = pickVariant(variants, rng())
    const spec = variants[vi]!
    const protoMesh = prototypes[vi]!
    const [minScale, maxScale] = spec.scale ?? [1, 1]
    const s = minScale + rng() * (maxScale - minScale)

    const x = (rng() - 0.5) * extentM
    const z = (rng() - 0.5) * extentM
    const y = halfHeightOf(spec.shape) * s

    const entity: Entity = {
      id: `${kind}_${i}`,
      bodyType: spec.bodyType ?? 'static',
      shape: spec.shape,
      material: spec.material,
      position: [x, y, z],
      rotation: [0, rng() * Math.PI * 2, 0],
      scale: [s, s, s],
    }

    const mesh = instantiateMesh(protoMesh, entity)
    entities.push(entity)
    meshes.push(mesh)
    const item = new RenderItem(entity, mesh, null)
    // Same cache step as `RenderItemRegistry.create` (refreshCullingWorldSize).
    item.worldSize = computeMeshWorldMaxExtent(mesh, entity)
    renderItems.push(item)
  }

  const scene = new THREE.Scene()
  scene.name = `renderBench_${kind}_${entityCount}`
  for (const mesh of meshes) scene.add(mesh)

  return {
    kind,
    entityCount,
    entities,
    meshes,
    renderItems,
    scene,
    variantCount: variants.length,
    extentM,
    dispose(): void {
      // Only the prototypes own the shared geometry/material instances.
      for (const proto of prototypes) {
        proto.geometry.dispose()
        const mat = proto.material
        if (Array.isArray(mat)) {
          for (const m of mat) m.dispose()
        } else {
          mat.dispose()
        }
      }
      scene.clear()
    },
  }
}

function hashSeed(kind: RenderBenchWorldKind, entityCount: number): number {
  let h = entityCount >>> 0
  for (let i = 0; i < kind.length; i++) {
    h = (Math.imul(h, 31) + kind.charCodeAt(i)) >>> 0
  }
  return h
}
