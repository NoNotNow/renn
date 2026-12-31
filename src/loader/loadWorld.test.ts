import * as THREE from 'three'
import { describe, it, expect, vi } from 'vitest'
import { loadWorld } from '@/loader/loadWorld'
import { disposeWorldLights } from '@/loader/worldLights'
import { createDefaultEntity, type AddableShapeType } from '@/data/entityDefaults'
import type { Entity, RennWorld } from '@/types/world'
import { getSceneUserData } from '@/types/sceneUserData'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { disposeStaleLoadWorldEntities } from '@/runtime/sceneRuntimeSessionLoad'
import {
  DEFAULT_SHADOW_BIAS,
  DEFAULT_SHADOW_DISTANCE,
  DEFAULT_SHADOW_MAP_SIZE,
  DIRECTIONAL_LIGHT_OFFSET_DISTANCE,
  computeDirectionalShadowCameraExtent,
  computeShadowTexelWorldSize,
  readDirectionalShadowSettings,
  shadowCameraExtentForDistance,
} from '@/utils/shadowBounds'
import { validateWorldDocument } from '@/schema/validate'
import { worldChangesRequireSceneRebuild } from '@/utils/sceneDependencyKey'
import {
  geometryCacheKey,
  geometryRefCount,
  materialCacheKey,
  primitiveGeometryKey,
  releaseAll,
  sharedAssetStats,
} from '@/loader/sharedAssets'

function minimalWorldWithShapes(): RennWorld {
  const types: AddableShapeType[] = ['box', 'sphere', 'cylinder', 'capsule', 'plane']
  const entities = types.map((t) => createDefaultEntity(t))
  return {
    version: '1.0',
    world: {
      gravity: [0, -9.81, 0],
      camera: { control: 'free', mode: 'follow', target: entities[0].id, distance: 10, height: 2 },
    },
    entities,
  }
}

function collectMeshes(obj: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = []
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) meshes.push(child)
  })
  return meshes
}

describe('loadWorld', () => {
  it('loads world with one entity of each primitive shape without throwing', async () => {
    const world = minimalWorldWithShapes()
    const result = await loadWorld(world)
    expect(result.entities).toHaveLength(5)
    expect(result.scene).toBeDefined()
    expect(result.world).toBe(world)
    expect(result.warnings).toEqual([])
  })

  it('loads hidden physics proxies without rendering their visuals', async () => {
    const world = minimalWorldWithShapes()
    world.entities[0]!.visible = false
    world.entities[1]!.colliderEnabled = false
    const { entities } = await loadWorld(world)
    expect(entities[0]!.mesh.visible).toBe(false)
    expect(entities[1]!.mesh.visible).toBe(true)
    expect(entities[1]!.entity.colliderEnabled).toBe(false)
  })

  it('returns one LoadedEntity per world entity with mesh and entity', async () => {
    const world = minimalWorldWithShapes()
    const { entities } = await loadWorld(world)
    for (const loaded of entities) {
      expect(loaded.entity).toBeDefined()
      expect(loaded.entity.id).toBeDefined()
      expect(loaded.mesh).toBeDefined()
      expect(loaded.mesh.name).toBe(loaded.entity.id)
    }
  })

  it('sets castShadow on default-size non-plane meshes and receiveShadow on all meshes', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [createDefaultEntity('box')],
    }
    const { entities } = await loadWorld(world)
    const meshes = collectMeshes(entities[0].mesh)
    expect(meshes.length).toBeGreaterThanOrEqual(1)
    for (const m of meshes) {
      expect(m.castShadow).toBe(true)
      expect(m.receiveShadow).toBe(true)
    }
  })

  it('skips castShadow for very small non-plane meshes (world AABB under threshold)', async () => {
    const tiny = createDefaultEntity('box')
    tiny.scale = [0.1, 0.1, 0.1]
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [tiny],
    }
    const { entities } = await loadWorld(world)
    const meshes = collectMeshes(entities[0].mesh)
    expect(meshes.length).toBeGreaterThanOrEqual(1)
    for (const m of meshes) {
      expect(m.castShadow).toBe(false)
      expect(m.receiveShadow).toBe(true)
    }
  })

  it('sets castShadow false on plane meshes, receiveShadow true', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [createDefaultEntity('plane')],
    }
    const { entities } = await loadWorld(world)
    const meshes = collectMeshes(entities[0].mesh)
    expect(meshes.length).toBeGreaterThanOrEqual(1)
    for (const m of meshes) {
      expect(m.castShadow).toBe(false)
      expect(m.receiveShadow).toBe(true)
    }
  })

  it('uses MeshStandardMaterial for primitives so they respond to lights', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [createDefaultEntity('box')],
    }
    const { entities } = await loadWorld(world)
    const mesh = entities[0].mesh
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    expect(mat).toBeInstanceOf(THREE.MeshStandardMaterial)
    expect(mat).not.toBeInstanceOf(THREE.MeshBasicMaterial)
  })

  it('covers shadowDistance around the viewer instead of the largest plane entity', async () => {
    // A sprawling world used to size the ortho box: 1000 m of ground gave a ~1100 m extent and
    // ~2.1 m of shadow map per texel. Coverage is viewer-anchored now, so the plane does not matter.
    const plane = createDefaultEntity('plane')
    plane.position = [10, 0, -20]
    plane.scale = [5, 5, 1]

    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [plane],
    }

    const { scene } = await loadWorld(world)
    const sceneUserData = getSceneUserData(scene)
    const dirLight = sceneUserData.directionalLight
    expect(dirLight).toBeDefined()

    const expectedExtent = shadowCameraExtentForDistance(DEFAULT_SHADOW_DISTANCE)
    const shadowCam = dirLight!.shadow.camera as THREE.OrthographicCamera
    expect(shadowCam.left).toBeCloseTo(-expectedExtent)
    expect(shadowCam.right).toBeCloseTo(expectedExtent)
    expect(shadowCam.top).toBeCloseTo(expectedExtent)
    expect(shadowCam.bottom).toBeCloseTo(-expectedExtent)
    // Same extent as a small world would get: no dependence on world size.
    expect(expectedExtent).toBeLessThan(computeDirectionalShadowCameraExtent([plane]))
  })

  it('applies shadowMapSize, shadowDistance, bias and depth range from world.directionalLight', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: {
        gravity: [0, -9.81, 0],
        directionalLight: {
          direction: [0, 1, 0],
          color: [1, 1, 1],
          intensity: 1,
          shadowDistance: 40,
          shadowMapSize: 2048,
        },
      },
      entities: [createDefaultEntity('box')],
    }

    const { scene } = await loadWorld(world)
    const dirLight = getSceneUserData(scene).directionalLight!
    expect(dirLight.shadow.mapSize.width).toBe(2048)
    expect(dirLight.shadow.mapSize.height).toBe(2048)
    expect(dirLight.shadow.bias).toBe(DEFAULT_SHADOW_BIAS)
    expect(dirLight.shadow.normalBias).toBeGreaterThan(0)
    // Larger texels (40 m radius on 2048²) need a slightly larger normal bias than the default.
    expect(dirLight.shadow.normalBias).toBeCloseTo(
      computeShadowTexelWorldSize(shadowCameraExtentForDistance(40), 2048),
      9,
    )

    const extent = shadowCameraExtentForDistance(40)
    const shadowCam = dirLight.shadow.camera as THREE.OrthographicCamera
    expect(shadowCam.right).toBeCloseTo(extent)
    expect(shadowCam.left).toBeCloseTo(-extent)
    // Depth range follows the light offset (50 units along the direction) plus coverage.
    const lightDistance = DIRECTIONAL_LIGHT_OFFSET_DISTANCE
    expect(shadowCam.far).toBeCloseTo(lightDistance + 2 * extent, 6)
    expect(shadowCam.near).toBeLessThan(lightDistance)
    // Direction, colour, intensity and the offset constant are untouched by the shadow settings.
    expect(dirLight.position.toArray()).toEqual([0, DIRECTIONAL_LIGHT_OFFSET_DISTANCE, 0])
    expect(dirLight.target.position.toArray()).toEqual([0, 0, 0])
    expect(dirLight.intensity).toBe(1)
  })

  it('defaults the shadow settings for worlds that omit them and stores them for the frame loop', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [createDefaultEntity('box')],
    }

    const { scene } = await loadWorld(world)
    const dirLight = getSceneUserData(scene).directionalLight!
    expect(dirLight.shadow.mapSize.width).toBe(DEFAULT_SHADOW_MAP_SIZE)
    expect(dirLight.shadow.mapSize.height).toBe(DEFAULT_SHADOW_MAP_SIZE)
    expect(readDirectionalShadowSettings(scene)).toEqual({
      shadowDistance: DEFAULT_SHADOW_DISTANCE,
      shadowMapSize: DEFAULT_SHADOW_MAP_SIZE,
    })
  })

  it('schema accepts world JSON with and without the shadow settings and rejects bad values', async () => {
    const base = (directionalLight?: unknown): Record<string, unknown> => ({
      version: '1.0',
      world: { gravity: [0, -9.81, 0], ...(directionalLight ? { directionalLight } : {}) },
      entities: [],
    })

    expect(() => validateWorldDocument(base())).not.toThrow()
    expect(() =>
      validateWorldDocument(base({ direction: [1, 2, 1], shadowDistance: 45, shadowMapSize: 2048 })),
    ).not.toThrow()

    // Non-power-of-two and zero are rejected by the enum.
    for (const shadowMapSize of [1000, 0, 4097]) {
      expect(() => validateWorldDocument(base({ shadowMapSize }))).toThrow()
    }
    for (const shadowDistance of [0, -5, 501]) {
      expect(() => validateWorldDocument(base({ shadowDistance }))).toThrow()
    }
    await expect(loadWorld(base({ shadowMapSize: 1000 }))).rejects.toThrow()
  })

  it('treats a shadow settings change as a scene-rebuilding edit, so it reaches loadWorld', () => {
    const before: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0], directionalLight: { direction: [1, 2, 1], shadowDistance: 70 } },
      entities: [],
    }
    const after = structuredClone(before)
    after.world.directionalLight!.shadowMapSize = 2048

    // The World panel writes go through `applyWorldEdit(..., { scene: 'auto' })`, which classifies
    // with this helper and bumps the scene version -> SceneView restarts -> loadWorld applies them.
    expect(worldChangesRequireSceneRebuild(before, after)).toBe(true)
  })

  it('applies linear fog when world.world.fog is set', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: {
        gravity: [0, -9.81, 0],
        skyColor: [0.5, 0.5, 0.5],
        fog: { color: [0.1, 0.2, 0.3], near: 15, far: 120 },
      },
      entities: [createDefaultEntity('box')],
    }
    const { scene } = await loadWorld(world)
    expect(scene.fog).toBeInstanceOf(THREE.Fog)
    const fog = scene.fog as THREE.Fog
    expect(fog.near).toBe(15)
    expect(fog.far).toBe(120)
    expect(fog.color.r).toBeCloseTo(0.1)
  })

  it('leaves fog disabled when world.world.fog is omitted', async () => {
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [createDefaultEntity('box')],
    }
    const { scene } = await loadWorld(world)
    expect(scene.fog).toBeNull()
  })
})

// -------------------------------------------------------------------------------------------------
// `world.pointLights` / `world.spotLights` — optional extras, additive only
// -------------------------------------------------------------------------------------------------

/** Every light in the scene, in child order (the directional light's target is not a light). */
function sceneLights(scene: THREE.Scene): THREE.Light[] {
  const lights: THREE.Light[] = []
  scene.traverse((child) => {
    if ((child as THREE.Light).isLight) lights.push(child as THREE.Light)
  })
  return lights
}

/** A world with the `ambientLight` + `directionalLight` every lit world sets today. */
function litWorld(settings: Partial<RennWorld['world']> = {}): RennWorld {
  return {
    version: '1.0',
    world: {
      gravity: [0, -9.81, 0],
      ambientLight: [0.3, 0.3, 0.35],
      directionalLight: { direction: [1, 2, 1], color: [1, 0.98, 0.9], intensity: 1.2 },
      ...settings,
    },
    entities: [createDefaultEntity('box')],
  }
}

describe('world point and spot lights', () => {
  it('creates no extra light for a world that omits pointLights and spotLights', async () => {
    const { scene } = await loadWorld(litWorld())

    // Exactly the pre-existing set: one ambient + one directional, nothing else.
    const lights = sceneLights(scene)
    expect(lights).toHaveLength(2)
    expect(lights.filter((light) => light instanceof THREE.AmbientLight)).toHaveLength(1)
    expect(lights.filter((light) => light instanceof THREE.DirectionalLight)).toHaveLength(1)
    // The new handle stays unset, so nothing in the runtime behaves differently.
    expect(getSceneUserData(scene).worldLights).toBeUndefined()
  })

  it('creates one THREE.PointLight per entry with the given colour, intensity and falloff', async () => {
    const { scene } = await loadWorld(
      litWorld({
        pointLights: [
          { position: [0, 6, -30], color: [1, 0.7, 0.4], intensity: 40, distance: 18, decay: 1.5 },
          { position: [3, 2, -10] },
        ],
      }),
    )

    const pointLights = sceneLights(scene).filter(
      (light): light is THREE.PointLight => light instanceof THREE.PointLight,
    )
    expect(pointLights).toHaveLength(2)

    const [altar, bare] = pointLights
    expect(altar.position.toArray()).toEqual([0, 6, -30])
    expect(altar.color.getHex()).toBe(new THREE.Color(1, 0.7, 0.4).getHex())
    expect(altar.intensity).toBe(40)
    expect(altar.distance).toBe(18)
    expect(altar.decay).toBe(1.5)
    expect(altar.castShadow).toBe(false)

    // Omitted fields fall back to the three.js defaults: white, 1, no cutoff, decay 2.
    expect(bare.position.toArray()).toEqual([3, 2, -10])
    expect(bare.color.getHex()).toBe(new THREE.Color(1, 1, 1).getHex())
    expect(bare.intensity).toBe(1)
    expect(bare.distance).toBe(0)
    expect(bare.decay).toBe(2)

    expect(getSceneUserData(scene).worldLights).toHaveLength(2)
  })

  it('aims a spot light at its target and points it straight down when no target is given', async () => {
    const { scene } = await loadWorld(
      litWorld({
        spotLights: [
          { position: [0, 12, -29], target: [0, 1.4, -32.3], color: [1, 0.95, 0.8], intensity: 60 },
          { position: [5, 8, 0] },
        ],
      }),
    )

    const spotLights = sceneLights(scene).filter(
      (light): light is THREE.SpotLight => light instanceof THREE.SpotLight,
    )
    expect(spotLights).toHaveLength(2)

    const [altarSpot, bareSpot] = spotLights
    expect(altarSpot.position.toArray()).toEqual([0, 12, -29])
    expect(altarSpot.target.position.toArray()).toEqual([0, 1.4, -32.3])
    expect(altarSpot.target.parent).toBe(scene)
    expect(altarSpot.intensity).toBe(60)
    expect(altarSpot.angle).toBeCloseTo(Math.PI / 3)
    expect(altarSpot.penumbra).toBe(0)
    expect(altarSpot.castShadow).toBe(false)

    // No target: straight down from the light.
    expect(bareSpot.target.position.toArray()).toEqual([5, 7, 0])
    expect(bareSpot.color.getHex()).toBe(new THREE.Color(1, 1, 1).getHex())
    expect(bareSpot.intensity).toBe(1)
  })

  it('removes and disposes the extra lights on teardown, and reloads do not accumulate', async () => {
    const world = litWorld({
      pointLights: [
        { position: [0, 6, -30], intensity: 40 },
        { position: [0, 6, 10], intensity: 40 },
      ],
      spotLights: [{ position: [0, 12, -29], target: [0, 1.4, -32.3] }],
    })

    const first = await loadWorld(world)
    const lights = [...getSceneUserData(first.scene).worldLights!]
    expect(lights).toHaveLength(3)
    const spotTarget = (lights[2] as THREE.SpotLight).target
    const disposed = lights.map((light) => vi.spyOn(light, 'dispose'))

    disposeWorldLights(first.scene)

    // Only the extras go: ambient + directional stay exactly as the loader created them.
    const remaining = sceneLights(first.scene)
    expect(remaining).toHaveLength(2)
    expect(remaining.every((light) => light instanceof THREE.AmbientLight || light instanceof THREE.DirectionalLight)).toBe(true)
    expect(first.scene.children).not.toContain(spotTarget)
    for (const spy of disposed) expect(spy).toHaveBeenCalledTimes(1)
    expect(getSceneUserData(first.scene).worldLights).toBeUndefined()
    // Idempotent: a second teardown path finds nothing to do.
    disposeWorldLights(first.scene)

    // A reload builds a fresh scene: it starts with three lights again, not six.
    const second = await loadWorld(world)
    expect(getSceneUserData(second.scene).worldLights).toHaveLength(3)
    expect(sceneLights(second.scene)).toHaveLength(5) // 2 point + 1 spot + ambient + directional
    disposeWorldLights(second.scene)
  })

  it('treats a pointLights or spotLights edit as a scene-rebuilding edit, so it reaches loadWorld', () => {
    const before = litWorld()
    const after = structuredClone(before)
    after.world.pointLights = [{ position: [0, 6, -30], intensity: 40 }]
    after.world.spotLights = [{ position: [0, 12, -29], target: [0, 1.4, -32.3] }]

    expect(worldChangesRequireSceneRebuild(before, after)).toBe(true)
    // Unchanged worlds (both sides omit the lists) keep the identical key.
    expect(worldChangesRequireSceneRebuild(litWorld(), litWorld())).toBe(false)
  })

  it('schema accepts the light lists and rejects malformed entries', async () => {
    const base = (settings: Record<string, unknown>): Record<string, unknown> => ({
      version: '1.0',
      world: { gravity: [0, -9.81, 0], ...settings },
      entities: [],
    })

    expect(() => validateWorldDocument(base({}))).not.toThrow()
    expect(() =>
      validateWorldDocument(
        base({
          pointLights: [{ position: [0, 6, -30], color: [1, 0.7, 0.4], intensity: 40, distance: 18, decay: 1.5 }],
          spotLights: [
            { position: [0, 12, -29], target: [0, 1.4, -32.3], angle: 0.6, penumbra: 0.4 },
          ],
        }),
      ),
    ).not.toThrow()

    // A light needs a position; unknown keys, negative intensity and an over-wide cone are rejected.
    expect(() => validateWorldDocument(base({ pointLights: [{ intensity: 4 }] }))).toThrow()
    expect(() =>
      validateWorldDocument(base({ pointLights: [{ position: [0, 6, -30], shadow: true }] })),
    ).toThrow()
    expect(() => validateWorldDocument(base({ pointLights: [{ position: [0, 6, -30], intensity: -1 }] }))).toThrow()
    expect(() => validateWorldDocument(base({ spotLights: [{ position: [0, 6, -30], angle: 2 }] }))).toThrow()
    expect(() => validateWorldDocument(base({ spotLights: [{ position: [0, 6, -30], penumbra: 2 }] }))).toThrow()

    // Tolerant load path strips the unknown key (and warns), so a world with lights still loads.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const tolerant = base({ pointLights: [{ position: [0, 6, -30], shadow: true }] })
      const { scene } = await loadWorld(tolerant)
      expect(sceneLights(scene).filter((light) => light instanceof THREE.PointLight)).toHaveLength(1)
      expect(warn.mock.calls.flat().join('\n')).toContain('additionalProperty: shadow')
    } finally {
      warn.mockRestore()
    }
  })

  it('rejects a light list over the 32-light budget and loads a world exactly at the budget', async () => {
    const lamps = (count: number) =>
      Array.from({ length: count }, (_unused, index) => ({
        position: [index - 16, 6, 0] as [number, number, number],
      }))
    const base = (settings: Record<string, unknown>): Record<string, unknown> => ({
      version: '1.0',
      world: { gravity: [0, -9.81, 0], ...settings },
      entities: [],
    })

    // One lamp over the budget is a schema violation, never a silently truncated list.
    expect(() => validateWorldDocument(base({ pointLights: lamps(33) }))).toThrow(
      /must NOT have more than 32 items/,
    )
    expect(() => validateWorldDocument(base({ spotLights: lamps(33) }))).toThrow(
      /must NOT have more than 32 items/,
    )
    // The load path (tolerant of unknown keys, not of value violations) fails the whole world.
    await expect(loadWorld(base({ pointLights: lamps(33) }) as unknown as RennWorld)).rejects.toThrow(
      /must NOT have more than 32 items/,
    )

    // Exactly at the budget: every entry becomes a light, and nothing is dropped.
    const { scene } = await loadWorld(
      litWorld({
        pointLights: lamps(32),
        spotLights: lamps(32).map((lamp) => ({
          ...lamp,
          target: [lamp.position[0], 1, 4] as [number, number, number],
        })),
      }),
    )
    const created = getSceneUserData(scene).worldLights!
    expect(created).toHaveLength(64)
    const attached = sceneLights(scene)
    expect(attached.filter((light) => light instanceof THREE.PointLight)).toHaveLength(32)
    expect(attached.filter((light) => light instanceof THREE.SpotLight)).toHaveLength(32)
    expect(attached).toHaveLength(2 + 64) // ambient + directional + the 64 extras
  })
})

// -------------------------------------------------------------------------------------------------
// Shared geometry/material cache through the real load path
// -------------------------------------------------------------------------------------------------

/**
 * 200 identical boxes (variant A) plus 50 identical spheres (variant B). Same shape dimensions and
 * same `MaterialRef` within a variant, so every entity of a variant is interchangeable.
 */
function twoVariantWorld(): RennWorld {
  const entities: Entity[] = []
  for (let i = 0; i < 250; i++) {
    const variantA = i < 200
    entities.push({
      id: `e${i}`,
      bodyType: 'static',
      shape: variantA
        ? { type: 'box', width: 1, height: 2, depth: 1 }
        : { type: 'sphere', radius: 0.75 },
      material: variantA
        ? { color: [0.2, 0.6, 0.3], roughness: 0.8 }
        : { color: [0.4, 0.4, 0.9] },
      position: [(i % 20) * 2, 0, Math.floor(i / 20) * 2],
    })
  }
  return { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities }
}

type SceneInventory = { geometries: number; materials: number }

/** Distinct geometry/material instances the scene actually draws with (mirrors the render benchmark). */
function sceneInventory(root: THREE.Object3D): SceneInventory {
  const geometries = new Set<string>()
  const materials = new Set<string>()
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return
    geometries.add(child.geometry.uuid)
    const slots = Array.isArray(child.material) ? child.material : [child.material]
    for (const slot of slots) materials.add(slot.uuid)
  })
  return { geometries: geometries.size, materials: materials.size }
}

function materialOf(mesh: THREE.Mesh): THREE.MeshStandardMaterial {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
  return mat as THREE.MeshStandardMaterial
}

describe('shared asset cache through the load path', () => {
  it('loads one geometry and one material per variant, isolates recolours and frees the caches on delete', async () => {
    releaseAll() // isolate from the worlds the tests above already loaded
    const { scene, entities } = await loadWorld(twoVariantWorld())
    const registry = RenderItemRegistry.create(entities, null)

    // 250 entities, two variants: 2 geometries and 2 materials, not 250 of each.
    expect(sceneInventory(scene)).toEqual({ geometries: 2, materials: 2 })
    expect(sharedAssetStats()).toMatchObject({ geometries: 2, materials: 2, geometryRefs: 250, materialRefs: 250 })

    // Entity 1 and 2 are both variant A, so they start on the same material instance.
    const first = registry.get('e0')!.mesh
    const second = registry.get('e1')!.mesh
    expect(materialOf(first)).toBe(materialOf(second))
    expect(first.geometry).toBe(second.geometry)

    // Recolour entity 1: clone-on-write hands it a material of its own, entity 2 keeps the base colour.
    const baseColor = materialOf(second).color.clone()
    registry.setColor('e0', 1, 0, 0)
    expect(materialOf(first)).not.toBe(materialOf(second))
    expect(materialCacheKey(materialOf(first))).toBeDefined()
    expect(materialOf(first).color.toArray()).toEqual([1, 0, 0])
    expect(materialOf(second).color.toArray()).toEqual(baseColor.toArray())

    // Changing a shape's dimensions keys a new geometry and releases the displaced one.
    const oldKey = geometryCacheKey(first.geometry)!
    expect(oldKey).toBe(primitiveGeometryKey({ type: 'box', width: 1, height: 2, depth: 1 }))
    const remodelled = registry.updateShape('e0', {
      ...registry.get('e0')!.entity,
      shape: { type: 'box', width: 3, height: 2, depth: 1 },
    })
    expect(remodelled).toBe(true)
    const newKey = geometryCacheKey(first.geometry)!
    expect(newKey).toBe(primitiveGeometryKey({ type: 'box', width: 3, height: 2, depth: 1 }))
    expect(newKey).not.toBe(oldKey)
    expect(geometryRefCount(oldKey)).toBe(199) // one box switched away from the variant
    expect(geometryRefCount(newKey)).toBe(1)

    // Every cached instance is disposed exactly once when the last holder releases it.
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    for (const { mesh } of entities) {
      mesh.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return
        geometries.add(child.geometry)
        const slots = Array.isArray(child.material) ? child.material : [child.material]
        for (const slot of slots) materials.add(slot)
      })
    }
    const geometryDisposes = [...geometries].map((g) => vi.spyOn(g, 'dispose'))
    const materialDisposes = [...materials].map((m) => vi.spyOn(m, 'dispose'))

    for (const { entity } of entities) registry.removeEntity(entity.id, scene)

    expect(sharedAssetStats()).toMatchObject({
      geometries: 0,
      materials: 0,
      geometryRefs: 0,
      materialRefs: 0,
    })
    for (const dispose of geometryDisposes) expect(dispose).toHaveBeenCalledTimes(1)
    for (const dispose of materialDisposes) expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('shares one placeholder box and material for entities that cannot be built', async () => {
    releaseAll()
    const world: RennWorld = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] },
      entities: [{ id: 'no-shape-a' }, { id: 'no-shape-b' }],
    }
    const { entities } = await loadWorld(world)
    const [first, second] = entities.map((loaded) => loaded.mesh)

    expect(first!.geometry).toBe(second!.geometry)
    expect(first!.material).toBe(second!.material)
    expect(sharedAssetStats()).toMatchObject({ geometries: 1, materials: 1, geometryRefs: 2, materialRefs: 2 })

    const registry = RenderItemRegistry.create(entities, null)
    const geometryDispose = vi.spyOn(first!.geometry, 'dispose')
    const materialDispose = vi.spyOn(first!.material as THREE.Material, 'dispose')
    registry.clear()

    expect(geometryDispose).toHaveBeenCalledTimes(1)
    expect(materialDispose).toHaveBeenCalledTimes(1)
    expect(sharedAssetStats()).toMatchObject({ geometries: 0, materials: 0, geometryRefs: 0, materialRefs: 0 })
  })

  it('releases the meshes of a superseded load instead of leaking their cache references', async () => {
    releaseAll()
    const { entities } = await loadWorld(twoVariantWorld())
    expect(sharedAssetStats()).toMatchObject({ geometryRefs: 250, materialRefs: 250 })

    // A load that lost its generation is dropped before it reaches a registry (see
    // `executeSceneRuntimeLoadPath`); the meshes must go back to the cache, not vanish with it.
    disposeStaleLoadWorldEntities(entities)

    expect(sharedAssetStats()).toMatchObject({
      geometries: 0,
      materials: 0,
      geometryRefs: 0,
      materialRefs: 0,
    })
  })

  it('loads and tears down two worlds in sequence without leaking cache references', async () => {
    releaseAll()

    for (let pass = 0; pass < 2; pass += 1) {
      const { entities } = await loadWorld(twoVariantWorld())
      const registry = RenderItemRegistry.create(entities, null)
      expect(sharedAssetStats()).toMatchObject({ geometries: 2, materials: 2, geometryRefs: 250 })

      // Session teardown order: registry items first (each release), then the cache sweep.
      registry.clear()
      expect(sharedAssetStats()).toMatchObject({ geometries: 0, materials: 0, geometryRefs: 0, materialRefs: 0 })

      releaseAll() // idempotent: a second teardown path must find nothing to do
      expect(sharedAssetStats()).toMatchObject({
        geometries: 0,
        materials: 0,
        geometryRefs: 0,
        materialRefs: 0,
      })
    }
  })
})
