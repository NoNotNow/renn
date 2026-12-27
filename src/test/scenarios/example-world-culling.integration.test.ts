import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getValidationErrors, validateWorldDocument } from '@/schema/validate'
import type { DistanceCullingSettings, RennWorld } from '@/types/world'
import { DEFAULT_MIN_SCREEN_PIXELS, resolveDistanceCullingSettings } from '@/types/world'
import { MOBILE_RENDER_MAX_DISTANCE_M, MOBILE_RENDER_MIN_SCREEN_PIXELS } from '@/runtime/renderItemRegistryDistanceCulling'
import {
  maxProjectedPixelsAcrossCameras,
  minPixelsForLegacyRatio,
  screenSpaceShouldCull,
  type CullingCamera,
  type ScreenSpaceCullingInput,
} from '@/utils/screenSpaceCulling'

/**
 * Self Hunt Rebuild must run on the screen-space culling rule, not on the legacy
 * size/distance ratio and not opted out.
 *
 * No scene load, no physics: the world JSON is parsed, schema-validated and its settings are
 * resolved with the engine's own resolver, then fed to the pure culling predicate at 1080p with
 * a 55 deg vertical FOV.
 */
const WORLD_PATH = join(process.cwd(), 'public/exampleWorlds/self_hunt_rebuild/world.json')

const VIEWPORT_HEIGHT_PX = 1080
const VERTICAL_FOV_RADIANS = (55 * Math.PI) / 180

const CAMERA: CullingCamera = {
  positionX: 0,
  positionY: 0,
  positionZ: 0,
  fovRadians: VERTICAL_FOV_RADIANS,
  viewportHeightPx: VIEWPORT_HEIGHT_PX,
}

function readWorldFile(): unknown {
  return JSON.parse(readFileSync(WORLD_PATH, 'utf8'))
}

/** Validates the shipped document and returns it typed. */
function loadWorld(): RennWorld {
  const doc = readWorldFile()
  validateWorldDocument(doc)
  return doc
}

/** A 1 m object (0.5 m bounding radius) `distance` metres in front of the camera. */
function oneMetreObjectAt(distance: number): Pick<
  ScreenSpaceCullingInput,
  'centreX' | 'centreY' | 'centreZ' | 'boundingRadius'
> {
  return { centreX: 0, centreY: 0, centreZ: -distance, boundingRadius: 0.5 }
}

const world = loadWorld()

describe('example world culling: self_hunt_rebuild', () => {
  it('keeps nearby detail but removes distant road sections in mobile mode', () => {
    const camera: CullingCamera = {
      positionX: 2, positionY: 5, positionZ: -13,
      fovRadians: VERTICAL_FOV_RADIANS, viewportHeightPx: 400,
    }
    const evaluate = (id: string, mobile: boolean) => {
      const entity = world.entities.find((e) => e.id === id)
      const shape = entity?.shape
      if (!entity?.position || shape?.type !== 'box') throw new Error(`Missing box ${id}`)
      const [x, y, z] = entity.position
      const scale = entity.scale ?? [1, 1, 1]
      const { width, height, depth } = shape
      return screenSpaceShouldCull({
        centreX: x, centreY: y, centreZ: z,
        boundingRadius: Math.hypot(width * scale[0], height * scale[1], depth * scale[2]) / 2,
        cameras: [camera],
        maxDistance: mobile ? MOBILE_RENDER_MAX_DISTANCE_M : 1200,
        minPixels: mobile ? MOBILE_RENDER_MIN_SCREEN_PIXELS : 2,
        hysteresisFraction: 0,
        currentlyCulled: false,
      })
    }
    expect(evaluate('plaza-coupe', true)).toBe(false)
    expect(evaluate('country-road-2-shoulder-012', false)).toBe(false)
    expect(evaluate('country-road-2-shoulder-012', true)).toBe(true)
  })

  it('validates against world-schema.json', () => {
    expect(getValidationErrors(world)).toEqual([])
    expect(world.world.distanceCulling).not.toBe(false)
  })

  it('states the pixel rule for itself instead of opting out of culling', () => {
    const culling = world.world.distanceCulling
    expect(typeof culling).toBe('object')
    const settings = culling as DistanceCullingSettings

    expect(settings.maxDistance).toBe(1200)
    expect(settings.minScreenPixels).toBe(2)
    expect(settings.hysteresisFraction).toBe(0.2)
    // One dynamic body and one transformer: freezing culled bodies would change gameplay timing.
    expect(settings.sleepCulled).toBeUndefined()

    // Fog is off, so the pixel rule is the only thing thinning the scene: the hard cap
    // is a backstop past the world's own extent, not a wall the player can see.
    expect(world.world.fog).toBe(false)
    expect(settings.maxDistance).toBeGreaterThan(1000)
  })

  it('resolves to the pixel rule rather than an authored legacy ratio', () => {
    const resolved = resolveDistanceCullingSettings(world.world.distanceCulling)!
    expect(resolved).not.toBeNull()
    expect(resolved.minScreenPixels).toBe(2)
    expect(resolved.legacyMinSizeDistanceRatio).toBeNull()
    expect(resolved.hysteresisFraction).toBe(0.2)
    expect(resolved.maxDistance).toBe(1200)
  })

  it('keeps a 1 m object at 60 m but culls it at 900 m', () => {
    const resolved = resolveDistanceCullingSettings(world.world.distanceCulling)!
    const evaluate = (distance: number) =>
      screenSpaceShouldCull({
        ...oneMetreObjectAt(distance),
        cameras: [CAMERA],
        maxDistance: resolved.maxDistance,
        minPixels: resolved.minScreenPixels ?? 0,
        hysteresisFraction: resolved.hysteresisFraction,
        currentlyCulled: false,
      })

    expect(evaluate(60)).toBe(false)
    expect(evaluate(900)).toBe(true)
  })

  it('no longer applies the ~20 px legacy cut-off the old ratio produced', () => {
    // Sanity check that the pair above really distinguishes the two rules: under the historical
    // 0.02 ratio a 1 m object at 60 m falls below the converted ~20 px threshold and popped.
    const legacyPixels = minPixelsForLegacyRatio(0.02, VIEWPORT_HEIGHT_PX, VERTICAL_FOV_RADIANS)
    expect(legacyPixels).toBeGreaterThan(15)
    expect(maxProjectedPixelsAcrossCameras(0, 0, -60, 0.5, [CAMERA])).toBeLessThan(legacyPixels)
    expect(maxProjectedPixelsAcrossCameras(0, 0, -60, 0.5, [CAMERA])).toBeGreaterThan(
      DEFAULT_MIN_SCREEN_PIXELS,
    )
  })

  /**
   * The deprecated ratio is optional in the schema now, so a world written against the pixel rule
   * (and the Builder, which no longer writes the ratio) validates.
   */
  it('accepts culling settings that omit the deprecated legacy ratio', () => {
    const withoutRatio = readWorldFile() as {
      world: { distanceCulling: Record<string, unknown> }
    }
    delete withoutRatio.world.distanceCulling.minSizeDistanceRatio
    expect(getValidationErrors(withoutRatio)).toEqual([])
  })
})
