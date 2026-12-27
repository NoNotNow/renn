import { describe, it, expect } from 'vitest'
import {
  maxProjectedPixelsAcrossCameras,
  minPixelsForLegacyRatio,
  minProjectedPixelsAcrossCameras,
  projectedPixelsForWorldSize,
  screenSpaceShouldCull,
  surfaceDistanceFromCamera,
  type CullingCamera,
  type ScalarSink,
  type ScreenSpaceCullingInput,
} from './screenSpaceCulling'

const FOV_55 = (55 * Math.PI) / 180
const FOV_90 = (90 * Math.PI) / 180
const FOV_120 = (120 * Math.PI) / 180

function cam(
  positionX: number,
  positionY: number,
  positionZ: number,
  fovRadians: number,
  viewportHeightPx: number,
): CullingCamera {
  return { positionX, positionY, positionZ, fovRadians, viewportHeightPx }
}

/** Inverse of `projectedPixelsForWorldSize`, expressed as a centre distance. */
function centreDistanceForPixels(
  targetPx: number,
  radius: number,
  viewportHeightPx: number,
  fovRadians: number,
): number {
  const surface = (2 * radius * (viewportHeightPx * 0.5)) / (targetPx * Math.tan(fovRadians * 0.5))
  return surface + radius
}

interface CullCase {
  label: string
  centre: [number, number, number]
  radius: number
  cameras: CullingCamera[]
  maxDistance: number
  minPixels: number
  hysteresis: number
  currentlyCulled: boolean
  culled: boolean
}

function cullInput(c: CullCase): ScreenSpaceCullingInput {
  return {
    centreX: c.centre[0],
    centreY: c.centre[1],
    centreZ: c.centre[2],
    boundingRadius: c.radius,
    cameras: c.cameras,
    maxDistance: c.maxDistance,
    minPixels: c.minPixels,
    hysteresisFraction: c.hysteresis,
    currentlyCulled: c.currentlyCulled,
  }
}

const MAIN = cam(0, 0, 0, FOV_55, 1080)

describe('camera distance limits', () => {
  const rear: CullingCamera = { ...cam(100, 0, 0, FOV_55, 30), maxDistance: 50 }

  it('does not retain distant objects for a limited rear camera', () => {
    const main = cam(0, 0, 0, FOV_55, 1)
    const input: ScreenSpaceCullingInput = {
      centreX: 160, centreY: 0, centreZ: 0, boundingRadius: 1,
      cameras: [main, rear], maxDistance: 1000, minPixels: 1,
      hysteresisFraction: 0, currentlyCulled: false,
    }
    expect(screenSpaceShouldCull(input)).toBe(true)
    expect(maxProjectedPixelsAcrossCameras(160, 0, 0, 1, [rear])).toBe(0)
    expect(screenSpaceShouldCull({ ...input, centreX: 120 })).toBe(false)
  })

  it('keeps objects visible to the main camera beyond the rear limit', () => {
    expect(maxProjectedPixelsAcrossCameras(160, 0, 0, 1, [MAIN, rear]))
      .toBe(maxProjectedPixelsAcrossCameras(160, 0, 0, 1, [MAIN]))
  })
})

describe('projectedPixelsForWorldSize', () => {
  const cases: { label: string; args: [number, number, number, number]; px: number }[] = [
    { label: 'fov 90 keeps the tangent at 1', args: [1, 10, 1080, FOV_90], px: 54 },
    { label: 'halving the viewport halves the pixels', args: [1, 10, 540, FOV_90], px: 27 },
    { label: 'doubling the world size doubles the pixels', args: [2, 10, 1080, FOV_90], px: 108 },
    { label: 'doubling the distance halves the pixels', args: [1, 20, 1080, FOV_90], px: 27 },
    { label: '1080 px at fov 55', args: [1, 10, 1080, FOV_55], px: (1 * 540) / (10 * Math.tan(FOV_55 / 2)) },
  ]

  it.each(cases)('$label', ({ args, px }) => {
    expect(projectedPixelsForWorldSize(...args)).toBeCloseTo(px, 9)
  })

  it('wide fov projects fewer pixels than narrow fov', () => {
    const table = [20, 55, 90, 120].map((deg) => (deg * Math.PI) / 180)
    const px = table.map((fov) => projectedPixelsForWorldSize(1, 10, 1080, fov))
    for (let i = 1; i < px.length; i++) expect(px[i]).toBeLessThan(px[i - 1])
  })

  it('is linear in viewport height', () => {
    const base = projectedPixelsForWorldSize(1.5, 7, 1080, FOV_55)
    expect(projectedPixelsForWorldSize(1.5, 7, 2160, FOV_55)).toBeCloseTo(base * 2, 9)
    expect(projectedPixelsForWorldSize(1.5, 7, 720, FOV_55)).toBeCloseTo(base * (720 / 1080), 9)
  })

  it('guards degenerate inputs without NaN or Infinity', () => {
    const guards: [number, number, number, number][] = [
      [0, 10, 1080, FOV_55],
      [-1, 10, 1080, FOV_55],
      [1, 0, 1080, FOV_55],
      [1, -5, 1080, FOV_55],
      [1, 10, 0, FOV_55],
      [1, 10, -1080, FOV_55],
      [1, 10, 1080, 0],
      [1, 10, 1080, Number.NaN],
      [1, 10, 1080, Math.PI],
      [Number.NaN, Number.NaN, Number.NaN, Number.NaN],
    ]
    for (const args of guards) {
      const px = projectedPixelsForWorldSize(...args)
      expect(Number.isFinite(px), `args ${args.join(',')}`).toBe(true)
      expect(px).toBeGreaterThanOrEqual(0)
    }
    expect(projectedPixelsForWorldSize(0, 10, 1080, FOV_55)).toBe(0)
    expect(projectedPixelsForWorldSize(1, 10, 0, FOV_55)).toBe(0)
  })
})

describe('surfaceDistanceFromCamera', () => {
  const origin = { x: 0, y: 0, z: 0 }
  const cases: { label: string; centre: { x: number; y: number; z: number }; radius: number; out: number }[] = [
    { label: 'subtracts the radius along the axis', centre: { x: 0, y: 0, z: 10 }, radius: 1, out: 9 },
    { label: 'touching the camera reads 0', centre: { x: 0, y: 0, z: 10 }, radius: 10, out: 0 },
    { label: 'engulfing the camera clamps at 0', centre: { x: 0, y: 0, z: 10 }, radius: 50, out: 0 },
    { label: 'zero radius is the centre distance', centre: { x: 0, y: 0, z: 10 }, radius: 0, out: 10 },
    { label: 'negative radius is ignored', centre: { x: 0, y: 0, z: 10 }, radius: -5, out: 10 },
    { label: 'off-axis centre', centre: { x: 3, y: 4, z: 0 }, radius: 0.5, out: 4.5 },
    { label: 'camera not at the origin', centre: { x: 1, y: 2, z: 3 }, radius: 0.25, out: Math.sqrt(14) - 0.25 },
  ]

  it.each(cases)('$label', ({ centre, radius, out }) => {
    expect(surfaceDistanceFromCamera(centre, origin, radius)).toBeCloseTo(out, 9)
  })

  it('never returns NaN or a negative value', () => {
    const bad = surfaceDistanceFromCamera({ x: Number.NaN, y: 0, z: 0 }, origin, 1)
    expect(Number.isFinite(bad)).toBe(true)
    expect(bad).toBe(0)
  })
})

describe('minProjectedPixelsAcrossCameras', () => {
  it('takes the minimum over cameras and fills a caller-owned sink', () => {
    const cameras = [MAIN, cam(0, 0, -49, FOV_55, 1080), cam(0, 0, -200, FOV_55, 540)]
    const out: ScalarSink = { value: -1 }
    const min = minProjectedPixelsAcrossCameras(0, 0, -60, 0.5, cameras, out)

    const expected = cameras.map((c) =>
      projectedPixelsForWorldSize(
        1,
        surfaceDistanceFromCamera({ x: 0, y: 0, z: -60 }, { x: c.positionX, y: c.positionY, z: c.positionZ }, 0.5),
        c.viewportHeightPx,
        c.fovRadians,
      ),
    )
    expect(min).toBeCloseTo(Math.min(...expected), 9)
    expect(out.value).toBe(min)
  })

  it('diverges from the maximum when cameras disagree, and culling follows the maximum', () => {
    const cameras = [MAIN, cam(0, 0, -88, FOV_55, 1080)]
    const min = minProjectedPixelsAcrossCameras(0, 0, -90, 0.05, cameras)
    const max = maxProjectedPixelsAcrossCameras(0, 0, -90, 0.05, cameras)
    expect(min).toBeLessThan(2)
    expect(max).toBeGreaterThan(50)
    // The nearby camera shows the item, so it must survive even though the far one does not.
    expect(
      screenSpaceShouldCull(
        cullInput({
          label: 'diverge',
          centre: [0, 0, -90],
          radius: 0.05,
          cameras,
          maxDistance: 1000,
          minPixels: 2,
          hysteresis: 0,
          currentlyCulled: false,
          culled: false,
        }),
      ),
    ).toBe(false)
  })

  it('returns 0 for no cameras', () => {
    expect(minProjectedPixelsAcrossCameras(0, 0, 0, 1, [])).toBe(0)
  })

  it('stays finite for zero radius and zero viewport', () => {
    const cameras = [cam(0, 0, 0, FOV_55, 0), cam(0, 0, 0, FOV_55, 1080)]
    const zeroRadius = minProjectedPixelsAcrossCameras(0, 0, -10, 0, cameras)
    expect(Number.isFinite(zeroRadius)).toBe(true)
    expect(zeroRadius).toBe(0)

    const zeroViewport = minProjectedPixelsAcrossCameras(0, 0, -10, 1, [cam(0, 0, 0, FOV_55, 0)])
    expect(Number.isFinite(zeroViewport)).toBe(true)
    expect(zeroViewport).toBe(0)
  })

  it('grows monotonically with bounding radius', () => {
    let previous = -1
    for (const radius of [0, 0.01, 0.1, 1, 10, 100]) {
      const px = minProjectedPixelsAcrossCameras(0, 0, -50, radius, [MAIN])
      expect(px).toBeGreaterThanOrEqual(previous)
      previous = px
    }
  })
})

describe('screenSpaceShouldCull', () => {
  const cases: CullCase[] = [
    {
      label: 'large object whose centre is 3x maxDistance away but which surrounds the camera is kept',
      centre: [300, 0, 0],
      radius: 400,
      cameras: [MAIN],
      maxDistance: 100,
      minPixels: 2,
      hysteresis: 0,
      currentlyCulled: false,
      culled: false,
    },
    {
      label: 'large object past maxDistance whose surface is still inside the cap is kept',
      centre: [300, 0, 0],
      radius: 250,
      cameras: [MAIN],
      maxDistance: 100,
      minPixels: 2,
      hysteresis: 0,
      currentlyCulled: false,
      culled: false,
    },
    {
      label: 'small object inside maxDistance but sub-pixel is culled',
      centre: [0, 0, -90],
      radius: 0.01,
      cameras: [MAIN],
      maxDistance: 100,
      minPixels: 2,
      hysteresis: 0,
      currentlyCulled: false,
      culled: true,
    },
    {
      label: 'object inside maxDistance and clearly visible is kept',
      centre: [0, 0, -10],
      radius: 0.5,
      cameras: [MAIN],
      maxDistance: 100,
      minPixels: 2,
      hysteresis: 0,
      currentlyCulled: false,
      culled: false,
    },
    {
      label: 'hard cap wins even when the wide fov projects enough pixels',
      centre: [0, 0, -150],
      radius: 2,
      cameras: [cam(0, 0, 0, FOV_120, 1080)],
      maxDistance: 100,
      minPixels: 2,
      hysteresis: 0,
      currentlyCulled: false,
      culled: true,
    },
    {
      label: 'no cameras means keep',
      centre: [0, 0, -10000],
      radius: 0.001,
      cameras: [],
      maxDistance: 100,
      minPixels: 2,
      hysteresis: 0,
      currentlyCulled: false,
      culled: false,
    },
    {
      label: 'zero radius object is sub-pixel and culled',
      centre: [0, 0, -10],
      radius: 0,
      cameras: [MAIN],
      maxDistance: 100,
      minPixels: 2,
      hysteresis: 0,
      currentlyCulled: false,
      culled: true,
    },
    {
      label: 'zero viewport projects nothing and culls',
      centre: [0, 0, -10],
      radius: 1,
      cameras: [cam(0, 0, 0, FOV_55, 0)],
      maxDistance: 100,
      minPixels: 2,
      hysteresis: 0,
      currentlyCulled: false,
      culled: true,
    },
    {
      label: 'sub-pixel for the main camera but visible to a second camera is kept',
      centre: [0, 0, -90],
      radius: 0.05,
      cameras: [MAIN, cam(0, 0, -90 + 2, FOV_55, 1080)],
      maxDistance: 1000,
      minPixels: 2,
      hysteresis: 0,
      currentlyCulled: false,
      culled: false,
    },
    {
      label: 'sub-pixel on every camera is culled',
      centre: [0, 0, -90],
      radius: 0.01,
      cameras: [MAIN, cam(0, 0, -90 + 50, FOV_55, 1080)],
      maxDistance: 1000,
      minPixels: 2,
      hysteresis: 0,
      currentlyCulled: false,
      culled: true,
    },
    {
      label: 'minPixels of zero disables the size rule',
      centre: [0, 0, -90],
      radius: 0.0001,
      cameras: [MAIN],
      maxDistance: 100,
      minPixels: 0,
      hysteresis: 0,
      currentlyCulled: false,
      culled: false,
    },
    {
      label: 'hysteresis keeps an already culled item culled inside the upper band',
      centre: [0, 0, -centreDistanceForPixels(2.1, 0.05, 1080, FOV_55)],
      radius: 0.05,
      cameras: [MAIN],
      maxDistance: 1000,
      minPixels: 2,
      hysteresis: 0.15,
      currentlyCulled: true,
      culled: true,
    },
    {
      label: 'the same item is visible when it was already visible',
      centre: [0, 0, -centreDistanceForPixels(2.1, 0.05, 1080, FOV_55)],
      radius: 0.05,
      cameras: [MAIN],
      maxDistance: 1000,
      minPixels: 2,
      hysteresis: 0.15,
      currentlyCulled: false,
      culled: false,
    },
    {
      label: 'an already culled item above the upper band becomes visible',
      centre: [0, 0, -centreDistanceForPixels(2.5, 0.05, 1080, FOV_55)],
      radius: 0.05,
      cameras: [MAIN],
      maxDistance: 1000,
      minPixels: 2,
      hysteresis: 0.15,
      currentlyCulled: true,
      culled: false,
    },
    {
      label: 'an already visible item below the lower band is culled',
      centre: [0, 0, -centreDistanceForPixels(1.6, 0.05, 1080, FOV_55)],
      radius: 0.05,
      cameras: [MAIN],
      maxDistance: 1000,
      minPixels: 2,
      hysteresis: 0.15,
      currentlyCulled: false,
      culled: true,
    },
  ]

  it.each(cases)('$label', (c) => {
    expect(screenSpaceShouldCull(cullInput(c))).toBe(c.culled)
  })

  it('matches the exposed max-projected helper with the matching threshold', () => {
    for (const c of cases) {
      const max = maxProjectedPixelsAcrossCameras(
        c.centre[0],
        c.centre[1],
        c.centre[2],
        c.radius,
        c.cameras,
      )
      const threshold = c.currentlyCulled ? c.minPixels * (1 + c.hysteresis) : c.minPixels * (1 - c.hysteresis)
      const bySize = c.minPixels > 0 && max < threshold
      const capped =
        c.cameras.length > 0 &&
        c.radius <= Math.hypot(...c.centre) &&
        Math.hypot(...c.centre) - c.radius > c.maxDistance
      expect(screenSpaceShouldCull(cullInput(c)), c.label).toBe(c.cameras.length > 0 && (capped || bySize))
    }
  })

  it('never culls when it would divide by a zero-height viewport without a camera', () => {
    const input = cullInput({
      label: 'guard',
      centre: [0, 0, 0],
      radius: 0,
      cameras: [],
      maxDistance: 0,
      minPixels: 100,
      hysteresis: 0.5,
      currentlyCulled: true,
      culled: false,
    })
    expect(screenSpaceShouldCull(input)).toBe(false)
  })

  it('does not mutate the caller input', () => {
    const input = cullInput(cases[2])
    const snapshot = JSON.stringify(input)
    screenSpaceShouldCull(input)
    expect(JSON.stringify(input)).toBe(snapshot)
  })

  it('bigger world size never increases culling', () => {
    const sizes = [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5, 25, 100, 400]
    const distances = [0.5, 5, 40, 99, 150, 400]
    for (const distance of distances) {
      let seenVisible = false
      for (const size of sizes) {
        const culled = screenSpaceShouldCull(
          cullInput({
            label: 'mono',
            centre: [0, 0, -distance],
            radius: size,
            cameras: [MAIN],
            maxDistance: 100,
            minPixels: 2,
            hysteresis: 0,
            currentlyCulled: false,
            culled: false,
          }),
        )
        if (!culled) seenVisible = true
        expect(seenVisible && culled, `distance ${distance} size ${size}`).toBe(false)
      }
    }
  })
})

describe('hysteresis under jitter', () => {
  const radius = 0.05
  const minPixels = 2
  const hysteresis = 0.15
  const thresholdDistance = centreDistanceForPixels(minPixels, radius, 1080, FOV_55)

  function simulate(fraction: number, frames: number): { flips: number; culledFrames: number } {
    let seed = 987654321
    let culled = false
    let flips = 0
    let culledFrames = 0
    for (let frame = 0; frame < frames; frame++) {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      const jitter = (seed / 4294967296) * 2 - 1
      const distance = thresholdDistance * (1 + 0.1 * jitter)
      const next = screenSpaceShouldCull(
        cullInput({
          label: 'jitter',
          centre: [0, 0, -distance],
          radius,
          cameras: [MAIN],
          maxDistance: 1000,
          minPixels,
          hysteresis: fraction,
          currentlyCulled: culled,
          culled: false,
        }),
      )
      if (next !== culled) flips++
      culled = next
      if (culled) culledFrames++
    }
    return { flips, culledFrames }
  }

  it('flips at most twice over 400 frames of jitter around the threshold', () => {
    const result = simulate(hysteresis, 400)
    expect(result.flips).toBeLessThanOrEqual(2)
  })

  it('without hysteresis the same jitter flickers repeatedly', () => {
    const withHysteresis = simulate(hysteresis, 400)
    const withoutHysteresis = simulate(0, 400)
    expect(withoutHysteresis.flips).toBeGreaterThan(20)
    expect(withoutHysteresis.flips).toBeGreaterThan(withHysteresis.flips)
  })

  it('keeps a culled item culled while it stays inside the band', () => {
    const distance = centreDistanceForPixels(minPixels * 1.05, radius, 1080, FOV_55)
    let culled = true
    for (let frame = 0; frame < 400; frame++) {
      culled = screenSpaceShouldCull(
        cullInput({
          label: 'band',
          centre: [0, 0, -distance],
          radius,
          cameras: [MAIN],
          maxDistance: 1000,
          minPixels,
          hysteresis: 0.5,
          currentlyCulled: culled,
          culled: false,
        }),
      )
    }
    expect(culled).toBe(true)
  })
})

describe('minPixelsForLegacyRatio', () => {
  it('reproduces the legacy ratio boundary distance', () => {
    const ratio = 0.02
    const px = minPixelsForLegacyRatio(ratio, 1080, FOV_55)
    expect(px).toBeGreaterThan(0)
    // Legacy: culled when worldSize / distance < ratio, so the boundary sits at worldSize / ratio.
    const worldSize = 1
    const boundaryDistance = worldSize / ratio
    expect(projectedPixelsForWorldSize(worldSize, boundaryDistance, 1080, FOV_55)).toBeCloseTo(px, 9)
  })

  it('is linear in the ratio and in the viewport height', () => {
    const base = minPixelsForLegacyRatio(0.02, 1080, FOV_55)
    expect(minPixelsForLegacyRatio(0.04, 1080, FOV_55)).toBeCloseTo(base * 2, 9)
    expect(minPixelsForLegacyRatio(0.02, 540, FOV_55)).toBeCloseTo(base * 0.5, 9)
  })

  it('guards degenerate settings', () => {
    expect(minPixelsForLegacyRatio(0, 1080, FOV_55)).toBe(0)
    expect(minPixelsForLegacyRatio(-0.02, 1080, FOV_55)).toBe(0)
    expect(minPixelsForLegacyRatio(0.02, 0, FOV_55)).toBe(0)
    const degenerateFov = minPixelsForLegacyRatio(0.02, 1080, 0)
    expect(Number.isFinite(degenerateFov)).toBe(true)
    expect(degenerateFov).toBeGreaterThan(0)
  })
})

describe('defaults in real numbers', () => {
  it('reports what minSizeDistanceRatio 0.02 costs at fov 55 and 1080 px', () => {
    const legacyPixels = minPixelsForLegacyRatio(0.02, 1080, FOV_55)
    const legacyCutDistance = 1 / 0.02
    const sanePixels = 2
    const saneCutDistanceForUnit = projectedPixelsForWorldSize(1, 1, 1080, FOV_55) / sanePixels
    const saneRatio = sanePixels / projectedPixelsForWorldSize(1, 1, 1080, FOV_55)
    const legacyPixelsAt1080Half = minPixelsForLegacyRatio(0.02, 540, FOV_55)

    console.log(
      [
        '',
        'screen-space defaults (fov 55 deg, 1080 px viewport height)',
        `  legacy minSizeDistanceRatio 0.02  -> ${legacyPixels.toFixed(2)} px  (culls a 1-unit object at ${legacyCutDistance} units)`,
        `  legacy ratio at 540 px viewport   -> ${legacyPixelsAt1080Half.toFixed(2)} px`,
        `  replacement minPixels 2           -> ${sanePixels} px (keeps a 1-unit object out to ${saneCutDistanceForUnit.toFixed(2)} units)`,
        `  replacement minPixels 2 as ratio  -> ${saneRatio.toFixed(5)}`,
        `  pixels of a 1-unit object at 100 units -> ${projectedPixelsForWorldSize(1, 100, 1080, FOV_55).toFixed(2)} px`,
        '',
      ].join('\n'),
    )

    expect(legacyPixels).toBeCloseTo(20.75, 1)
    expect(legacyPixels).toBeGreaterThan(sanePixels)
  })
})
