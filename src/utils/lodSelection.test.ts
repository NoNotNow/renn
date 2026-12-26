import { describe, it, expect } from 'vitest'
import {
  LOD_BAND_PIXELS,
  LOD_FAR_MIN_PIXELS,
  LOD_IMPOSTOR_MIN_PIXELS,
  LOD_LEVEL_COUNT,
  LOD_MEDIUM_MIN_PIXELS,
  LOD_NEAR_MIN_PIXELS,
  LOD_TARGET_REDUCTION_FAR,
  LOD_TARGET_REDUCTION_MEDIUM,
  LOD_TARGET_REDUCTION_NEAR,
  LodLevel,
  lodBandsWithHysteresis,
  lodLevelName,
  lodTargetReduction,
  selectLodLevel,
  shouldUseImpostor,
  type LodSelectionInput,
} from './lodSelection'
import { maxProjectedPixelsAcrossCameras, screenSpaceShouldCull } from './screenSpaceCulling'

const FOV_55 = (55 * Math.PI) / 180

function input(projectedPixels: number, currentLevel: LodLevel, hysteresisFraction = 0): LodSelectionInput {
  return { projectedPixels, currentLevel, hysteresisFraction }
}

describe('band table', () => {
  it('has strictly decreasing, positive bands with the culling floor at the bottom', () => {
    expect(LOD_BAND_PIXELS).toHaveLength(LOD_LEVEL_COUNT - 1)
    for (let i = 0; i < LOD_BAND_PIXELS.length; i++) {
      expect(LOD_BAND_PIXELS[i]!).toBeGreaterThan(0)
      if (i > 0) expect(LOD_BAND_PIXELS[i]!).toBeLessThan(LOD_BAND_PIXELS[i - 1]!)
    }
    expect(LOD_NEAR_MIN_PIXELS).toBe(200)
    expect(LOD_MEDIUM_MIN_PIXELS).toBe(60)
    expect(LOD_FAR_MIN_PIXELS).toBe(18)
    // Same floor as the culling pass (`minPixels` 2), so no size is neither
    // impostor nor culled.
    expect(LOD_IMPOSTOR_MIN_PIXELS).toBe(2)
    expect(LOD_BAND_PIXELS[LOD_LEVEL_COUNT - 2]).toBe(LOD_IMPOSTOR_MIN_PIXELS)
  })

  it('names every level', () => {
    const names = [LodLevel.Near, LodLevel.Medium, LodLevel.Far, LodLevel.Impostor, LodLevel.Culled].map(lodLevelName)
    expect(names).toEqual(['near', 'medium', 'far', 'impostor', 'culled'])
  })
})

interface SelectionCase {
  label: string
  pixels: number
  current: LodLevel
  fraction?: number
  expected: LodLevel
}

describe('selectLodLevel', () => {
  const plainCases: SelectionCase[] = [
    { label: 'very large is near', pixels: 5000, current: LodLevel.Culled, expected: LodLevel.Near },
    { label: 'exactly the near floor is near', pixels: 200, current: LodLevel.Culled, expected: LodLevel.Near },
    { label: 'just under the near floor is medium', pixels: 199.9, current: LodLevel.Near, expected: LodLevel.Medium },
    { label: 'exactly the medium floor is medium', pixels: 60, current: LodLevel.Culled, expected: LodLevel.Medium },
    { label: 'just under the medium floor is far', pixels: 59.9, current: LodLevel.Medium, expected: LodLevel.Far },
    { label: 'exactly the far floor is far', pixels: 18, current: LodLevel.Culled, expected: LodLevel.Far },
    { label: 'just under the far floor is impostor', pixels: 17.9, current: LodLevel.Far, expected: LodLevel.Impostor },
    { label: 'exactly the impostor floor is impostor', pixels: 2, current: LodLevel.Culled, expected: LodLevel.Impostor },
    { label: 'just under the impostor floor is culled', pixels: 1.99, current: LodLevel.Impostor, expected: LodLevel.Culled },
    { label: 'zero pixels is culled', pixels: 0, current: LodLevel.Near, expected: LodLevel.Culled },
    { label: 'negative pixels is culled', pixels: -50, current: LodLevel.Near, expected: LodLevel.Culled },
    { label: 'NaN is culled rather than pinned', pixels: Number.NaN, current: LodLevel.Near, expected: LodLevel.Culled },
    { label: 'Infinity is near', pixels: Number.POSITIVE_INFINITY, current: LodLevel.Culled, expected: LodLevel.Near },
  ]

  it.each(plainCases)('$label', ({ pixels, current, fraction, expected }) => {
    expect(selectLodLevel(input(pixels, current, fraction ?? 0))).toBe(expected)
  })

  const stickyCases: SelectionCase[] = [
    {
      label: 'a near item holds inside the lower slack band',
      pixels: 190,
      current: LodLevel.Near,
      fraction: 0.15,
      expected: LodLevel.Near,
    },
    {
      label: 'a medium item stays medium inside the same band',
      pixels: 190,
      current: LodLevel.Medium,
      fraction: 0.15,
      expected: LodLevel.Medium,
    },
    {
      label: 'a near item below the lower slack band drops to medium',
      pixels: 169,
      current: LodLevel.Near,
      fraction: 0.15,
      expected: LodLevel.Medium,
    },
    {
      label: 'a medium item above the upper slack band climbs to near',
      pixels: 231,
      current: LodLevel.Medium,
      fraction: 0.15,
      expected: LodLevel.Near,
    },
    {
      label: 'a medium item inside the upper slack band stays medium',
      pixels: 229,
      current: LodLevel.Medium,
      fraction: 0.15,
      expected: LodLevel.Medium,
    },
    {
      label: 'a far item holds across the medium/far band',
      pixels: 65,
      current: LodLevel.Far,
      fraction: 0.15,
      expected: LodLevel.Far,
    },
    {
      label: 'a medium item holds across the same band',
      pixels: 65,
      current: LodLevel.Medium,
      fraction: 0.15,
      expected: LodLevel.Medium,
    },
    {
      label: 'hysteresis cannot hold an item that lost two levels worth of size',
      pixels: 12,
      current: LodLevel.Near,
      fraction: 0.15,
      expected: LodLevel.Impostor,
    },
    {
      label: 'a huge size jump moves several levels in one frame',
      pixels: 900,
      current: LodLevel.Culled,
      fraction: 0.15,
      expected: LodLevel.Near,
    },
    {
      label: 'an invalid current level is treated as culled and can only improve',
      pixels: 210,
      current: 42 as LodLevel,
      fraction: 0.15,
      expected: LodLevel.Medium,
    },
  ]

  it.each(stickyCases)('$label', ({ pixels, current, fraction, expected }) => {
    expect(selectLodLevel(input(pixels, current, fraction ?? 0))).toBe(expected)
  })

  it('never gets coarser as the projected size grows, for every starting level', () => {
    const sizes = [0, 1, 2, 3, 17, 18, 19, 59, 60, 61, 199, 200, 201, 1000]
    const levels = [LodLevel.Near, LodLevel.Medium, LodLevel.Far, LodLevel.Impostor, LodLevel.Culled]
    for (const current of levels) {
      // Level ids run finest (0) to coarsest (4), so growing pixels may never
      // raise the id.
      let previous = Number.POSITIVE_INFINITY
      for (const pixels of sizes) {
        const level = selectLodLevel(input(pixels, current, 0.15))
        expect(level, `current ${current} pixels ${pixels}`).toBeLessThanOrEqual(previous)
        previous = level
      }
    }
  })

  it('agrees with the culling pass about the smallest drawable size', () => {
    const cameras = [{ positionX: 0, positionY: 0, positionZ: 0, fovRadians: FOV_55, viewportHeightPx: 1080 }]
    const radius = 0.05
    const pixelsFor = (centreZ: number) => maxProjectedPixelsAcrossCameras(0, 0, centreZ, radius, cameras)

    // Solve for the distance where a 0.1-unit-diameter sphere projects 2 px.
    const surface = (2 * radius * (1080 * 0.5)) / (LOD_IMPOSTOR_MIN_PIXELS * Math.tan(FOV_55 * 0.5))
    const boundaryZ = -(surface + radius)

    const atBoundary = pixelsFor(boundaryZ)
    expect(atBoundary).toBeCloseTo(LOD_IMPOSTOR_MIN_PIXELS, 6)
    expect(selectLodLevel(input(atBoundary, LodLevel.Impostor, 0))).toBe(LodLevel.Impostor)
    expect(
      screenSpaceShouldCull({
        centreX: 0,
        centreY: 0,
        centreZ: boundaryZ,
        boundingRadius: radius,
        cameras,
        maxDistance: 1000,
        minPixels: LOD_IMPOSTOR_MIN_PIXELS,
        hysteresisFraction: 0,
        currentlyCulled: false,
      }),
    ).toBe(false)

    const justBeyond = pixelsFor(boundaryZ * 1.01)
    expect(justBeyond).toBeLessThan(LOD_IMPOSTOR_MIN_PIXELS)
    expect(selectLodLevel(input(justBeyond, LodLevel.Impostor, 0))).toBe(LodLevel.Culled)
  })

  it('does not mutate the caller input', () => {
    const selection = input(123, LodLevel.Medium, 0.2)
    const snapshot = JSON.stringify(selection)
    selectLodLevel(selection)
    expect(JSON.stringify(selection)).toBe(snapshot)
  })
})

describe('lodBandsWithHysteresis', () => {
  it('narrows the band an item already satisfies and widens the one it does not', () => {
    expect(lodBandsWithHysteresis(200, LodLevel.Near, 0.15)).toBeCloseTo(170, 9)
    expect(lodBandsWithHysteresis(200, LodLevel.Medium, 0.15)).toBeCloseTo(230, 9)
    expect(lodBandsWithHysteresis(60, LodLevel.Far, 0.15)).toBeCloseTo(69, 9)
    expect(lodBandsWithHysteresis(60, LodLevel.Medium, 0.15)).toBeCloseTo(51, 9)
  })

  it('is the plain band without hysteresis', () => {
    for (const band of LOD_BAND_PIXELS) {
      for (const level of [LodLevel.Near, LodLevel.Far, LodLevel.Culled]) {
        expect(lodBandsWithHysteresis(band, level, 0)).toBe(band)
      }
    }
  })

  it('clamps the fraction to [0, 0.9] and guards degenerate bands', () => {
    expect(lodBandsWithHysteresis(200, LodLevel.Near, 5)).toBeCloseTo(20, 9)
    expect(lodBandsWithHysteresis(200, LodLevel.Near, -1)).toBe(200)
    expect(lodBandsWithHysteresis(200, LodLevel.Near, Number.NaN)).toBe(200)
    expect(lodBandsWithHysteresis(0, LodLevel.Near, 0.15)).toBe(0)
    expect(lodBandsWithHysteresis(-5, LodLevel.Culled, 0.15)).toBe(0)
  })

  it('treats a culled item as coarser than every band, so it climbs with slack', () => {
    for (const band of LOD_BAND_PIXELS) {
      expect(lodBandsWithHysteresis(band, LodLevel.Culled, 0.15)).toBeGreaterThan(band)
    }
  })
})

describe('lod transitions under jitter', () => {
  const hysteresis = 0.15

  /** Deterministic LCG, same one `screenSpaceCulling.test.ts` uses for its flicker proof. */
  function projectedPixelsAround(boundary: number, jitter: number): number {
    return boundary * (1 + 0.1 * jitter)
  }

  function simulate(
    boundary: number,
    start: LodLevel,
    fraction: number,
    frames: number,
  ): { transitions: number; framesInStartLevel: number } {
    let seed = 987654321
    let level = start
    let transitions = 0
    let framesInStartLevel = 0
    for (let frame = 0; frame < frames; frame++) {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      const jitter = (seed / 4294967296) * 2 - 1
      const next = selectLodLevel(input(projectedPixelsAround(boundary, jitter), level, fraction))
      if (next !== level) transitions++
      level = next
      if (level === start) framesInStartLevel++
    }
    return { transitions, framesInStartLevel }
  }

  // 400 frames of +-10% jitter around every band, from every plausible level:
  // at most one settling transition, never a second one.
  const bandAndLevels: { boundary: number; start: LodLevel }[] = LOD_BAND_PIXELS.flatMap((boundary) =>
    [LodLevel.Near, LodLevel.Medium, LodLevel.Far, LodLevel.Culled].map((start) => ({ boundary, start })),
  )

  it.each(bandAndLevels)(
    'boundary $boundary from level $start: at most two transitions in 400 frames',
    ({ boundary, start }) => {
      expect(simulate(boundary, start, hysteresis, 400).transitions).toBeLessThanOrEqual(2)
    },
  )

  it('without hysteresis the same jitter flickers repeatedly', () => {
    const withHysteresis = simulate(LOD_NEAR_MIN_PIXELS, LodLevel.Near, hysteresis, 400)
    const withoutHysteresis = simulate(LOD_NEAR_MIN_PIXELS, LodLevel.Near, 0, 400)
    expect(withoutHysteresis.transitions).toBeGreaterThan(20)
    expect(withoutHysteresis.transitions).toBeGreaterThan(withHysteresis.transitions)
  })

  it('keeps a level while the size stays inside its hysteresis band', () => {
    for (const [pixels, start] of [
      [LOD_NEAR_MIN_PIXELS * 1.05, LodLevel.Medium],
      [LOD_NEAR_MIN_PIXELS * 0.95, LodLevel.Near],
      [LOD_MEDIUM_MIN_PIXELS * 0.95, LodLevel.Far],
    ] as [number, LodLevel][]) {
      let level = start
      for (let frame = 0; frame < 400; frame++) {
        level = selectLodLevel(input(pixels, level, 0.5))
      }
      expect(level, `pixels ${pixels} start ${start}`).toBe(start)
    }
  })
})

describe('lodTargetReduction', () => {
  const cases: { level: LodLevel; fraction: number }[] = [
    { level: LodLevel.Near, fraction: LOD_TARGET_REDUCTION_NEAR },
    { level: LodLevel.Medium, fraction: LOD_TARGET_REDUCTION_MEDIUM },
    { level: LodLevel.Far, fraction: LOD_TARGET_REDUCTION_FAR },
    { level: LodLevel.Impostor, fraction: 0 },
    { level: LodLevel.Culled, fraction: 0 },
  ]

  it.each(cases)('level $level keeps fraction $fraction', ({ level, fraction }) => {
    expect(lodTargetReduction(level)).toBe(fraction)
  })

  it('is 1 only for the full-detail level and never increases with distance', () => {
    const fractions = [LodLevel.Near, LodLevel.Medium, LodLevel.Far, LodLevel.Impostor, LodLevel.Culled].map(
      lodTargetReduction,
    )
    expect(fractions[0]).toBe(1)
    for (let i = 1; i < fractions.length; i++) expect(fractions[i]!).toBeLessThanOrEqual(fractions[i - 1]!)
    expect(new Set(fractions).size).toBe(4)
  })
})

describe('shouldUseImpostor', () => {
  const cases: { level: LodLevel; silhouetteMatters: boolean; use: boolean }[] = [
    { level: LodLevel.Impostor, silhouetteMatters: false, use: true },
    { level: LodLevel.Impostor, silhouetteMatters: true, use: false },
    { level: LodLevel.Far, silhouetteMatters: false, use: false },
    { level: LodLevel.Far, silhouetteMatters: true, use: false },
    { level: LodLevel.Near, silhouetteMatters: true, use: false },
    { level: LodLevel.Culled, silhouetteMatters: false, use: false },
    { level: LodLevel.Culled, silhouetteMatters: true, use: false },
  ]

  it.each(cases)('level $level with silhouetteMatters $silhouetteMatters -> $use', ({ level, silhouetteMatters, use }) => {
    expect(shouldUseImpostor(level, silhouetteMatters)).toBe(use)
  })

  it('keeps the far mesh for a silhouette-critical entity at impostor size', () => {
    const level = selectLodLevel(input(10, LodLevel.Far, 0))
    expect(level).toBe(LodLevel.Impostor)
    expect(shouldUseImpostor(level, true)).toBe(false)
    // The caller can therefore still request the far (20%) mesh for that entity.
    expect(lodTargetReduction(LodLevel.Far)).toBe(LOD_TARGET_REDUCTION_FAR)
  })
})
