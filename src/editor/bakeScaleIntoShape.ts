import type { Mesh } from 'three'
import type { Entity, Vec3 } from '@/types/world'
import { DEFAULT_SCALE } from '@/types/world'

/**
 * Scale baking is **data only**: these helpers return a new `Entity` (new shape object, never a
 * mutated one) and never touch `mesh.geometry`, its attributes or its material.
 *
 * That matters for the shared asset cache: the geometry a mesh draws with is one instance shared by
 * every entity of the same shape key, so baking a scale must not resize vertex data in place. The
 * caller (`RenderItemRegistry.applyGizmoScaleBake`) drops `mesh.scale` to 1 and routes the new shape
 * through `updateEntityShapeSync`, which acquires the geometry for the baked dimensions and releases
 * the old one.
 */

/**
 * Bakes mesh scale into primitive shape dimensions and resets entity.scale to [1,1,1].
 * Axis conventions match `colliderDescBuilder.createColliderDesc` (height on Y, horizontal radius from max(sx,sz)).
 *
 * Returns null for plane (no dimension fields to bake) or trimesh (use modelScale path).
 */
export function bakeScaleIntoPrimitiveShape(entity: Entity, meshScale: Vec3): Entity | null {
  const shape = entity.shape
  if (!shape) return null

  if (shape.type === 'trimesh' || shape.type === 'plane') return null

  const [sx, sy, sz] = meshScale
  const maxH = Math.max(sx, sz)

  switch (shape.type) {
    case 'box':
      return {
        ...entity,
        scale: DEFAULT_SCALE,
        shape: {
          ...shape,
          width: shape.width * sx,
          height: shape.height * sy,
          depth: shape.depth * sz,
        },
      }
    case 'sphere': {
      const avg = (sx + sy + sz) / 3
      return {
        ...entity,
        scale: DEFAULT_SCALE,
        shape: { ...shape, radius: shape.radius * avg },
      }
    }
    case 'cylinder':
      return {
        ...entity,
        scale: DEFAULT_SCALE,
        shape: {
          ...shape,
          radius: shape.radius * maxH,
          height: shape.height * sy,
        },
      }
    case 'capsule':
      return {
        ...entity,
        scale: DEFAULT_SCALE,
        shape: {
          ...shape,
          radius: shape.radius * maxH,
          height: shape.height * sy,
        },
      }
    case 'cone':
      return {
        ...entity,
        scale: DEFAULT_SCALE,
        shape: {
          ...shape,
          radius: shape.radius * maxH,
          height: shape.height * sy,
        },
      }
    case 'pyramid':
      return {
        ...entity,
        scale: DEFAULT_SCALE,
        shape: {
          ...shape,
          baseSize: shape.baseSize * maxH,
          height: shape.height * sy,
        },
      }
    default:
      return null
  }
}

/** For trimesh / entity.model wrapper meshes: fold mesh.scale into modelScale; reset entity.scale. */
export function bakeMeshScaleIntoModelScaleEntity(entity: Entity, meshScale: Vec3): Entity {
  const ms = entity.modelScale ?? DEFAULT_SCALE
  return {
    ...entity,
    scale: DEFAULT_SCALE,
    modelScale: [ms[0] * meshScale[0], ms[1] * meshScale[1], ms[2] * meshScale[2]],
  }
}

export function isModelBackedMesh(mesh: Mesh): boolean {
  return mesh.userData.isTrimeshSource === true || mesh.userData.usesModel === true
}
