import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { Entity, RennWorld, Vec3 } from '@/types/world'
import { getSceneUserData } from '@/types/sceneUserData'
import {
  DEFAULT_SHADOW_BIAS,
  DEFAULT_SHADOW_DISTANCE,
  DEFAULT_SHADOW_MAP_SIZE,
  DIRECTIONAL_LIGHT_OFFSET_DISTANCE,
  MIN_WORLD_EXTENT_FOR_SHADOW_CAST,
  RECOMMENDED_TEXEL_WORLD_SIZE,
  SHADOW_CASTER_BAND_FRACTION,
  SHADOW_DISTANCE_MAX,
  SHADOW_MAP_SIZE_MAX,
  SHADOW_MAP_SIZE_MIN,
  SHADOW_SETTINGS_USERDATA_KEY,
  applyDirectionalShadowCameraSettings,
  clampShadowCasterBandFraction,
  computeDirectionalShadowCameraExtent,
  computeShadowTexelSnapOffset,
  computeShadowTexelWorldSize,
  readDirectionalLightDirection,
  readDirectionalLightDirectionInto,
  readDirectionalShadowSettings,
  recommendedShadowDistance,
  resolveDirectionalShadowSettings,
  resolveShadowDistance,
  resolveShadowMapSize,
  shadowCameraDepthRange,
  shadowCameraExtentForDistance,
  shadowCasterExclusionDistance,
  shadowCasterFadeAtDistance,
  shadowLightSpaceAxes,
  shouldCastShadowAtDistance,
  syncDirectionalLightShadowFocusToCamera,
  updateMeshCastShadowFromWorldAabb,
  writeDirectionalShadowSettings,
} from '@/utils/shadowBounds'

const SUN: Vec3 = [1, 2, 1]

function planeEntity(scale: number): Entity {
  return {
    id: `plane-${scale}`,
    shape: { type: 'plane' },
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [scale, scale, 1],
  }
}

/** Scene shaped like a loaded world, without paying for `loadWorld` (no meshes needed). */
function shadowScene(dir: Vec3 = SUN, settings?: { shadowDistance?: number; shadowMapSize?: number }): THREE.Scene {
  const scene = new THREE.Scene()
  const light = new THREE.DirectionalLight(0xffffff, 1)
  light.target.position.set(0, 0, 0)
  light.position.set(dir[0] * DIRECTIONAL_LIGHT_OFFSET_DISTANCE, dir[1] * DIRECTIONAL_LIGHT_OFFSET_DISTANCE, dir[2] * DIRECTIONAL_LIGHT_OFFSET_DISTANCE)
  scene.add(light)
  scene.add(light.target)
  const userData = getSceneUserData(scene)
  userData.directionalLight = light
  const world: RennWorld = {
    version: '1.0',
    world: {
      gravity: [0, -9.81, 0],
      directionalLight: { direction: dir, ...settings },
    },
    entities: [],
  }
  userData.world = world
  writeDirectionalShadowSettings(scene, resolveDirectionalShadowSettings(world.world.directionalLight))
  return scene
}

function shadowCameraOf(scene: THREE.Scene): THREE.OrthographicCamera {
  const light = getSceneUserData(scene).directionalLight
  if (!light) throw new Error('scene has no directional light')
  return light.shadow.camera as THREE.OrthographicCamera
}

function lightOf(scene: THREE.Scene): THREE.DirectionalLight {
  const light = getSceneUserData(scene).directionalLight
  if (!light) throw new Error('scene has no directional light')
  return light
}

describe('extent from shadowDistance and map size', () => {
  const cases = [
    { shadowDistance: 10, mapSize: 1024, extent: 11, texel: 22 / 1024 },
    { shadowDistance: 40, mapSize: 512, extent: 44, texel: 88 / 512 },
    { shadowDistance: 70, mapSize: 1024, extent: 77, texel: 154 / 1024 },
    { shadowDistance: 250, mapSize: 4096, extent: 275, texel: 550 / 4096 },
    { shadowDistance: 500, mapSize: 2048, extent: 550, texel: 1100 / 2048 },
  ]

  it.each(cases)(
    'shadowDistance $shadowDistance at $mapSize² -> extent $extent, texel $texel',
    ({ shadowDistance, mapSize, extent, texel }) => {
      expect(shadowCameraExtentForDistance(shadowDistance)).toBeCloseTo(extent, 6)
      expect(computeShadowTexelWorldSize(extent, mapSize)).toBeCloseTo(texel, 10)
    },
  )

  it('keeps the extent independent of world size, unlike the deprecated plane model', () => {
    const small = shadowCameraExtentForDistance(DEFAULT_SHADOW_DISTANCE)
    const big = shadowCameraExtentForDistance(DEFAULT_SHADOW_DISTANCE)
    expect(small).toBe(big)
    expect(computeShadowTexelWorldSize(small, DEFAULT_SHADOW_MAP_SIZE)).toBeCloseTo(
      computeShadowTexelWorldSize(big, DEFAULT_SHADOW_MAP_SIZE),
      12,
    )

    // The deprecated plane-based model scaled with the ground plane (200 m -> 110, 1000 m -> 1100),
    // which is exactly the spread the viewer-anchored extent removes.
    expect(computeDirectionalShadowCameraExtent([planeEntity(1)])).toBeCloseTo(110, 6)
    expect(computeDirectionalShadowCameraExtent([planeEntity(5)])).toBeCloseTo(550, 6)
    expect(computeDirectionalShadowCameraExtent([planeEntity(10)])).toBeCloseTo(1100, 6)
  })

  it('guards invalid texel inputs', () => {
    expect(computeShadowTexelWorldSize(0, 1024)).toBe(0)
    expect(computeShadowTexelWorldSize(-5, 1024)).toBe(0)
    expect(computeShadowTexelWorldSize(77, 0)).toBe(0)
    expect(computeShadowTexelWorldSize(Number.NaN, 1024)).toBe(0)
  })

  it('recommends a distance that fits the texel budget and never exceeds the world', () => {
    // 0.15 m texels on 1024² is what the default shadowDistance (70) rounds: 0.15 * 1024 / 2.2.
    const budget = (RECOMMENDED_TEXEL_WORLD_SIZE * DEFAULT_SHADOW_MAP_SIZE) / 2.2
    expect(recommendedShadowDistance(null)).toBeCloseTo(budget, 9)
    expect(recommendedShadowDistance(100)).toBeCloseTo(budget, 9)
    expect(recommendedShadowDistance(500)).toBeCloseTo(budget, 9)
    expect(Math.round(budget)).toBe(DEFAULT_SHADOW_DISTANCE)
    // A tiny world does not need to cover 70 m of empty space.
    expect(recommendedShadowDistance(20)).toBeCloseTo(20, 6)
    // A bigger map buys distance at the same texel size.
    expect(recommendedShadowDistance(null, { mapSize: 4096 })).toBeCloseTo(279.3, 1)
    expect(recommendedShadowDistance(null, { targetTexelWorldSize: RECOMMENDED_TEXEL_WORLD_SIZE * 2 })).toBeCloseTo(
      DEFAULT_SHADOW_DISTANCE * 2,
      0,
    )
    // Always inside the documented clamps.
    expect(recommendedShadowDistance(10_000, { mapSize: 4096, targetTexelWorldSize: 10 })).toBe(SHADOW_DISTANCE_MAX)
  })
})

describe('resolveShadowMapSize / resolveShadowDistance', () => {
  it('defaults when omitted or unusable', () => {
    expect(resolveShadowMapSize(undefined)).toBe(DEFAULT_SHADOW_MAP_SIZE)
    expect(resolveShadowMapSize(0)).toBe(DEFAULT_SHADOW_MAP_SIZE)
    expect(resolveShadowMapSize(Number.NaN)).toBe(DEFAULT_SHADOW_MAP_SIZE)
    expect(resolveShadowDistance(undefined)).toBe(DEFAULT_SHADOW_DISTANCE)
    expect(resolveShadowDistance(-10)).toBe(DEFAULT_SHADOW_DISTANCE)
  })

  it.each([
    [256, 256],
    [300, 256],
    [512, 512],
    [1000, 1024],
    [1024, 1024],
    [1500, 2048],
    [2048, 2048],
    [4096, 4096],
    [8192, SHADOW_MAP_SIZE_MAX],
  ])('rounds %i to %i', (raw, expected) => {
    expect(resolveShadowMapSize(raw)).toBe(expected)
  })

  it('never returns less than the minimum map size', () => {
    expect(resolveShadowMapSize(1)).toBe(SHADOW_MAP_SIZE_MIN)
  })

  it('honours a device cap', () => {
    expect(resolveShadowMapSize(4096, { max: 2048 })).toBe(2048)
  })

  it.each([
    [1, 1],
    [0.5, 1],
    [35.5, 35.5],
    [500, 500],
    [900, SHADOW_DISTANCE_MAX],
  ])('clamps shadowDistance %d to %d', (raw, expected) => {
    expect(resolveShadowDistance(raw)).toBe(expected)
  })
})

describe('settings resolution for scenes', () => {
  it('defaults a scene that predates the settings', () => {
    const scene = new THREE.Scene()
    expect(readDirectionalShadowSettings(scene)).toEqual({
      shadowDistance: DEFAULT_SHADOW_DISTANCE,
      shadowMapSize: DEFAULT_SHADOW_MAP_SIZE,
    })
  })

  it('round-trips the loader snapshot', () => {
    const scene = new THREE.Scene()
    writeDirectionalShadowSettings(scene, { shadowDistance: 42, shadowMapSize: 2048 })
    expect(scene.userData[SHADOW_SETTINGS_USERDATA_KEY]).toEqual({ shadowDistance: 42, shadowMapSize: 2048 })
    expect(readDirectionalShadowSettings(scene)).toEqual({ shadowDistance: 42, shadowMapSize: 2048 })
  })

  it('prefers the live world document over the snapshot', () => {
    const scene = shadowScene(SUN, { shadowDistance: 42, shadowMapSize: 2048 })
    const userData = getSceneUserData(scene)
    userData.world = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0], directionalLight: { direction: SUN, shadowDistance: 25, shadowMapSize: 512 } },
      entities: [],
    }
    expect(readDirectionalShadowSettings(scene)).toEqual({ shadowDistance: 25, shadowMapSize: 512 })
  })

  it('reads the sun direction, falling back to the loader default', () => {
    expect(readDirectionalLightDirection(new THREE.Scene())).toEqual([1, 2, 1])
    const scene = shadowScene([0, 3, -1])
    expect(readDirectionalLightDirection(scene)).toEqual([0, 3, -1])

    const out: Vec3 = [9, 9, 9]
    expect(readDirectionalLightDirectionInto(scene, out)).toBe(out)
    expect(out).toEqual([0, 3, -1])
  })

  it('clamps dirty settings from a document', () => {
    expect(resolveDirectionalShadowSettings({ shadowDistance: 10_000, shadowMapSize: 9000 })).toEqual({
      shadowDistance: SHADOW_DISTANCE_MAX,
      shadowMapSize: SHADOW_MAP_SIZE_MAX,
    })
  })
})

describe('texel snapping', () => {
  const extent = shadowCameraExtentForDistance(DEFAULT_SHADOW_DISTANCE)
  const texel = computeShadowTexelWorldSize(extent, DEFAULT_SHADOW_MAP_SIZE)

  it('produces offsets inside half a texel', () => {
    for (let i = 0; i < 50; i += 1) {
      const cam = new THREE.PerspectiveCamera()
      cam.position.set(13.37 * i, 2.5 + i * 0.13, -7.11 * i)
      const offset = computeShadowTexelSnapOffset(cam.position, SUN, extent, DEFAULT_SHADOW_MAP_SIZE)
      expect(Math.abs(offset.x)).toBeLessThanOrEqual(texel / 2 + 1e-9)
      expect(Math.abs(offset.y)).toBeLessThanOrEqual(texel / 2 + 1e-9)
    }
  })

  it('is stable across 100 sub-texel camera moves (one distinct snapped position)', () => {
    const right = new THREE.Vector3()
    const up = new THREE.Vector3()
    shadowLightSpaceAxes(SUN, right, up)

    const cam = new THREE.PerspectiveCamera()
    // Start in the middle of a texel cell and sweep a quarter of one: a single cell.
    cam.position.copy(right).multiplyScalar(3 * texel)
    cam.position.y += 1.5

    const snappedPositions = new Set<string>()
    const rawPositions = new Set<string>()
    const step = texel / 400
    for (let i = 0; i < 100; i += 1) {
      const offset = computeShadowTexelSnapOffset(cam.position, SUN, extent, DEFAULT_SHADOW_MAP_SIZE)
      const focusU = cam.position.dot(right)
      const focusV = cam.position.dot(up)
      snappedPositions.add(`${(focusU + offset.x).toFixed(9)}|${(focusV + offset.y).toFixed(9)}`)
      rawPositions.add(`${focusU.toFixed(9)}|${focusV.toFixed(9)}`)
      cam.position.addScaledVector(right, step)
    }

    // The camera really moved (100 distinct light-space positions)...
    expect(rawPositions.size).toBe(100)
    // ...but every frame snapped to the same texel-grid position, which is what stops the shimmer.
    expect(snappedPositions.size).toBe(1)
  })

  it('keeps a fixed caster on the texel grid while the camera travels across many texels', () => {
    const right = new THREE.Vector3()
    const up = new THREE.Vector3()
    shadowLightSpaceAxes(SUN, right, up)
    const caster = new THREE.Vector3(12, 1, -4)
    const casterU = caster.dot(right)

    const cam = new THREE.PerspectiveCamera()
    cam.position.set(0, 3, 0)

    const snappedPhase: number[] = []
    const unsnappedPhase: number[] = []
    const step = texel / 20 // 100 moves = 5 texels of travel
    for (let i = 0; i < 100; i += 1) {
      const offset = computeShadowTexelSnapOffset(cam.position, SUN, extent, DEFAULT_SHADOW_MAP_SIZE)
      const focusU = cam.position.dot(right)

      // Sub-texel phase of the caster in the snapped map and in the unsnapped one.
      const snapped = (casterU - (focusU + offset.x)) / texel
      const unsnapped = (casterU - focusU) / texel

      snappedPhase.push(snapped - Math.round(snapped))
      unsnappedPhase.push(unsnapped - Math.round(unsnapped))
      cam.position.addScaledVector(right, step)
    }

    // Snapped: the caster keeps the same sub-texel phase, so its edges cannot crawl.
    expect(Math.max(...snappedPhase) - Math.min(...snappedPhase)).toBeLessThan(1e-6)
    // Unsnapped: the same caster sweeps the whole texel, which is the shimmer this replaces.
    expect(Math.max(...unsnappedPhase) - Math.min(...unsnappedPhase)).toBeGreaterThan(0.5)
  })

  it('keeps the snapped box around the camera', () => {
    const scene = shadowScene()
    const cam = new THREE.PerspectiveCamera()
    cam.position.set(250, 12, -180)
    syncDirectionalLightShadowFocusToCamera(scene, cam)

    const shadowCam = shadowCameraOf(scene)
    const light = lightOf(scene)
    const right = new THREE.Vector3()
    const up = new THREE.Vector3()
    shadowLightSpaceAxes(SUN, right, up)

    const relX = cam.position.clone().sub(light.position).dot(right)
    const relY = cam.position.clone().sub(light.position).dot(up)

    expect(relX).toBeGreaterThanOrEqual(shadowCam.left)
    expect(relX).toBeLessThanOrEqual(shadowCam.right)
    expect(relY).toBeGreaterThanOrEqual(shadowCam.bottom)
    expect(relY).toBeLessThanOrEqual(shadowCam.top)
    // ...and it is snapped, i.e. displaced by at most half a texel from the exact centre.
    expect(Math.abs(relX - (shadowCam.left + shadowCam.right) / 2)).toBeLessThanOrEqual(texel / 2 + 1e-6)
    expect(Math.abs(relY - (shadowCam.top + shadowCam.bottom) / 2)).toBeLessThanOrEqual(texel / 2 + 1e-6)
  })

  it('does not crash or offset for a sun straight above the world', () => {
    const offset = computeShadowTexelSnapOffset({ x: 5, y: 6, z: 7 }, [0, 1, 0], extent, DEFAULT_SHADOW_MAP_SIZE)
    expect(Number.isFinite(offset.x)).toBe(true)
    expect(Number.isFinite(offset.y)).toBe(true)
    expect(Math.abs(offset.x)).toBeLessThanOrEqual(texel / 2 + 1e-9)
    expect(Math.abs(offset.y)).toBeLessThanOrEqual(texel / 2 + 1e-9)
  })
})

describe('light stays parallel', () => {
  it('keeps the offset vector unchanged when the focus moves', () => {
    const scene = shadowScene()
    const light = lightOf(scene)
    const cam = new THREE.PerspectiveCamera()

    const offsetAt = () => light.position.clone().sub(light.target.position)
    cam.position.set(0, 0, 0)
    syncDirectionalLightShadowFocusToCamera(scene, cam)
    const first = offsetAt()

    for (const position of [
      [120, 8, -30],
      [-500, 40, 900],
      [3, 3, 3],
    ] as const) {
      cam.position.set(position[0], position[1], position[2])
      syncDirectionalLightShadowFocusToCamera(scene, cam)
      expect(offsetAt().distanceTo(first)).toBeLessThan(1e-9)
      expect(light.position.x - light.target.position.x).toBeCloseTo(SUN[0] * DIRECTIONAL_LIGHT_OFFSET_DISTANCE, 9)
      expect(light.position.y - light.target.position.y).toBeCloseTo(SUN[1] * DIRECTIONAL_LIGHT_OFFSET_DISTANCE, 9)
      expect(light.position.z - light.target.position.z).toBeCloseTo(SUN[2] * DIRECTIONAL_LIGHT_OFFSET_DISTANCE, 9)
    }
  })

  it('centres the ortho box on the camera and applies the settings', () => {
    const scene = shadowScene(SUN, { shadowDistance: 40, shadowMapSize: 2048 })
    const cam = new THREE.PerspectiveCamera()
    cam.position.set(11, 2, -3)
    syncDirectionalLightShadowFocusToCamera(scene, cam)

    const shadowCam = shadowCameraOf(scene)
    const extent = shadowCameraExtentForDistance(40)
    expect(shadowCam.right - shadowCam.left).toBeCloseTo(2 * extent, 6)
    expect(shadowCam.top - shadowCam.bottom).toBeCloseTo(2 * extent, 6)
    expect(lightOf(scene).shadow.mapSize.width).toBe(2048)
    expect(lightOf(scene).target.position.distanceTo(cam.position)).toBeLessThan(1e-9)
  })

  it('is a no-op for a scene without a directional light', () => {
    const scene = new THREE.Scene()
    const cam = new THREE.PerspectiveCamera()
    expect(() => syncDirectionalLightShadowFocusToCamera(scene, cam)).not.toThrow()
  })
})

describe('applyDirectionalShadowCameraSettings', () => {
  it('applies map size, bias and depth range derived from the offset', () => {
    const light = new THREE.DirectionalLight()
    const extent = applyDirectionalShadowCameraSettings(light, SUN, {
      shadowDistance: DEFAULT_SHADOW_DISTANCE,
      shadowMapSize: 2048,
    })

    expect(extent).toBeCloseTo(shadowCameraExtentForDistance(DEFAULT_SHADOW_DISTANCE), 6)
    expect(light.shadow.mapSize.width).toBe(2048)
    expect(light.shadow.mapSize.height).toBe(2048)
    expect(light.shadow.bias).toBe(DEFAULT_SHADOW_BIAS)
    expect(light.shadow.normalBias).toBeGreaterThan(0)
    expect(light.shadow.normalBias).toBeCloseTo(
      computeShadowTexelWorldSize(extent, 2048),
      9,
    )

    const lightDistance = Math.hypot(SUN[0], SUN[1], SUN[2]) * DIRECTIONAL_LIGHT_OFFSET_DISTANCE
    expect(light.shadow.camera.far).toBeCloseTo(lightDistance + 2 * extent, 6)
    expect(light.shadow.camera.near).toBeLessThan(lightDistance)
  })

  it('drops the render target when the map size changes so three.js reallocates', () => {
    const light = new THREE.DirectionalLight()
    const settings = { shadowDistance: DEFAULT_SHADOW_DISTANCE, shadowMapSize: 1024 }
    applyDirectionalShadowCameraSettings(light, SUN, settings)

    const target = new THREE.WebGLRenderTarget(1024, 1024)
    let disposed = false
    target.addEventListener('dispose', () => {
      disposed = true
    })
    light.shadow.map = target

    applyDirectionalShadowCameraSettings(light, SUN, settings)
    expect(light.shadow.map).toBe(target) // unchanged size: keep the target

    applyDirectionalShadowCameraSettings(light, SUN, { ...settings, shadowMapSize: 4096 })
    expect(disposed).toBe(true)
    expect(light.shadow.map).toBeNull()
    expect(light.shadow.mapSize.width).toBe(4096)

    // three.js clamps `shadow.mapSize` to the GPU's maxTextureSize; reading the clamped value back
    // must not look like a change, or the target would be rebuilt on every frame.
    const clamped = new THREE.WebGLRenderTarget(2048, 2048)
    let clampedDisposed = false
    clamped.addEventListener('dispose', () => {
      clampedDisposed = true
    })
    light.shadow.map = clamped
    light.shadow.mapSize.set(2048, 2048)
    applyDirectionalShadowCameraSettings(light, SUN, { ...settings, shadowMapSize: 4096 })
    expect(clampedDisposed).toBe(false)
    expect(light.shadow.map).toBe(clamped)
  })

  it('grows near/far with a bigger coverage radius', () => {
    const small = shadowCameraDepthRange(SUN, 20)
    const large = shadowCameraDepthRange(SUN, 400)
    expect(large.far).toBeGreaterThan(small.far)
    expect(large.near).toBeLessThanOrEqual(small.near)
  })
})

describe('shouldCastShadowAtDistance', () => {
  const shadowDistance = 60
  const exclusion = shadowCasterExclusionDistance(shadowDistance)
  const bandStart = shadowDistance
  const bandEnd = exclusion

  it('excludes at shadowDistance * (1 + band)', () => {
    expect(SHADOW_CASTER_BAND_FRACTION).toBe(0.2)
    expect(exclusion).toBeCloseTo(shadowDistance * 1.2, 9)
  })

  it.each([
    { distance: 0, casts: true, fade: 1 },
    { distance: shadowDistance * 0.5, casts: true, fade: 1 },
    { distance: bandStart - 1e-6, casts: true, fade: 1 },
    { distance: bandStart, casts: true, fade: 1 },
    { distance: bandStart + (bandEnd - bandStart) * 0.25, casts: true, fade: 0.75 },
    { distance: bandStart + (bandEnd - bandStart) * 0.5, casts: true, fade: 0.5 },
    { distance: bandEnd, casts: true, fade: 0 },
    { distance: bandEnd + 1e-6, casts: false, fade: 0 },
    { distance: shadowDistance * 10, casts: false, fade: 0 },
  ])('distance $distance -> cast $casts, fade $fade', ({ distance, casts, fade }) => {
    expect(shouldCastShadowAtDistance(distance, shadowDistance)).toBe(casts)
    expect(shadowCasterFadeAtDistance(distance, shadowDistance)).toBeCloseTo(fade, 6)
  })

  it('never cuts a caster that is still inside the shadow frustum', () => {
    for (const distance of [1, 5, 35, 70, 200, 500]) {
      expect(shadowCameraExtentForDistance(distance)).toBeLessThan(shadowCasterExclusionDistance(distance))
    }
  })

  it('clamps a band fraction that would cut inside the frustum', () => {
    // 0.05 < the extent margin (0.1): the band is widened so the cut-off stays outside the map.
    expect(clampShadowCasterBandFraction(0.05)).toBeCloseTo(0.1, 9)
    expect(clampShadowCasterBandFraction(-1)).toBeCloseTo(0.1, 9)
    expect(clampShadowCasterBandFraction(99)).toBe(2)
    expect(shouldCastShadowAtDistance(70 * 1.05, 70, { bandFraction: 0.05 })).toBe(true)
  })

  it('rejects non-finite distances', () => {
    expect(shouldCastShadowAtDistance(Number.NaN, shadowDistance)).toBe(false)
    expect(shadowCasterFadeAtDistance(Number.NaN, shadowDistance)).toBe(0)
  })
})

describe('updateMeshCastShadowFromWorldAabb (size threshold kept)', () => {
  it('skips planes and small props', () => {
    const box = new THREE.Box3()
    const size = new THREE.Vector3()

    const plane = new THREE.Mesh(new THREE.PlaneGeometry(200, 200))
    updateMeshCastShadowFromWorldAabb(plane, true, box, size)
    expect(plane.castShadow).toBe(false)

    const tiny = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2))
    tiny.updateMatrixWorld(true)
    updateMeshCastShadowFromWorldAabb(tiny, false, box, size)
    expect(tiny.castShadow).toBe(false)

    const big = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2))
    big.updateMatrixWorld(true)
    updateMeshCastShadowFromWorldAabb(big, false, box, size)
    expect(big.castShadow).toBe(true)

    expect(MIN_WORLD_EXTENT_FOR_SHADOW_CAST).toBe(0.3)
  })
})
