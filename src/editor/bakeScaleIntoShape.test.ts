import * as THREE from 'three'
import { describe, it, expect } from 'vitest'
import { DEFAULT_SCALE } from '@/types/world'
import {
  bakeMeshScaleIntoModelScaleEntity,
  bakeScaleIntoPrimitiveShape,
} from '@/editor/bakeScaleIntoShape'
import type { Entity, Shape } from '@/types/world'
import { createShapeGeometry } from '@/loader/createPrimitive'
import { geometryRefCount, primitiveGeometryKey, releaseAll } from '@/loader/sharedAssets'

const baseEntity = (shape: Entity['shape']): Entity => ({
  id: 'e1',
  shape,
  scale: [1, 1, 1],
})

describe('bakeScaleIntoPrimitiveShape', () => {
  it('scales box dimensions per axis', () => {
    const e = baseEntity({ type: 'box', width: 2, height: 3, depth: 4 })
    const out = bakeScaleIntoPrimitiveShape(e, [2, 0.5, 1])
    expect(out?.scale).toEqual(DEFAULT_SCALE)
    expect(out?.shape?.type).toBe('box')
    if (out?.shape?.type === 'box') {
      expect(out.shape.width).toBe(4)
      expect(out.shape.height).toBe(1.5)
      expect(out.shape.depth).toBe(4)
    }
  })

  it('uses average scale for sphere radius', () => {
    const e = baseEntity({ type: 'sphere', radius: 2 })
    const out = bakeScaleIntoPrimitiveShape(e, [1, 2, 3])
    expect(out?.shape?.type).toBe('sphere')
    if (out?.shape?.type === 'sphere') {
      expect(out.shape.radius).toBeCloseTo(2 * 2) // avg = 2
    }
  })

  it('uses max(sx,sz) for cylinder radius and sy for height', () => {
    const e = baseEntity({ type: 'cylinder', radius: 1, height: 4 })
    const out = bakeScaleIntoPrimitiveShape(e, [2, 0.5, 1])
    expect(out?.shape?.type).toBe('cylinder')
    if (out?.shape?.type === 'cylinder') {
      expect(out.shape.radius).toBe(2)
      expect(out.shape.height).toBe(2)
    }
  })

  it('returns null for plane', () => {
    const e = baseEntity({ type: 'plane' })
    expect(bakeScaleIntoPrimitiveShape(e, [2, 2, 2])).toBeNull()
  })

  it('returns null for trimesh', () => {
    const e = baseEntity({ type: 'trimesh', model: 'm.glb' })
    expect(bakeScaleIntoPrimitiveShape(e, [2, 2, 2])).toBeNull()
  })
})

describe('bakeMeshScaleIntoModelScaleEntity', () => {
  it('multiplies modelScale by mesh scale and resets entity scale', () => {
    const e: Entity = {
      id: 'e1',
      shape: { type: 'trimesh', model: 'm.glb' },
      scale: [2, 1, 1],
      modelScale: [1, 2, 1],
    }
    const out = bakeMeshScaleIntoModelScaleEntity(e, [2, 0.5, 1])
    expect(out.scale).toEqual(DEFAULT_SCALE)
    expect(out.modelScale).toEqual([2, 1, 1])
  })
})

// -------------------------------------------------------------------------------------------------
// Share safety: geometry is one instance per shape key, so baking may only produce new entity data
// -------------------------------------------------------------------------------------------------

describe('bakeScaleIntoPrimitiveShape is share-safe', () => {
  it('returns a new shape object and leaves the input entity untouched', () => {
    const shape: Shape = { type: 'box', width: 2, height: 3, depth: 4 }
    const entity: Entity = { id: 'e1', shape, scale: [1, 1, 1] }
    const snapshot = JSON.parse(JSON.stringify(entity))

    const out = bakeScaleIntoPrimitiveShape(entity, [2, 0.5, 1])

    expect(out).not.toBeNull()
    expect(out!.shape).not.toBe(shape)
    expect(entity).toEqual(snapshot) // no in-place mutation of the live entity
    expect(shape.width).toBe(2)
    expect(shape.height).toBe(3)
    expect(shape.depth).toBe(4)
  })

  it('never touches the shared geometry a mesh draws with', () => {
    releaseAll()
    const shape: Shape = { type: 'box', width: 1, height: 1, depth: 1 }
    const shared = createShapeGeometry(shape)
    expect(shared).not.toBeNull()
    const positions = shared!.getAttribute('position')
    const before = Array.from(positions.array as Float32Array)
    const mesh = new THREE.Mesh(shared!, new THREE.MeshStandardMaterial())
    const entity: Entity = { id: 'e1', shape, scale: [1, 1, 1] }

    const baked = bakeScaleIntoPrimitiveShape(entity, [2, 3, 4])
    expect(baked).not.toBeNull()

    // Baking is data-only: same instance, same vertices, same cache reference count. The caller
    // (`applyGizmoScaleBake`) drops `mesh.scale` and swaps the geometry through `updateShape`.
    expect(mesh.geometry).toBe(shared)
    expect(Array.from(positions.array as Float32Array)).toEqual(before)
    expect(geometryRefCount(primitiveGeometryKey(shape))).toBe(1)
    expect(mesh.scale.toArray()).toEqual([1, 1, 1])
    releaseAll()
  })
})
