import * as THREE from 'three'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MaterialRef, Shape } from '@/types/world'
import { PLANE_GEOMETRY_SEGMENTS } from '@/loader/planeGeometryConstants'
import {
  CAPSULE_CAP_SEGMENTS,
  CAPSULE_RADIAL_SEGMENTS,
  CONE_RADIAL_SEGMENTS,
  CYLINDER_RADIAL_SEGMENTS,
  FALLBACK_BOX_EDGE,
  PYRAMID_RADIAL_SEGMENTS,
  SPHERE_HEIGHT_SEGMENTS,
  SPHERE_WIDTH_SEGMENTS,
  TRIMESH_WRAPPER_BOX_EDGE,
  acquireGeometry,
  acquireMaterial,
  ensureUniqueMaterial,
  ensureUniqueMeshMaterials,
  geometryCacheKey,
  geometryRefCount,
  materialCacheKey,
  materialKey,
  materialRefCount,
  modelGeometryKey,
  primitiveGeometryKey,
  releaseAll,
  releaseAllGeometries,
  releaseGeometry,
  releaseMaterial,
  sharedAssetStats,
  sharedGeometryCount,
  sharedMaterialCount,
} from '@/loader/sharedAssets'

beforeEach(() => {
  releaseAll()
})

function makeBox(): THREE.BoxGeometry {
  return new THREE.BoxGeometry(1, 1, 1)
}

function makeRed(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: new THREE.Color(1, 0, 0) })
}

// -------------------------------------------------------------------------------------------------
// Geometry cache
// -------------------------------------------------------------------------------------------------

describe('geometry cache', () => {
  it('hands out one instance per key and disposes exactly once at the last release', () => {
    const shape: Shape = { type: 'box', width: 2, height: 3, depth: 4 }
    const key = primitiveGeometryKey(shape)
    const factory = vi.fn(() => new THREE.BoxGeometry(2, 3, 4))

    const first = acquireGeometry(key, factory)
    const second = acquireGeometry(key, factory)

    expect(second).toBe(first)
    expect(factory).toHaveBeenCalledTimes(1)
    expect(geometryCacheKey(first)).toBe(key)
    expect(geometryRefCount(key)).toBe(2)
    expect(sharedGeometryCount()).toBe(1)

    const dispose = vi.spyOn(first, 'dispose')
    expect(releaseGeometry(key, first)).toBe(true)
    expect(dispose).not.toHaveBeenCalled()
    expect(geometryRefCount(key)).toBe(1)
    expect(sharedGeometryCount()).toBe(1)

    expect(releaseGeometry(key, second)).toBe(true)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(geometryRefCount(key)).toBe(0)
    expect(sharedGeometryCount()).toBe(0)
    expect(geometryCacheKey(first)).toBeUndefined()

    // The entry is gone, so the next acquire rebuilds instead of reusing a disposed geometry.
    const rebuilt = acquireGeometry(key, factory)
    expect(factory).toHaveBeenCalledTimes(2)
    expect(rebuilt).not.toBe(first)
  })

  it('ignores a stale key or a geometry it does not own instead of disposing it', () => {
    const key = primitiveGeometryKey({ type: 'box', width: 1, height: 1, depth: 1 })
    const geometry = acquireGeometry(key, makeBox)
    const foreign = new THREE.BoxGeometry(1, 1, 1)
    const dispose = vi.spyOn(geometry, 'dispose')
    const foreignDispose = vi.spyOn(foreign, 'dispose')

    expect(releaseGeometry(key, foreign)).toBe(false)
    expect(releaseGeometry('geo/v1/unknown', geometry)).toBe(false)
    expect(releaseGeometry(key, geometry)).toBe(true)

    expect(dispose).toHaveBeenCalledTimes(1)
    expect(foreignDispose).not.toHaveBeenCalled()
  })

  it('refuses an empty key so no two callers can alias the whole cache', () => {
    expect(() => acquireGeometry('', makeBox)).toThrow(/non-empty/)
    expect(sharedGeometryCount()).toBe(0)
  })

  it('never shares geometry across distinct constructor arguments', () => {
    const variants: Shape[] = [
      { type: 'box', width: 1, height: 1, depth: 1 },
      { type: 'box', width: 2, height: 1, depth: 1 },
      { type: 'box', width: 1, height: 2, depth: 1 },
      { type: 'box', width: 1, height: 1, depth: 2 },
      { type: 'sphere', radius: 1 },
      { type: 'sphere', radius: 2 },
      { type: 'cylinder', radius: 1, height: 1 },
      { type: 'cylinder', radius: 1, height: 2 },
      { type: 'cylinder', radius: 2, height: 2 },
      { type: 'capsule', radius: 1, height: 2 },
      { type: 'capsule', radius: 1, height: 3 },
      { type: 'capsule', radius: 2, height: 1 },
      { type: 'cone', radius: 1, height: 2 },
      { type: 'cone', radius: 2, height: 2 },
      { type: 'pyramid', baseSize: 1, height: 2 },
      { type: 'pyramid', baseSize: 2, height: 2 },
      { type: 'plane' },
      { type: 'trimesh', model: 'tree' },
      { type: 'trimesh', model: 'tree', simplification: { enabled: true, maxTriangles: 500 } },
      { type: 'trimesh', model: 'tree', simplification: { enabled: true, maxTriangles: 400 } },
      { type: 'trimesh', model: 'tree', simplification: { enabled: false, maxTriangles: 500 } },
    ]

    const keys = variants.map((shape) => primitiveGeometryKey(shape))
    expect(new Set(keys).size).toBe(keys.length)

    const geometries = keys.map((key) => acquireGeometry(key, makeBox))
    expect(new Set(geometries).size).toBe(geometries.length)
    expect(sharedGeometryCount()).toBe(geometries.length)
  })
})

// -------------------------------------------------------------------------------------------------
// Key determinism
// -------------------------------------------------------------------------------------------------

describe('key determinism', () => {
  it('maps each primitive shape onto its exact constructor arguments', () => {
    const fixtures: Array<{ shape: Shape; key: string }> = [
      { shape: { type: 'box', width: 1, height: 2, depth: 3 }, key: 'geo/v1/box/w=1,h=2,d=3' },
      { shape: { type: 'sphere', radius: 1.5 }, key: 'geo/v1/sphere/r=1.5,ws=32,hs=32' },
      { shape: { type: 'cylinder', radius: 0.5, height: 4 }, key: 'geo/v1/cylinder/r=0.5,h=4,rs=32' },
      { shape: { type: 'capsule', radius: 1, height: 5 }, key: 'geo/v1/capsule/r=1,len=3,cs=8,rs=16' },
      { shape: { type: 'cone', radius: 2, height: 3 }, key: 'geo/v1/cone/r=2,h=3,rs=32' },
      {
        shape: { type: 'pyramid', baseSize: Math.SQRT2, height: 2 },
        key: 'geo/v1/pyramid/r=1,h=2,rs=4',
      },
      { shape: { type: 'plane' }, key: `geo/v1/plane/w=200,h=200,s=${PLANE_GEOMETRY_SEGMENTS}` },
      { shape: { type: 'trimesh', model: 'tree' }, key: 'geo/v1/trimesh-fallback/edge=1,simp=u' },
      {
        shape: { type: 'trimesh', model: 'tree', simplification: { enabled: true, maxTriangles: 500 } },
        key: 'geo/v1/trimesh-fallback/edge=1,simp=enabled=b:1,maxTriangles=n:500,targetReduction=u,algorithm=s:"meshoptimizer",maxError=n:0.01',
      },
    ]

    for (const { shape, key } of fixtures) {
      expect(primitiveGeometryKey(shape)).toBe(key)
    }

    // Same input, same string — twice, on freshly built objects as well.
    for (const { shape, key } of fixtures) {
      expect(primitiveGeometryKey({ ...shape })).toBe(key)
    }

    // Unknown shape types take the fallback-box branch rather than aliasing a real box key.
    const fallback = primitiveGeometryKey({ type: 'torus' } as unknown as Shape)
    expect(fallback).toBe('geo/v1/box-fallback/edge=1')
    expect(fallback).not.toBe(primitiveGeometryKey({ type: 'box', width: 1, height: 1, depth: 1 }))
  })

  it('normalizes capsule length the way the constructor argument does', () => {
    const clamped: Shape = { type: 'capsule', radius: 2, height: 1 }
    expect(primitiveGeometryKey(clamped)).toContain('len=0')
    expect(primitiveGeometryKey({ type: 'capsule', radius: 2, height: 4 })).toContain('len=0')
    expect(primitiveGeometryKey({ type: 'capsule', radius: 2, height: 5 })).toContain('len=1')
  })

  it('keys materials from data only, independent of MaterialRef insertion order', () => {
    const inOrder: MaterialRef = {
      color: [0.2, 0.4, 0.6],
      roughness: 0.3,
      metalness: 0.1,
      opacity: 0.75,
      map: 'asset:wood',
      mapRepeat: [2, 2, 0],
      mapWrapS: 'clampToEdge',
      mapWrapT: 'mirroredRepeat',
      mapOffset: [0.25, 0.5, 0],
      mapRotation: 0.5,
    }
    const reordered: MaterialRef = {
      mapRotation: 0.5,
      mapOffset: [0.25, 0.5, 0],
      mapWrapT: 'mirroredRepeat',
      mapWrapS: 'clampToEdge',
      mapRepeat: [2, 2, 0],
      map: 'asset:wood',
      opacity: 0.75,
      metalness: 0.1,
      roughness: 0.3,
      color: [0.2, 0.4, 0.6],
    }

    expect(materialKey(reordered)).toBe(materialKey(inOrder))
    expect(materialKey(inOrder, { forceDoubleSided: false })).toBe(materialKey(inOrder))
    expect(materialKey(inOrder, { forceDoubleSided: true })).not.toBe(materialKey(inOrder))
  })

  it('keys effective material values, matching what materialFromRef applies', () => {
    // Defaults collapse onto explicit default values.
    expect(materialKey(undefined)).toBe(materialKey({}))
    expect(materialKey({ roughness: 0.5, metalness: 0, opacity: 1 })).toBe(materialKey({}))
    // Opacity is clamped to 0..1 before it reaches the material.
    expect(materialKey({ opacity: 2 })).toBe(materialKey({ opacity: 1 }))
    expect(materialKey({ opacity: -1 })).toBe(materialKey({ opacity: 0 }))
    // Vec3 tuples compare by their first two entries, like texture.repeat / texture.offset.
    expect(materialKey({ mapRepeat: [2, 3, 0] })).toBe(
      materialKey({ mapRepeat: [2, 3] } as unknown as MaterialRef),
    )
    // Values that differ only in type must not collide.
    expect(materialKey({ map: '1' })).not.toBe(materialKey({ map: 1 } as unknown as MaterialRef))
    expect(materialKey({ roughness: 1 })).not.toBe(
      materialKey({ roughness: '1' } as unknown as MaterialRef),
    )
    expect(materialKey({ color: [1, 0, 0] })).not.toBe(
      materialKey({ color: ['1', 0, 0] } as unknown as MaterialRef),
    )
    // Colour alpha is dropped by materialFromRef (THREE.Color takes r, g, b only).
    expect(materialKey({ color: [1, 0, 0, 0.5] })).toBe(materialKey({ color: [1, 0, 0] }))
  })

  it('pins the exact material key text for the default and a fully specified ref', () => {
    expect(materialKey(undefined)).toBe(
      'mat/v1/color=[n:0.7,n:0.7,n:0.7]/roughness=n:0.5/metalness=n:0/opacity=n:1/side=s:"front"/map=u/mapRepeat=u/mapWrapS=s:"repeat"/mapWrapT=s:"repeat"/mapOffset=u/mapRotation=n:0',
    )
    expect(
      materialKey(
        {
          color: [1, 0, 0],
          roughness: 0.25,
          opacity: 0.5,
          map: 'asset:wood',
          mapRepeat: [2, 3, 0],
          mapWrapS: 'clampToEdge',
          mapOffset: [0.5, 0.25, 0],
          mapRotation: 1.5,
        },
        { forceDoubleSided: true },
      ),
    ).toBe(
      'mat/v1/color=[n:1,n:0,n:0]/roughness=n:0.25/metalness=n:0/opacity=n:0.5/side=s:"double"/map=s:"asset:wood"/mapRepeat=[n:2,n:3]/mapWrapS=s:"clampToEdge"/mapWrapT=s:"repeat"/mapOffset=[n:0.5,n:0.25]/mapRotation=n:1.5',
    )
  })

  it('distinguishes every material field that changes the compiled material or its samplers', () => {
    const refs: MaterialRef[] = [
      {},
      { color: [1, 0, 0] },
      { color: [1, 0, 0.0001] },
      { roughness: 0.4 },
      { metalness: 0.5 },
      { opacity: 0.5 },
      { map: 'asset:a' },
      { map: 'asset:b' },
      { map: 'asset:a', mapRepeat: [2, 3, 0] },
      { map: 'asset:a', mapRepeat: [3, 2, 0] },
      { map: 'asset:a', mapWrapS: 'clampToEdge' },
      { map: 'asset:a', mapWrapS: 'mirroredRepeat' },
      { map: 'asset:a', mapWrapT: 'clampToEdge' },
      { map: 'asset:a', mapOffset: [0.5, 0, 0] },
      { map: 'asset:a', mapRotation: 1 },
    ]

    const keys = refs.map((ref) => materialKey(ref))
    expect(new Set(keys).size).toBe(keys.length)

    const materials = keys.map((key) => acquireMaterial(key, makeRed))
    expect(new Set(materials).size).toBe(materials.length)
    expect(sharedMaterialCount()).toBe(materials.length)
  })

  it('keys imported models by asset id plus the simplification config', () => {
    expect(modelGeometryKey('tree.glb')).toBe('model/v1/s:"tree.glb"/simp=u')
    expect(modelGeometryKey('tree.glb', {})).toBe(
      'model/v1/s:"tree.glb"/simp=enabled=b:1,maxTriangles=u,targetReduction=u,algorithm=s:"meshoptimizer",maxError=n:0.01',
    )
    // Explicit defaults key the same as the implicit ones meshSimplifier applies.
    expect(modelGeometryKey('tree.glb', { enabled: true, maxError: 0.01 })).toBe(
      modelGeometryKey('tree.glb', {}),
    )
    expect(modelGeometryKey('tree.glb', { maxTriangles: 500, enabled: true })).toBe(
      modelGeometryKey('tree.glb', { enabled: true, maxTriangles: 500 }),
    )

    const distinct = [
      modelGeometryKey('tree.glb'),
      modelGeometryKey('rock.glb'),
      modelGeometryKey('tree.glb', {}),
      modelGeometryKey('tree.glb', { maxTriangles: 500 }),
      modelGeometryKey('tree.glb', { maxTriangles: 400 }),
      modelGeometryKey('tree.glb', { targetReduction: 0.5 }),
      modelGeometryKey('tree.glb', { algorithm: 'simplifyModifier' }),
      modelGeometryKey('tree.glb', { maxError: 0.5 }),
      modelGeometryKey('tree.glb', { enabled: false }),
    ]
    expect(new Set(distinct).size).toBe(distinct.length)
  })
})

// -------------------------------------------------------------------------------------------------
// Material cache and clone-on-write
// -------------------------------------------------------------------------------------------------

describe('material cache', () => {
  it('shares one material per key and disposes it only at the last release', () => {
    const ref: MaterialRef = { color: [1, 0, 0] }
    const key = materialKey(ref)
    const factory = vi.fn(makeRed)

    const first = acquireMaterial(key, factory)
    const second = acquireMaterial(key, factory)

    expect(second).toBe(first)
    expect(factory).toHaveBeenCalledTimes(1)
    expect(materialCacheKey(first)).toBe(key)
    expect(materialRefCount(key)).toBe(2)

    const dispose = vi.spyOn(first, 'dispose')
    expect(releaseMaterial(key, first)).toBe(true)
    expect(dispose).not.toHaveBeenCalled()
    expect(materialRefCount(key)).toBe(1)

    expect(releaseMaterial(key, second)).toBe(true)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(materialRefCount(key)).toBe(0)
    expect(sharedMaterialCount()).toBe(0)
  })

  it('leaves a material it does not own to its owner', () => {
    const placeholder = new THREE.MeshBasicMaterial()
    const dispose = vi.spyOn(placeholder, 'dispose')

    expect(releaseMaterial('mat/v1/unknown', placeholder)).toBe(false)
    expect(dispose).not.toHaveBeenCalled()
    expect(() => acquireMaterial('', makeRed)).toThrow(/non-empty/)
  })

  it('disposes the material but never the texture the factory attached', () => {
    const texture = new THREE.Texture()
    const textureDispose = vi.spyOn(texture, 'dispose')
    const onDispose = vi.fn()
    const key = materialKey({ map: 'asset:leaf' })

    const material = acquireMaterial(
      key,
      () => {
        const created = new THREE.MeshStandardMaterial()
        created.map = texture
        return created
      },
      { onDispose },
    )
    const materialDispose = vi.spyOn(material, 'dispose')

    expect(releaseMaterial(key, material)).toBe(true)
    expect(materialDispose).toHaveBeenCalledTimes(1)
    expect(textureDispose).not.toHaveBeenCalled()
    expect(onDispose).toHaveBeenCalledTimes(1)

    // A second teardown pass must not run the hook (or dispose) again.
    releaseAll()
    expect(onDispose).toHaveBeenCalledTimes(1)
    expect(materialDispose).toHaveBeenCalledTimes(1)
  })

  it('clones on write so an appearance edit cannot leak to other holders', () => {
    const ref: MaterialRef = { color: [1, 0, 0], roughness: 0.4 }
    const key = materialKey(ref)
    const materialA = acquireMaterial(key, makeRed)
    const materialB = acquireMaterial(key, makeRed)
    expect(materialB).toBe(materialA)

    const geometry = makeBox()
    const meshA = new THREE.Mesh(geometry, materialA)
    const meshB = new THREE.Mesh(geometry, materialB)

    const unique = ensureUniqueMaterial(meshA)

    expect(unique).not.toBe(materialA)
    expect(meshA.material).toBe(unique)
    expect(meshB.material).toBe(materialA)
    expect(materialA.color.getHex()).toBe(new THREE.Color(1, 0, 0).getHex())

    unique.color.setRGB(0, 0, 1)
    expect(unique.color.getHex()).toBe(new THREE.Color(0, 0, 1).getHex())
    expect(materialA.color.getHex()).toBe(new THREE.Color(1, 0, 0).getHex())

    // One reference moved from the shared key to the clone: nothing was duplicated or lost.
    expect(materialRefCount(key)).toBe(1)
    const cloneKey = materialCacheKey(unique)
    expect(cloneKey).toBeDefined()
    expect(cloneKey).not.toBe(key)
    expect(materialRefCount(cloneKey as string)).toBe(1)
    expect(sharedMaterialCount()).toBe(2)

    // The write helper is idempotent: an exclusive material is not cloned again.
    expect(ensureUniqueMaterial(meshA)).toBe(unique)
    expect(sharedMaterialCount()).toBe(2)

    const disposeShared = vi.spyOn(materialA, 'dispose')
    const disposeClone = vi.spyOn(unique, 'dispose')
    expect(releaseMaterial(key, materialB)).toBe(true)
    expect(disposeShared).toHaveBeenCalledTimes(1)
    expect(releaseMaterial(key, unique)).toBe(true) // identity fallback resolves the clone
    expect(disposeClone).toHaveBeenCalledTimes(1)
    expect(disposeShared).toHaveBeenCalledTimes(1)
    expect(sharedMaterialCount()).toBe(0)
  })

  it('clones every slot of a material array', () => {
    const keyA = materialKey({ color: [1, 0, 0] })
    const keyB = materialKey({ color: [0, 1, 0] })
    const redA = acquireMaterial(keyA, makeRed)
    const redB = acquireMaterial(keyA, makeRed)
    const greenA = acquireMaterial(keyB, () => new THREE.MeshStandardMaterial({ color: new THREE.Color(0, 1, 0) }))
    const greenB = acquireMaterial(keyB, () => new THREE.MeshStandardMaterial({ color: new THREE.Color(0, 1, 0) }))
    expect(redB).toBe(redA)
    expect(greenB).toBe(greenA)

    const mesh = new THREE.Mesh(makeBox())
    mesh.material = [redA, greenA]
    ensureUniqueMeshMaterials(mesh)

    const [uniqueRed, uniqueGreen] = mesh.material as THREE.Material[]
    expect(uniqueRed).not.toBe(redA)
    expect(uniqueGreen).not.toBe(greenA)
    expect(materialCacheKey(uniqueRed as THREE.Material)).toMatch(/^mat-unique\/v1\//)
    expect(materialCacheKey(uniqueGreen as THREE.Material)).toMatch(/^mat-unique\/v1\//)
    expect(materialRefCount(keyA)).toBe(1)
    expect(materialRefCount(keyB)).toBe(1)

    expect(releaseMaterial(keyA, redB)).toBe(true)
    expect(releaseMaterial(keyB, greenB)).toBe(true)
  })

  it('returns an uncached material untouched so the caller keeps ownership', () => {
    const owned = new THREE.MeshStandardMaterial()
    const mesh = new THREE.Mesh(makeBox(), owned)

    expect(ensureUniqueMaterial(mesh)).toBe(owned)
    expect(mesh.material).toBe(owned)
    expect(materialCacheKey(owned)).toBeUndefined()
  })
})

// -------------------------------------------------------------------------------------------------
// Observability and teardown
// -------------------------------------------------------------------------------------------------

describe('shared asset stats and teardown', () => {
  it('tracks distinct entries, references and an attribute-based byte estimate', () => {
    expect(sharedAssetStats()).toEqual({
      geometries: 0,
      materials: 0,
      geometryRefs: 0,
      materialRefs: 0,
      bytesEstimate: 0,
    })

    const key = primitiveGeometryKey({ type: 'box', width: 1, height: 1, depth: 1 })
    const box = acquireGeometry(key, makeBox)
    acquireGeometry(key, makeBox) // second holder, same object
    expect(sharedAssetStats()).toMatchObject({ geometries: 1, geometryRefs: 2, materials: 0 })

    const boxBytes = sharedAssetStats().bytesEstimate
    expect(boxBytes).toBeGreaterThan(0)

    // Byte size follows topology, not dimensions.
    acquireGeometry('geo/v1/box/w=9,h=9,d=9', () => new THREE.BoxGeometry(9, 9, 9))
    expect(sharedAssetStats().bytesEstimate).toBe(boxBytes * 2)

    // ... and denser topology costs more.
    acquireGeometry('geo/test/sphere-low', () => new THREE.SphereGeometry(1, 4, 4))
    const afterLowSphere = sharedAssetStats().bytesEstimate
    acquireGeometry('geo/test/sphere-high', () => new THREE.SphereGeometry(1, 32, 32))
    expect(sharedAssetStats().bytesEstimate).toBeGreaterThan(afterLowSphere)

    const materialKeyValue = materialKey({ color: [1, 0, 0] })
    const material = acquireMaterial(materialKeyValue, makeRed)
    acquireMaterial(materialKeyValue, makeRed)
    expect(sharedAssetStats()).toMatchObject({ materials: 1, materialRefs: 2 })

    releaseGeometry(key, box)
    // Four distinct geometries cached; the shared box still has one live holder left.
    expect(sharedAssetStats()).toMatchObject({ geometries: 4, geometryRefs: 4 })

    releaseMaterial(materialKeyValue, material)
    expect(sharedAssetStats().materialRefs).toBe(1)
  })

  it('releases everything and stays safe when teardown runs twice', () => {
    const geometry = acquireGeometry(primitiveGeometryKey({ type: 'cone', radius: 1, height: 2 }), () =>
      new THREE.ConeGeometry(1, 2, 32),
    )
    const material = acquireMaterial(materialKey({ map: 'asset:x' }), makeRed)
    const geometryDispose = vi.spyOn(geometry, 'dispose')
    const materialDispose = vi.spyOn(material, 'dispose')

    releaseAll()
    releaseAll()

    expect(geometryDispose).toHaveBeenCalledTimes(1)
    expect(materialDispose).toHaveBeenCalledTimes(1)
    expect(sharedAssetStats()).toEqual({
      geometries: 0,
      materials: 0,
      geometryRefs: 0,
      materialRefs: 0,
      bytesEstimate: 0,
    })
    expect(sharedGeometryCount()).toBe(0)
    expect(sharedMaterialCount()).toBe(0)

    releaseAllGeometries()
    expect(sharedAssetStats().geometries).toBe(0)
  })
})

// -------------------------------------------------------------------------------------------------
// Drift guard: the keys above must mirror createPrimitive.ts
// -------------------------------------------------------------------------------------------------

type GeometryCall = { ctor: string; args: string[] }

// Vitest runs from the repo root; `import.meta.url` is not a file URL under the jsdom environment.
const CREATE_PRIMITIVE_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/loader/createPrimitive.ts'),
  'utf8',
)

function functionBody(name: string): string {
  const start = CREATE_PRIMITIVE_SOURCE.indexOf(`function ${name}(`)
  expect(start).toBeGreaterThanOrEqual(0)
  const open = CREATE_PRIMITIVE_SOURCE.indexOf('{', start)
  let depth = 0
  for (let i = open; i < CREATE_PRIMITIVE_SOURCE.length; i += 1) {
    const char = CREATE_PRIMITIVE_SOURCE[i]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return CREATE_PRIMITIVE_SOURCE.slice(open + 1, i)
    }
  }
  throw new Error(`Unbalanced body for ${name}`)
}

/** Splits a function body into `switch` branches keyed by `case 'x'` / `default`. */
function switchBranches(body: string): Map<string, string> {
  const matches = [...body.matchAll(/case '([a-z]+)':|default:/g)]
  const branches = new Map<string, string>()
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i] as RegExpMatchArray
    const label = match[1] ?? 'default'
    const start = (match.index ?? 0) + match[0].length
    const end = i + 1 < matches.length ? ((matches[i + 1] as RegExpMatchArray).index ?? body.length) : body.length
    branches.set(label, body.slice(start, end))
  }
  return branches
}

function splitTopLevelArgs(text: string): string[] {
  const args: string[] = []
  let depth = 0
  let current = ''
  for (const char of text) {
    if (char === '(' || char === '[' || char === '{') depth += 1
    if (char === ')' || char === ']' || char === '}') depth -= 1
    if (char === ',' && depth === 0) {
      args.push(current.trim().replace(/\s+/g, ' '))
      current = ''
      continue
    }
    current += char
  }
  if (current.trim().length > 0) args.push(current.trim().replace(/\s+/g, ' '))
  return args
}

function geometryCalls(branch: string): GeometryCall[] {
  const calls: GeometryCall[] = []
  const pattern = /new THREE\.(\w+Geometry)\(/g
  let match = pattern.exec(branch)
  while (match !== null) {
    const argsStart = (match.index ?? 0) + match[0].length
    let depth = 1
    let i = argsStart
    while (i < branch.length && depth > 0) {
      const char = branch[i]
      if (char === '(') depth += 1
      else if (char === ')') depth -= 1
      i += 1
    }
    calls.push({ ctor: match[1] as string, args: splitTopLevelArgs(branch.slice(argsStart, i - 1)) })
    match = pattern.exec(branch)
  }
  return calls
}

function numericArgs(calls: GeometryCall[]): number[] {
  const numbers: number[] = []
  for (const call of calls) {
    for (const arg of call.args) {
      if (/^-?\d+(\.\d+)?$/.test(arg)) numbers.push(Number(arg))
    }
  }
  return numbers
}

describe('primitiveGeometryKey mirrors createPrimitive.ts', () => {
  const primitiveBranches = switchBranches(functionBody('createPrimitiveMesh'))
  const shapeGeometryBranches = switchBranches(functionBody('createShapeGeometry'))

  const expected: Record<string, GeometryCall[]> = {
    box: [{ ctor: 'BoxGeometry', args: ['shape.width', 'shape.height', 'shape.depth'] }],
    sphere: [{ ctor: 'SphereGeometry', args: ['shape.radius', '32', '32'] }],
    cylinder: [{ ctor: 'CylinderGeometry', args: ['shape.radius', 'shape.radius', 'shape.height', '32'] }],
    capsule: [
      {
        ctor: 'CapsuleGeometry',
        args: ['shape.radius', 'Math.max(0, shape.height - 2 * shape.radius)', '8', '16'],
      },
    ],
    cone: [{ ctor: 'ConeGeometry', args: ['shape.radius', 'shape.height', '32'] }],
    pyramid: [{ ctor: 'ConeGeometry', args: ['shape.baseSize / Math.SQRT2', 'shape.height', '4'] }],
    plane: [{ ctor: 'PlaneGeometry', args: ['PLANE_GEOMETRY_MAX_EDGE', 'PLANE_GEOMETRY_MAX_EDGE', 'PLANE_GEOMETRY_SEGMENTS', 'PLANE_GEOMETRY_SEGMENTS'] }],
    trimesh: [
      { ctor: 'BoxGeometry', args: ['0.01', '0.01', '0.01'] },
      { ctor: 'BoxGeometry', args: ['1', '1', '1'] },
    ],
    default: [{ ctor: 'BoxGeometry', args: ['1', '1', '1'] }],
  }

  it('covers every shape branch of createPrimitiveMesh', () => {
    // A new shape branch in the loader fails here until it gets a key (and a fixture above).
    expect([...primitiveBranches.keys()].sort()).toEqual(Object.keys(expected).sort())
  })

  it('builds each branch with exactly the arguments the key encodes', () => {
    for (const [label, calls] of Object.entries(expected)) {
      const branch = primitiveBranches.get(label)
      expect(branch, `missing branch ${label}`).toBeDefined()
      expect(geometryCalls(branch as string), `branch ${label}`).toEqual(calls)
    }
  })

  it('keeps createShapeGeometry on the same constructor arguments', () => {
    for (const label of Object.keys(expected)) {
      if (label === 'trimesh' || label === 'default') continue
      expect(geometryCalls(shapeGeometryBranches.get(label) ?? ''), `shape geometry ${label}`).toEqual(
        expected[label],
      )
    }
    // trimesh shapes deliberately build no geometry (the caller rebuilds the mesh).
    expect(geometryCalls(shapeGeometryBranches.get('trimesh') ?? '')).toEqual([])
    expect(geometryCalls(shapeGeometryBranches.get('default') ?? '')).toEqual([])
  })

  it('keeps the exported segment constants equal to the loader literals', () => {
    expect(numericArgs(geometryCalls(primitiveBranches.get('sphere') ?? ''))).toEqual([
      SPHERE_WIDTH_SEGMENTS,
      SPHERE_HEIGHT_SEGMENTS,
    ])
    expect(numericArgs(geometryCalls(primitiveBranches.get('cylinder') ?? ''))).toEqual([
      CYLINDER_RADIAL_SEGMENTS,
    ])
    expect(numericArgs(geometryCalls(primitiveBranches.get('cone') ?? ''))).toEqual([
      CONE_RADIAL_SEGMENTS,
    ])
    expect(numericArgs(geometryCalls(primitiveBranches.get('capsule') ?? ''))).toEqual([
      CAPSULE_CAP_SEGMENTS,
      CAPSULE_RADIAL_SEGMENTS,
    ])
    expect(numericArgs(geometryCalls(primitiveBranches.get('pyramid') ?? ''))).toEqual([
      PYRAMID_RADIAL_SEGMENTS,
    ])
    expect(numericArgs(geometryCalls(primitiveBranches.get('default') ?? ''))).toEqual([
      FALLBACK_BOX_EDGE,
      FALLBACK_BOX_EDGE,
      FALLBACK_BOX_EDGE,
    ])
    expect(numericArgs(geometryCalls(primitiveBranches.get('trimesh') ?? ''))).toEqual([
      TRIMESH_WRAPPER_BOX_EDGE,
      TRIMESH_WRAPPER_BOX_EDGE,
      TRIMESH_WRAPPER_BOX_EDGE,
      FALLBACK_BOX_EDGE,
      FALLBACK_BOX_EDGE,
      FALLBACK_BOX_EDGE,
    ])
  })
})
