import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { convertZUpToYUpIfNeeded, normalizeSceneToUnitCube } from './normalizeModelToUnitCube'
import { extractMeshGeometry, getGeometryInfo } from './geometryExtractor'

const EPS = 1e-5

describe('convertZUpToYUpIfNeeded', () => {
  it('respects an authored Y-up root even when the model is longer along Z', () => {
    const scene = new THREE.Group()
    const root = new THREE.Group()
    root.userData.rennUpAxis = 'Y'
    root.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 10), new THREE.MeshBasicMaterial()))
    scene.add(root)

    convertZUpToYUpIfNeeded(scene)

    const size = new THREE.Box3().setFromObject(scene).getSize(new THREE.Vector3())
    expect(size.y).toBeCloseTo(2, 5)
    expect(size.z).toBeCloseTo(10, 5)
  })

  it('converts Z-up to Y-up when Z is the dominant axis', () => {
    // Box with Z as height (2x2x10) = Z-up model
    const geometry = new THREE.BoxGeometry(2, 2, 10)
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
    const scene = new THREE.Group()
    scene.add(mesh)

    convertZUpToYUpIfNeeded(scene)

    const box = new THREE.Box3().setFromObject(scene)
    const size = box.getSize(new THREE.Vector3())
    // After conversion: old Z (10) should become Y, so Y extent should be largest
    expect(size.y).toBeGreaterThanOrEqual(size.z - EPS)
    expect(size.y).toBeGreaterThanOrEqual(size.x - EPS)
  })

  it('leaves Y-up models unchanged when Y is dominant', () => {
    const geometry = new THREE.BoxGeometry(2, 10, 2)
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
    const scene = new THREE.Group()
    scene.add(mesh)

    const boxBefore = new THREE.Box3().setFromObject(scene)
    const sizeBefore = boxBefore.getSize(new THREE.Vector3())
    convertZUpToYUpIfNeeded(scene)
    const boxAfter = new THREE.Box3().setFromObject(scene)
    const sizeAfter = boxAfter.getSize(new THREE.Vector3())

    // Y-up model should be unchanged
    expect(sizeAfter.y).toBeCloseTo(sizeBefore.y, 5)
    expect(sizeAfter.x).toBeCloseTo(sizeBefore.x, 5)
    expect(sizeAfter.z).toBeCloseTo(sizeBefore.z, 5)
  })
})

describe('normalizeSceneToUnitCube', () => {
  it('updates cached bounds after baking positions so off-center panels remain visible', () => {
    const scene = new THREE.Group()
    const panelGeometry = new THREE.BoxGeometry(2, 2, 0.1)
    panelGeometry.translate(-3, 0, 4)
    // GLTFLoader supplies bounds in the original model coordinates.
    panelGeometry.computeBoundingBox()
    panelGeometry.computeBoundingSphere()
    const panel = new THREE.Mesh(panelGeometry, new THREE.MeshBasicMaterial())
    const body = new THREE.Mesh(new THREE.BoxGeometry(10, 5, 7), new THREE.MeshBasicMaterial())
    scene.add(body, panel)

    normalizeSceneToUnitCube(scene)
    scene.updateMatrixWorld(true)
    const actual = new THREE.Box3().setFromBufferAttribute(panel.geometry.getAttribute('position') as THREE.BufferAttribute)
    expect(panel.geometry.boundingBox!.min.distanceTo(actual.min)).toBeLessThan(EPS)
    expect(panel.geometry.boundingSphere!.center.distanceTo(actual.getCenter(new THREE.Vector3()))).toBeLessThan(EPS)
    const center = actual.getCenter(new THREE.Vector3())
    const ray = new THREE.Raycaster(new THREE.Vector3(center.x, center.y, 2), new THREE.Vector3(0, 0, -1))
    expect(ray.intersectObject(panel).length).toBeGreaterThan(0)
  })

  it('scales and centers a large box to fit in 1×1×1', () => {
    const geometry = new THREE.BoxGeometry(10, 10, 10)
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
    const scene = new THREE.Group()
    scene.add(mesh)

    normalizeSceneToUnitCube(scene)

    const extracted = extractMeshGeometry(scene, false)
    expect(extracted).not.toBeNull()
    const info = getGeometryInfo(extracted!)

    // All vertices in [-0.5, 0.5]³
    for (let i = 0; i < extracted!.vertices.length; i += 3) {
      expect(extracted!.vertices[i]).toBeGreaterThanOrEqual(-0.5 - EPS)
      expect(extracted!.vertices[i]).toBeLessThanOrEqual(0.5 + EPS)
      expect(extracted!.vertices[i + 1]).toBeGreaterThanOrEqual(-0.5 - EPS)
      expect(extracted!.vertices[i + 1]).toBeLessThanOrEqual(0.5 + EPS)
      expect(extracted!.vertices[i + 2]).toBeGreaterThanOrEqual(-0.5 - EPS)
      expect(extracted!.vertices[i + 2]).toBeLessThanOrEqual(0.5 + EPS)
    }

    // Largest dimension of bounds is 1
    const maxDim = Math.max(
      info.bounds.max.x - info.bounds.min.x,
      info.bounds.max.y - info.bounds.min.y,
      info.bounds.max.z - info.bounds.min.z
    )
    expect(maxDim).toBeCloseTo(1, 5)
  })

  it('centers geometry at origin', () => {
    const geometry = new THREE.BoxGeometry(4, 4, 4)
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
    mesh.position.set(100, 200, 300)
    const scene = new THREE.Group()
    scene.add(mesh)

    normalizeSceneToUnitCube(scene)

    const extracted = extractMeshGeometry(scene, false)
    expect(extracted).not.toBeNull()
    const info = getGeometryInfo(extracted!)

    const centerX =
      (info.bounds.min.x + info.bounds.max.x) / 2
    const centerY =
      (info.bounds.min.y + info.bounds.max.y) / 2
    const centerZ =
      (info.bounds.min.z + info.bounds.max.z) / 2

    expect(centerX).toBeCloseTo(0, 5)
    expect(centerY).toBeCloseTo(0, 5)
    expect(centerZ).toBeCloseTo(0, 5)
  })

  it('does nothing for empty scene', () => {
    const scene = new THREE.Group()
    expect(() => normalizeSceneToUnitCube(scene)).not.toThrow()
  })

  it('normalizes multiple meshes in one scene', () => {
    const group = new THREE.Group()
    const mesh1 = new THREE.Mesh(
      new THREE.BoxGeometry(5, 5, 5),
      new THREE.MeshBasicMaterial()
    )
    mesh1.position.set(-20, 0, 0)
    const mesh2 = new THREE.Mesh(
      new THREE.BoxGeometry(5, 5, 5),
      new THREE.MeshBasicMaterial()
    )
    mesh2.position.set(20, 0, 0)
    group.add(mesh1)
    group.add(mesh2)

    normalizeSceneToUnitCube(group)

    const extracted = extractMeshGeometry(group, false)
    expect(extracted).not.toBeNull()
    const info = getGeometryInfo(extracted!)

    const maxDim = Math.max(
      info.bounds.max.x - info.bounds.min.x,
      info.bounds.max.y - info.bounds.min.y,
      info.bounds.max.z - info.bounds.min.z
    )
    expect(maxDim).toBeCloseTo(1, 5)
  })
})
