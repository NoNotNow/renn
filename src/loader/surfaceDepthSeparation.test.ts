import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { separateOverlappingSurfaces } from './surfaceDepthSeparation'
import { acquireGeometry, releaseGeometry, geometryCacheKey } from './sharedAssets'
import type { Entity } from '@/types/world'

function surface(id: string, x: number, y: number, yaw = 0) {
  const entity = { id, shape: { type: 'box', width: 10, height: 0.02, depth: 10 }, position: [x, y, 0], rotation: [0, yaw, 0] } as Entity
  const mesh: THREE.Mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 0.02, 10), new THREE.MeshBasicMaterial())
  mesh.position.set(x, y, 0)
  mesh.rotation.y = yaw
  return { entity, mesh }
}

function top(mesh: THREE.Mesh): number {
  mesh.geometry.computeBoundingBox()
  return mesh.position.y + mesh.geometry.boundingBox!.max.y * mesh.scale.y
}

describe('separateOverlappingSurfaces', () => {
  it('separates overlapping tops without changing entity or mesh poses', () => {
    const a = surface('a', 0, 0)
    const b = surface('b', 2, 0, Math.PI / 4)
    separateOverlappingSurfaces([b, a])
    expect(top(b.mesh) - top(a.mesh)).toBeGreaterThanOrEqual(0.0299)
    expect(b.mesh.position.y).toBe(0)
    expect(b.entity.position?.[1]).toBe(0)
  })

  it('leaves distant and sufficiently separated surfaces unchanged', () => {
    const a = surface('a', 0, 0)
    const b = surface('b', 30, 0)
    const c = surface('c', 0, 1)
    const original = [a.mesh.geometry, b.mesh.geometry, c.mesh.geometry]
    separateOverlappingSurfaces([a, b, c])
    expect([a.mesh.geometry, b.mesh.geometry, c.mesh.geometry]).toEqual(original)
  })

  it('keeps shifted geometry shared and releasable', () => {
    const a = surface('a', 0, 0)
    const b = surface('b', 0, 0)
    const c = surface('c', 30, 0)
    const d = surface('d', 30, 0)
    for (const item of [a, b, c, d]) {
      item.mesh.geometry = acquireGeometry('test/surface-box', () => new THREE.BoxGeometry(10, 0.02, 10))
    }
    separateOverlappingSurfaces([a, b, c, d])
    expect(b.mesh.geometry).toBe(d.mesh.geometry)
    for (const item of [a, b, c, d]) {
      const key = geometryCacheKey(item.mesh.geometry)!
      expect(releaseGeometry(key, item.mesh.geometry)).toBe(true)
    }
  })

  it('separates tilted surfaces along their shared normal', () => {
    const a = surface('a', 0, 0)
    const b = surface('b', 0, 0)
    a.mesh.rotation.z = Math.PI / 4
    b.mesh.rotation.z = Math.PI / 4
    const original = b.mesh.geometry
    separateOverlappingSurfaces([a, b])
    expect(b.mesh.geometry).not.toBe(original)
    b.mesh.geometry.computeBoundingBox()
    original.computeBoundingBox()
    expect(Math.abs(b.mesh.geometry.boundingBox!.getCenter(new THREE.Vector3()).y -
      original.boundingBox!.getCenter(new THREE.Vector3()).y)).toBeCloseTo(0.03)
    expect(b.mesh.position.toArray()).toEqual([0, 0, 0])
  })
})
