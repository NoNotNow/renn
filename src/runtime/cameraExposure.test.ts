import { describe, expect, it } from 'vitest'
import {
  EXPOSURE_MAX_STEP_SECONDS,
  createExposureController,
  distanceAttenuation,
  measureLocalLuminance,
  resolveTargetExposure,
  smoothSkyVisibility,
  spotAttenuation,
  type ExposureMeterLights,
} from '@/runtime/cameraExposure'
import {
  resolveExposureSettings,
  type ExposureSettings,
  type ResolvedExposure,
} from '@/types/world'

function settings(overrides: ExposureSettings = {}): ResolvedExposure {
  const resolved = resolveExposureSettings({ ...overrides })
  if (!resolved) throw new Error('expected resolved exposure settings')
  return resolved
}

const EMPTY_LIGHTS: ExposureMeterLights = {
  ambient: [0, 0, 0],
  directional: [0, 0, 0],
  points: [],
  spots: [],
}

describe('distanceAttenuation', () => {
  it('is inverse-square on the default decay', () => {
    expect(distanceAttenuation(2, 0, 2)).toBeCloseTo(0.25, 6)
    expect(distanceAttenuation(10, 0, 2)).toBeCloseTo(0.01, 6)
  })

  it('fades to zero at the light distance cut-off of a point light', () => {
    const inside = distanceAttenuation(4, 10, 2)
    const atEdge = distanceAttenuation(10, 10, 2)
    expect(inside).toBeGreaterThan(atEdge)
    expect(atEdge).toBe(0)
  })

  it('never divides by zero at the light position', () => {
    expect(Number.isFinite(distanceAttenuation(0, 0, 2))).toBe(true)
  })
})

describe('spotAttenuation', () => {
  const coneCos = Math.cos(0.5)
  const penumbraCos = Math.cos(0.25)

  it('is dark outside the cone and full in the axis', () => {
    expect(spotAttenuation(coneCos, penumbraCos, Math.cos(1.2))).toBe(0)
    expect(spotAttenuation(coneCos, penumbraCos, 1)).toBe(1)
  })
})

describe('measureLocalLuminance', () => {
  it('reads ambient alone as its luminance', () => {
    // Rec. 709 weights on a neutral grey keep the value.
    const value = measureLocalLuminance(
      { ...EMPTY_LIGHTS, ambient: [0.2, 0.2, 0.2] },
      [0, 0, 0],
      1,
    )
    expect(value).toBeCloseTo(0.2, 6)
  })

  it('hides the directional light under a ceiling and counts it under open sky', () => {
    const lights: ExposureMeterLights = { ...EMPTY_LIGHTS, directional: [1, 1, 1] }
    expect(measureLocalLuminance(lights, [0, 0, 0], 0)).toBeCloseTo(0, 6)
    expect(measureLocalLuminance(lights, [0, 0, 0], 1)).toBeCloseTo(1, 6)
  })

  it('sums point lights with their falloff and ignores distance beyond the cut-off', () => {
    const point = { position: [0, 2, 0] as [number, number, number], color: [1, 1, 1] as [number, number, number], intensity: 4, distance: 0, decay: 2 }
    const lights = { ...EMPTY_LIGHTS, points: [point] }
    // 2 m below the light: 4 / 2² = 1.
    expect(measureLocalLuminance(lights, [0, 0, 0], 0)).toBeCloseTo(1, 6)
    expect(measureLocalLuminance(lights, [0, 0, 20], 0)).toBeLessThan(0.05)
  })

  it('counts a spot light inside its cone only', () => {
    const spot = {
      position: [0, 5, 0] as [number, number, number],
      target: [0, 0, 0] as [number, number, number],
      color: [1, 1, 1] as [number, number, number],
      intensity: 25,
      distance: 0,
      decay: 2,
      angle: 0.4,
      penumbra: 0,
    }
    const lights = { ...EMPTY_LIGHTS, spots: [spot] }
    // 5 m straight down the axis: 25 / 5² = 1.
    expect(measureLocalLuminance(lights, [0, 0, 0], 0)).toBeCloseTo(1, 4)
    // Same distance, 5 m to the side: well outside a 0.4 rad cone.
    expect(measureLocalLuminance(lights, [5, 0, 0], 0)).toBe(0)
  })
})

describe('resolveTargetExposure', () => {
  it('divides the reference luminance by the measured light', () => {
    expect(resolveTargetExposure(settings({ referenceLuminance: 2 }), 1)).toBeCloseTo(2, 6)
    expect(resolveTargetExposure(settings({ referenceLuminance: 2 }), 4)).toBeCloseTo(0.5, 6)
  })

  it('clamps into the authored range', () => {
    const resolved = settings({ referenceLuminance: 2, minExposure: 0.6, maxExposure: 1.8 })
    expect(resolveTargetExposure(resolved, 100)).toBe(0.6)
    expect(resolveTargetExposure(resolved, 0)).toBe(1.8)
  })
})

describe('createExposureController', () => {
  it('starts settled when the world has no wake-up', () => {
    const controller = createExposureController(settings({ referenceLuminance: 1.6 }))
    expect(controller.update(1 / 60, 1.6)).toBeCloseTo(1, 6)
  })

  it('adapts to a brighter scene faster than to a darker one', () => {
    const resolved = settings({
      referenceLuminance: 1,
      minExposure: 0.1,
      maxExposure: 3,
      adaptSeconds: 1,
      adaptToDarkSeconds: 3,
    })
    // Prime both with the metered reference light (target 1, so nothing moves), then let the dim
    // room get darker and the bright room get brighter. Compare the *fraction* of the gap closed:
    // the two targets are 2 and 0.5, so raw moves are not comparable.
    const dimRoom = createExposureController(resolved, 1)
    const brightRoom = createExposureController(resolved, 1)
    dimRoom.update(0.016, 1)
    brightRoom.update(0.016, 1)
    const dimFraction = (dimRoom.update(0.25, 0.5) - 1) / (2 - 1)
    const brightFraction = (1 - brightRoom.update(0.25, 2)) / (1 - 0.5)
    expect(brightFraction).toBeGreaterThan(dimFraction)
    expect(dimFraction).toBeGreaterThan(0)
  })

  it('takes the fast constant when stepping into the sun (exposure goes down)', () => {
    const resolved = settings({ referenceLuminance: 1, adaptSeconds: 0.5, adaptToDarkSeconds: 10 })
    const controller = createExposureController(resolved, 2)
    const afterStep = controller.update(0.25, 1)
    // Half the fast time constant, so the move is large; with the dark constant it would crawl.
    expect(2 - afterStep).toBeGreaterThan(0.3)
  })

  it('opens from the wake-up exposure to the metered one', () => {
    const controller = createExposureController(
      settings({ referenceLuminance: 1.6, wakeUp: { from: 0.1, seconds: 0.5 } }),
    )
    const first = controller.update(0, 1.6)
    expect(first).toBeCloseTo(0.1, 6)
    const halfway = controller.update(0.25, 1.6)
    expect(halfway).toBeGreaterThan(0.1)
    expect(halfway).toBeLessThan(1)
    for (let i = 0; i < 40; i += 1) controller.update(0.25, 1.6)
    expect(controller.exposure).toBeCloseTo(1, 2)
  })

  it('skips the wake-up when it resumes an existing exposure', () => {
    const controller = createExposureController(
      settings({ referenceLuminance: 1.6, wakeUp: { from: 0.1, seconds: 2 } }),
      0.9,
    )
    expect(controller.update(1 / 60, 1.6)).toBeGreaterThan(0.9)
  })

  it('caps a single step so a stalled tab cannot snap the exposure', () => {
    const resolved = settings({ referenceLuminance: 1, adaptSeconds: 1 })
    const stalled = createExposureController(resolved, 1)
    const capped = createExposureController(resolved, 1)
    expect(stalled.update(30, 100)).toBeCloseTo(
      capped.update(EXPOSURE_MAX_STEP_SECONDS, 100),
      6,
    )
  })
})

describe('smoothSkyVisibility', () => {
  it('eases toward the sample instead of jumping', () => {
    const first = smoothSkyVisibility(1, 0, 1 / 60)
    expect(first).toBeLessThan(1)
    expect(first).toBeGreaterThan(0.9)
    expect(smoothSkyVisibility(0, 1, 0.25)).toBeCloseTo(0.632, 2)
  })
})
