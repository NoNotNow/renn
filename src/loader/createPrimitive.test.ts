import * as THREE from 'three'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import {
  applyModelVisualSides,
  buildEntityMesh,
  createPrimitiveMesh,
  createShapeGeometry,
  materialFromRef,
} from '@/loader/createPrimitive'
import type { MaterialRef, Shape } from '@/types/world'
import {
  CAPSULE_CAP_SEGMENTS,
  CAPSULE_RADIAL_SEGMENTS,
  CONE_RADIAL_SEGMENTS,
  CYLINDER_RADIAL_SEGMENTS,
  FALLBACK_BOX_EDGE,
  PYRAMID_RADIAL_SEGMENTS,
  SPHERE_HEIGHT_SEGMENTS,
  SPHERE_WIDTH_SEGMENTS,
  acquireGeometry,
  geometryCacheKey,
  geometryRefCount,
  materialCacheKey,
  materialKey,
  materialRefCount,
  primitiveGeometryKey,
  releaseAll,
  sharedAssetStats,
} from '@/loader/sharedAssets'
import { ModelMotion } from '@/runtime/modelMotion'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'

beforeEach(() => {
  releaseAll()
})

describe('createPrimitiveMesh', () => {
  it('returns mesh with MeshStandardMaterial for box shape', async () => {
    const shape: Shape = { type: 'box', width: 1, height: 1, depth: 1 }
    const mesh = await createPrimitiveMesh(shape, undefined, undefined)
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    expect(mat).toBeInstanceOf(THREE.MeshStandardMaterial)
    expect(mat).not.toBeInstanceOf(THREE.MeshBasicMaterial)
  })

  it('trimesh fallback (no asset) uses MeshStandardMaterial', async () => {
    const shape: Shape = { type: 'trimesh', model: 'missing-model' }
    const mesh = await createPrimitiveMesh(shape, undefined, undefined)
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    expect(mat).toBeInstanceOf(THREE.MeshStandardMaterial)
    expect(mat).not.toBeInstanceOf(THREE.MeshBasicMaterial)
  })
})

describe('buildEntityMesh', () => {
  it('returns mesh with MeshStandardMaterial for box shape', async () => {
    const shape: Shape = { type: 'box', width: 1, height: 1, depth: 1 }
    const mesh = await buildEntityMesh(shape, undefined, [0, 0, 0], [0, 0, 0], [1, 1, 1])
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    expect(mat).toBeInstanceOf(THREE.MeshStandardMaterial)
    expect(mat).not.toBeInstanceOf(THREE.MeshBasicMaterial)
  })

  it('normalizes an articulated model without baking away its joint pivot', async () => {
    const scene = new THREE.Group()
    const pivot = new THREE.Group()
    pivot.name = 'joint'
    pivot.position.y = 2
    pivot.userData.rennMotion = { axis: [1, 0, 0], amplitude: 0.5, cyclesPerMeter: 1 }
    const limb = new THREE.Mesh(new THREE.BoxGeometry(1, 4, 1))
    limb.name = 'limb'
    limb.position.y = -2
    pivot.add(limb)
    scene.add(pivot)
    const assetResolver = { loadModel: vi.fn().mockResolvedValue({ scene }) } as unknown as DisposableAssetResolver
    const root = await buildEntityMesh(
      { type: 'box', width: 1, height: 1, depth: 1 }, undefined,
      [0, 0, 0], [0, 0, 0], [1, 1, 1], assetResolver, 'articulated',
      [0, 0, 0], [0, 0, 0], [8, 8, 8],
    )
    const joint = root.getObjectByName('joint')!
    const animatedLimb = root.getObjectByName('limb')!
    const box = new THREE.Box3().setFromObject(root.children[0]!)
    expect(box.getSize(new THREE.Vector3()).y).toBeCloseTo(8)
    expect(joint.position.y).toBe(2)
    expect(animatedLimb.position.y).toBe(-2)
    expect(animatedLimb.getWorldPosition(new THREE.Vector3()).z).toBeCloseTo(0)

    expect(root.userData.hasModelMotion).toBe(true)
    const motion = new ModelMotion(root)
    // The 8m visual height divided by the 4m authored height gives a 2m per authored unit
    // conversion. A 0.5m step is therefore a quarter authored cycle.
    const step = new THREE.Vector3(0, 0, 0.5)
    motion.advance(step, 0.25)
    expect(joint.rotation.x).toBeGreaterThan(0.4)
    expect(animatedLimb.getWorldPosition(new THREE.Vector3()).z).toBeLessThan(-1)
    for (let frame = 0; frame < 60; frame++) motion.advance(step, 1 / 60)
    expect(joint.rotation.x).toBeCloseTo(0)
    expect(pivot.rotation.x).toBe(0)
  })

  it('accepts optional modelPosition, modelRotation and modelScale for primitive shape', async () => {
    const shape: Shape = { type: 'box', width: 1, height: 1, depth: 1 }
    const mesh = await buildEntityMesh(
      shape,
      undefined,
      [0, 0, 0],
      [0, 0, 0],
      [1, 1, 1],
      undefined,
      undefined,
      [0.2, 0.3, 0.4],
      [0, Math.PI / 2, 0],
      [2, 1, 1]
    )
    expect(mesh).toBeDefined()
    expect(mesh.scale.x).toBe(1)
    expect(mesh.scale.y).toBe(1)
    expect(mesh.scale.z).toBe(1)
  })
})

// -------------------------------------------------------------------------------------------------
// Shared geometric content
// -------------------------------------------------------------------------------------------------

describe('createPrimitiveMesh shares geometry and material per variant', () => {
  it('hands identical shapes and MaterialRefs the same geometry and material instances', async () => {
    const shape: Shape = { type: 'sphere', radius: 2 }
    const material: MaterialRef = { color: [0.1, 0.2, 0.3], roughness: 0.4 }

    const first = await createPrimitiveMesh(shape, material)
    const second = await createPrimitiveMesh(shape, material)

    expect(second.geometry).toBe(first.geometry)
    expect(second.material).toBe(first.material)
    expect(geometryCacheKey(first.geometry)).toBe(primitiveGeometryKey(shape))
    expect(materialCacheKey(first.material as THREE.Material)).toBe(materialKey(material))
    expect(geometryRefCount(primitiveGeometryKey(shape))).toBe(2)
    expect(materialRefCount(materialKey(material))).toBe(2)
  })

  it('keys a different geometry for different dimensions and a different material for a different ref', async () => {
    const small = await createPrimitiveMesh({ type: 'box', width: 1, height: 1, depth: 1 }, { color: [1, 0, 0] })
    const large = await createPrimitiveMesh({ type: 'box', width: 2, height: 1, depth: 1 }, { color: [1, 0, 0] })
    const recoloured = await createPrimitiveMesh({ type: 'box', width: 1, height: 1, depth: 1 }, { color: [0, 1, 0] })

    expect(large.geometry).not.toBe(small.geometry)
    expect(recoloured.geometry).toBe(small.geometry)
    expect(recoloured.material).not.toBe(small.material)
    expect(sharedAssetStats()).toMatchObject({ geometries: 2, materials: 2 })
  })

  it('shares the shape-sized root geometry of a model-backed entity with plain primitives', async () => {
    // `buildEntityMesh` without a model id falls through to `createPrimitiveMesh`, which is the
    // same key path; the root/fallback and wrapper literals are covered by the drift test below.
    const shape: Shape = { type: 'cylinder', radius: 1, height: 2 }
    const primitive = await createPrimitiveMesh(shape, { color: [0.5, 0.5, 0.5] })
    const shapeGeometry = createShapeGeometry(shape)
    expect(shapeGeometry).toBe(primitive.geometry)
    // The caller of `createShapeGeometry` owns one acquired reference.
    expect(geometryRefCount(primitiveGeometryKey(shape))).toBe(2)
  })
})

describe('materialFromRef shares one material and one texture clone per key', () => {
  it('reuses the cached material and disposes its texture clone exactly once', async () => {
    const source = new THREE.Texture()
    const resolver = {
      isVideoAsset: () => false,
      loadTexture: vi.fn(async () => source),
    } as unknown as DisposableAssetResolver
    const material: MaterialRef = { map: 'bark', mapRepeat: [2, 3, 0] }

    const first = await materialFromRef(material, resolver)
    const second = await materialFromRef(material, resolver)

    expect(second).toBe(first)
    expect(resolver.loadTexture).toHaveBeenCalledTimes(1) // a cache hit does not decode again
    expect(first.map).not.toBe(source)

    const textureDispose = vi.spyOn(first.map as THREE.Texture, 'dispose')
    const materialDispose = vi.spyOn(first, 'dispose')

    releaseAll()

    expect(materialDispose).toHaveBeenCalledTimes(1)
    expect(textureDispose).toHaveBeenCalledTimes(1)
    expect(source.repeat.toArray()).toEqual([1, 1]) // the resolver's source is left untouched
  })

  it('gives each distinct UV transform its own material and texture clone', async () => {
    const source = new THREE.Texture()
    const resolver = {
      isVideoAsset: () => false,
      loadTexture: async () => source,
    } as unknown as DisposableAssetResolver

    const tiled = await materialFromRef({ map: 'bark', mapRepeat: [4, 4, 0] }, resolver)
    const plain = await materialFromRef({ map: 'bark' }, resolver)

    expect(plain).not.toBe(tiled)
    expect(plain.map).not.toBe(tiled.map)
    expect(tiled.map?.repeat.toArray()).toEqual([4, 4])
    expect(plain.map?.repeat.toArray()).toEqual([1, 1])
  })
})

// -------------------------------------------------------------------------------------------------
// Drift guard: the cache keys must describe the geometry the loader actually builds
//
// `sharedAssets.test.ts` parses `createPrimitive.ts` and pins the constructor literals to the
// exported segment constants. This is the other half: it builds the real geometry and checks the
// constructor output, so a key can never describe segments or dimensions the loader does not use.
// -------------------------------------------------------------------------------------------------

type ShapeFixture = { name: string; shape: Shape }

const DEFAULT_BOX: Shape = { type: 'box', width: 1, height: 1, depth: 1 }

const SHAPE_FIXTURES: ShapeFixture[] = [
  { name: 'box', shape: { type: 'box', width: 2, height: 3, depth: 4 } },
  { name: 'sphere', shape: { type: 'sphere', radius: 1.5 } },
  { name: 'cylinder', shape: { type: 'cylinder', radius: 0.5, height: 2 } },
  { name: 'capsule', shape: { type: 'capsule', radius: 0.5, height: 2 } },
  { name: 'cone', shape: { type: 'cone', radius: 0.5, height: 2 } },
  { name: 'pyramid', shape: { type: 'pyramid', baseSize: 2, height: 2 } },
  { name: 'plane', shape: { type: 'plane' } },
]

function parametersOf(geometry: THREE.BufferGeometry): Record<string, number> {
  return (geometry as unknown as { parameters: Record<string, number> }).parameters
}

describe('primitive geometry keys match the constructors the loader runs', () => {
  it('builds every shape with the segment counts the key encodes', () => {
    const expected: Record<string, Record<string, number>> = {
      box: { width: 2, height: 3, depth: 4 },
      sphere: { radius: 1.5, widthSegments: SPHERE_WIDTH_SEGMENTS, heightSegments: SPHERE_HEIGHT_SEGMENTS },
      cylinder: { radiusTop: 0.5, radiusBottom: 0.5, height: 2, radialSegments: CYLINDER_RADIAL_SEGMENTS },
      capsule: {
        radius: 0.5,
        // three r176 renamed the CapsuleGeometry `length` parameter to `height` (same value, same geometry).
        height: Math.max(0, 2 - 2 * 0.5),
        capSegments: CAPSULE_CAP_SEGMENTS,
        radialSegments: CAPSULE_RADIAL_SEGMENTS,
      },
      cone: { radius: 0.5, height: 2, radialSegments: CONE_RADIAL_SEGMENTS },
      pyramid: { radius: 2 / Math.SQRT2, height: 2, radialSegments: PYRAMID_RADIAL_SEGMENTS },
      plane: { width: 200, height: 200 },
    }

    for (const { name, shape } of SHAPE_FIXTURES) {
      const geometry = createShapeGeometry(shape)
      expect(geometry, `${name} builds geometry`).not.toBeNull()
      const parameters = parametersOf(geometry as THREE.BufferGeometry)
      for (const [key, value] of Object.entries(expected[name] as Record<string, number>)) {
        expect(parameters[key], `${name}.${key}`).toBeCloseTo(value)
      }
    }
  })

  it('builds the same constructors from createPrimitiveMesh as from createShapeGeometry', async () => {
    for (const { name, shape } of SHAPE_FIXTURES) {
      const fromShape = createShapeGeometry(shape)
      const mesh = await createPrimitiveMesh(shape, undefined)
      expect(mesh.geometry, name).toBe(fromShape)
    }
  })

  it('keys the trimesh and unknown shapes onto the fallback box edge the loader builds', async () => {
    const trimesh: Shape = { type: 'trimesh', model: 'missing-model' }
    const mesh = await createPrimitiveMesh(trimesh, undefined)
    expect(parametersOf(mesh.geometry).width).toBe(FALLBACK_BOX_EDGE)
    expect(geometryCacheKey(mesh.geometry)).toBe(primitiveGeometryKey(trimesh))

    // The cache's fallback entry and an explicit `1x1x1` box are the same geometry source.
    const explicit = acquireGeometry(primitiveGeometryKey(DEFAULT_BOX), () => new THREE.BoxGeometry(1, 1, 1))
    expect(parametersOf(explicit).width).toBe(FALLBACK_BOX_EDGE)
  })

  it('keeps the cache key a pure function of the shape data', () => {
    // Two structurally equal shapes (different objects) must land on one entry.
    const a: Shape = { type: 'box', width: 1, height: 2, depth: 3 }
    const b: Shape = { type: 'box', width: 1, height: 2, depth: 3 }
    expect(primitiveGeometryKey(a)).toBe(primitiveGeometryKey(b))
    expect(createShapeGeometry(a)).toBe(createShapeGeometry(b))
  })
})

describe('applyModelVisualSides keeps a shared override material per entity', () => {
  it('clones the override once instead of writing side on every holder', async () => {
    const material: MaterialRef = { color: [0.3, 0.3, 0.3] }
    const shared = await materialFromRef(material) // this entity's override material
    await materialFromRef(material) // a second entity holds the same instance

    const modelScene = new THREE.Group()
    for (let i = 0; i < 3; i += 1) {
      modelScene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), shared))
    }
    expect(shared.side).toBe(THREE.FrontSide)

    applyModelVisualSides(modelScene, undefined, true, true)

    const used = new Set(modelScene.children.map((child) => (child as THREE.Mesh).material))
    expect(used.size).toBe(1)
    const isolated = [...used][0] as THREE.MeshStandardMaterial
    expect(isolated).not.toBe(shared)
    expect(isolated.side).toBe(THREE.DoubleSide)
    expect(shared.side).toBe(THREE.FrontSide) // the other entity's material is untouched
    expect(materialRefCount(materialKey(material))).toBe(1) // one reference spent, not three
  })

  it('leaves a per-entity GLTF material alone when the override is cleared', () => {
    const original = new THREE.MeshStandardMaterial({ side: THREE.BackSide })
    const child = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), original)
    const modelScene = new THREE.Group()
    modelScene.add(child)

    applyModelVisualSides(modelScene, [{ mesh: child, material: new THREE.MeshStandardMaterial({ side: THREE.BackSide }) }], false, false)

    expect(child.material).toBe(original) // no clone: the cache does not own it
    expect(original.side).toBe(THREE.BackSide)
  })
})
