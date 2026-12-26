import { describe, it, expect } from 'vitest'
import {
  DEFAULT_DISTANCE_CULLING,
  DEFAULT_HYSTERESIS_FRACTION,
  DEFAULT_MIN_SCREEN_PIXELS,
  resolveDistanceCullingSettings,
} from '@/types/world'
import { migrateDistanceCullingFields } from '@/scripts/migrateWorld'
import { validateWorldDocument } from '@/schema/validate'

describe('resolveDistanceCullingSettings', () => {
  it('returns the engine pixel default when omitted', () => {
    const resolved = resolveDistanceCullingSettings(undefined)!
    expect(resolved.maxDistance).toBe(DEFAULT_DISTANCE_CULLING.maxDistance)
    expect(resolved.sleepCulled).toBe(false)
    // The engine default path ignores the historical 0.02 ratio in favour of 2 CSS pixels.
    expect(resolved.minScreenPixels).toBe(DEFAULT_MIN_SCREEN_PIXELS)
    expect(resolved.legacyMinSizeDistanceRatio).toBeNull()
    expect(resolved.hysteresisFraction).toBe(DEFAULT_HYSTERESIS_FRACTION)
  })

  it('returns null when false', () => {
    expect(resolveDistanceCullingSettings(false)).toBeNull()
  })

  it('spreading DEFAULT_DISTANCE_CULLING does not opt into the legacy ratio', () => {
    // The defaults deliberately omit `minSizeDistanceRatio`, so the pixel rule is resolved.
    const resolved = resolveDistanceCullingSettings({ ...DEFAULT_DISTANCE_CULLING })!
    expect(resolved.maxDistance).toBe(2000)
    expect(resolved.minScreenPixels).toBe(DEFAULT_MIN_SCREEN_PIXELS)
    expect(resolved.legacyMinSizeDistanceRatio).toBeNull()
  })

  it('resolves explicit settings and keeps sleepCulled', () => {
    const resolved = resolveDistanceCullingSettings({
      maxDistance: 50,
      minSizeDistanceRatio: 0.01,
      sleepCulled: true,
    })!
    expect(resolved.maxDistance).toBe(50)
    expect(resolved.sleepCulled).toBe(true)
    expect(resolved.minScreenPixels).toBeNull()
    expect(resolved.legacyMinSizeDistanceRatio).toBeCloseTo(0.01)
    expect(resolved.hysteresisFraction).toBe(DEFAULT_HYSTERESIS_FRACTION)
  })

  it('prefers an authored minScreenPixels over the legacy ratio', () => {
    const resolved = resolveDistanceCullingSettings({
      maxDistance: 500,
      minSizeDistanceRatio: 0.02,
      minScreenPixels: 6,
      hysteresisFraction: 0.5,
    })!
    expect(resolved.minScreenPixels).toBe(6)
    expect(resolved.legacyMinSizeDistanceRatio).toBeNull()
    expect(resolved.hysteresisFraction).toBe(0.5)
  })

  it('keeps minScreenPixels: 0 (size rule off) and clamps out-of-range values', () => {
    expect(
      resolveDistanceCullingSettings({
        maxDistance: 500,
        minSizeDistanceRatio: 0.02,
        minScreenPixels: 0,
      })!.minScreenPixels,
    ).toBe(0)
    expect(
      resolveDistanceCullingSettings({
        maxDistance: 500,
        minSizeDistanceRatio: 0.02,
        minScreenPixels: -4,
        hysteresisFraction: 3,
      })!,
    ).toMatchObject({ minScreenPixels: 0, hysteresisFraction: 1 })
  })

  it('fills a caller-owned scratch object instead of allocating', () => {
    const out = {
      maxDistance: 0,
      sleepCulled: false,
      minScreenPixels: null as number | null,
      legacyMinSizeDistanceRatio: null as number | null,
      hysteresisFraction: 0,
    }
    const resolved = resolveDistanceCullingSettings({ maxDistance: 123, minSizeDistanceRatio: 0.02 }, out)
    expect(resolved).toBe(out)
    expect(out.maxDistance).toBe(123)
  })
})

describe('migrateDistanceCullingFields', () => {
  it('converts legacy radius/minSize to maxDistance/minSizeDistanceRatio', () => {
    const data = {
      version: '1.0',
      world: {
        gravity: [0, -9.81, 0],
        camera: { control: 'free' as const, mode: 'follow' as const, target: 'x' },
        distanceCulling: { radius: 100, minSize: 2 },
      },
      entities: [{ id: 'x', bodyType: 'static' as const, shape: { type: 'box' as const, width: 1, height: 1, depth: 1 } }],
    }
    migrateDistanceCullingFields(data)
    expect(data.world.distanceCulling).toEqual({
      maxDistance: 100,
      minSizeDistanceRatio: 0.02,
    })
    expect(() => validateWorldDocument(data)).not.toThrow()
  })

  it('accepts the new pixel settings in a world document', () => {
    const data = {
      version: '1.0',
      world: {
        gravity: [0, -9.81, 0],
        distanceCulling: {
          maxDistance: 900,
          minSizeDistanceRatio: 0.02,
          minScreenPixels: 4,
          hysteresisFraction: 0.15,
        },
      },
      entities: [{ id: 'x', bodyType: 'static' as const, shape: { type: 'box' as const, width: 1, height: 1, depth: 1 } }],
    }
    expect(() => validateWorldDocument(data)).not.toThrow()
  })

  it('rejects out-of-range pixel settings', () => {
    const data = {
      version: '1.0',
      world: {
        gravity: [0, -9.81, 0],
        distanceCulling: { maxDistance: 900, minSizeDistanceRatio: 0.02, minScreenPixels: -1 },
      },
      entities: [{ id: 'x', bodyType: 'static' as const, shape: { type: 'box' as const, width: 1, height: 1, depth: 1 } }],
    }
    expect(() => validateWorldDocument(data)).toThrow()
  })
})
