import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import {
  CINEMATIC_ENTRY_SECONDS,
  CINEMATIC_EXIT_SECONDS,
  CINEMATIC_HOLD_SECONDS,
  cinematicAzimuthFrom,
  cinematicWeight,
  sampleCinematicCamera,
} from '@/runtime/rocketLaunchCamera'

const PAD: [number, number, number] = [20, 2.35, 411]

describe('launch camera weight', () => {
  it('is zero before ignition and eases in', () => {
    expect(cinematicWeight(0)).toBe(0)
    expect(cinematicWeight(-1)).toBe(0)
    expect(cinematicWeight(CINEMATIC_ENTRY_SECONDS / 2)).toBeGreaterThan(0)
    expect(cinematicWeight(CINEMATIC_ENTRY_SECONDS / 2)).toBeLessThan(1)
    expect(cinematicWeight(CINEMATIC_ENTRY_SECONDS)).toBeCloseTo(1, 6)
  })

  it('holds at full for the shot and eases out to zero', () => {
    expect(cinematicWeight(3)).toBe(1)
    expect(cinematicWeight(8)).toBe(1)
    const exiting = CINEMATIC_HOLD_SECONDS - CINEMATIC_EXIT_SECONDS / 2
    expect(cinematicWeight(exiting)).toBeGreaterThan(0)
    expect(cinematicWeight(exiting)).toBeLessThan(1)
    expect(cinematicWeight(CINEMATIC_HOLD_SECONDS)).toBe(0)
  })

  it('shortens with an earlier release, keeping the entry ramp intact', () => {
    expect(cinematicWeight(1.5, 4)).toBe(1)
    expect(cinematicWeight(4, 4)).toBe(0)
    expect(cinematicWeight(2.5, 4)).toBeGreaterThan(0)
    expect(cinematicWeight(2.5, 4)).toBeLessThan(1)
    expect(cinematicWeight(CINEMATIC_ENTRY_SECONDS / 2, 4)).toBeGreaterThan(0)
  })
})

describe('sampleCinematicCamera', () => {
  it('frames the whole rocket from the side at ignition', () => {
    const frame = sampleCinematicCamera({
      time: 0,
      pad: PAD,
      height: 0,
      vehicleHeight: 65,
      azimuth: Math.PI / 2,
    })
    expect(frame.position[0]).toBeCloseTo(PAD[0], 6)
    expect(frame.position[2]).toBeGreaterThan(PAD[2] + 60)
    expect(frame.position[1]).toBeGreaterThan(PAD[1])
    // Pivot sits on the rocket's middle, not at the pad.
    expect(frame.target[1]).toBeGreaterThan(PAD[1] + 25)
  })

  it('pulls back and rises as the vehicle climbs, so it shrinks in frame', () => {
    const low = sampleCinematicCamera({ time: 3, pad: PAD, height: 5, vehicleHeight: 65, azimuth: 0 })
    const mid = sampleCinematicCamera({ time: 6, pad: PAD, height: 120, vehicleHeight: 65, azimuth: 0 })
    const high = sampleCinematicCamera({ time: 10, pad: PAD, height: 600, vehicleHeight: 65, azimuth: 0 })
    const radius = (frame: typeof low) => Math.hypot(frame.position[0] - PAD[0], frame.position[2] - PAD[2])
    expect(radius(mid)).toBeGreaterThan(radius(low))
    expect(radius(high)).toBeGreaterThan(radius(mid))
    expect(low.position[1]).toBeLessThan(mid.position[1])
    expect(mid.position[1]).toBeLessThan(high.position[1])

    // The vehicle occupies a smaller share of the frame the higher it goes.
    const angularSize = (frame: typeof low) => 65 / Math.hypot(radius(frame), frame.position[1] - frame.target[1])
    expect(angularSize(high)).toBeLessThan(angularSize(low) / 3)
  })

  it('keeps the pivot on the climbing vehicle', () => {
    for (const height of [0, 40, 300, 900]) {
      const frame = sampleCinematicCamera({ time: 4, pad: PAD, height, vehicleHeight: 65, azimuth: 0 })
      expect(frame.target[1]).toBeCloseTo(PAD[1] + height + 65 * 0.45, 6)
    }
  })

  it('drifts the azimuth slowly so the shot is not a tripod', () => {
    const start = sampleCinematicCamera({ time: 0, pad: PAD, height: 0, vehicleHeight: 65, azimuth: 0 })
    const later = sampleCinematicCamera({ time: 10, pad: PAD, height: 0, vehicleHeight: 65, azimuth: 0 })
    expect(start.azimuth).toBe(0)
    expect(later.azimuth).toBeGreaterThan(0)
    expect(later.azimuth).toBeLessThan(0.5)
  })

  it('is deterministic and tolerates nonsense input', () => {
    const input = { time: 4.2, pad: PAD, height: 80, vehicleHeight: 65, azimuth: 1.1 }
    expect(sampleCinematicCamera(input)).toEqual(sampleCinematicCamera(input))
    const broken = sampleCinematicCamera({
      time: Number.NaN,
      pad: PAD,
      height: Number.NaN,
      vehicleHeight: Number.NaN,
      azimuth: Number.NaN,
    })
    for (const axis of [...broken.position, ...broken.target]) expect(Number.isFinite(axis)).toBe(true)
  })
})

describe('cinematicAzimuthFrom', () => {
  it('shoots from the side the player is already looking from', () => {
    expect(cinematicAzimuthFrom({ x: 0, z: 0 }, [100, 0, 0])).toBeCloseTo(Math.PI, 6)
    expect(cinematicAzimuthFrom({ x: 0, z: 100 }, [0, 0, 0])).toBeCloseTo(Math.PI / 2, 6)
  })

  it('falls back to a fixed three-quarter view when the camera is on the pad', () => {
    expect(cinematicAzimuthFrom({ x: PAD[0], z: PAD[2] }, PAD, 0.9)).toBe(0.9)
    expect(
      cinematicAzimuthFrom({ x: Number.NaN, z: PAD[2] }, PAD, 0.9),
    ).toBe(0.9)
  })
})

describe('framing', () => {
  /** Project a world point into normalised device coordinates for the sampled shot. */
  function project(frame: ReturnType<typeof sampleCinematicCamera>, point: [number, number, number]) {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 8000)
    camera.position.set(frame.position[0], frame.position[1], frame.position[2])
    camera.lookAt(frame.target[0], frame.target[1], frame.target[2])
    camera.updateMatrixWorld(true)
    return new THREE.Vector3(point[0], point[1], point[2]).project(camera)
  }

  it('keeps the whole rocket on screen at ignition', () => {
    const frame = sampleCinematicCamera({ time: 0.5, pad: PAD, height: 0, vehicleHeight: 65, azimuth: 0.9 })
    const base = project(frame, [PAD[0], PAD[1], PAD[2]])
    const top = project(frame, [PAD[0], PAD[1] + 65, PAD[2]])
    for (const ndc of [base, top]) {
      expect(Math.abs(ndc.x)).toBeLessThan(1)
      expect(Math.abs(ndc.y)).toBeLessThan(1)
      expect(ndc.z).toBeLessThan(1)
    }
    // Base below top on screen, both within the vertical frame.
    expect(base.y).toBeLessThan(top.y)
    expect(top.y - base.y).toBeGreaterThan(0.5)
  })

  it('follows the vehicle up without letting it leave the frame', () => {
    for (const height of [0, 50, 200, 600, 1400]) {
      const frame = sampleCinematicCamera({
        time: 1 + height / 100,
        pad: PAD,
        height,
        vehicleHeight: 65,
        azimuth: 0.9,
      })
      const middle = project(frame, [PAD[0], PAD[1] + height + 32, PAD[2]])
      expect(Math.abs(middle.x)).toBeLessThan(0.5)
      expect(Math.abs(middle.y)).toBeLessThan(0.5)
      expect(middle.z).toBeLessThan(1)
    }
  })

  it('lets the rocket shrink as it climbs, so it can disappear', () => {
    const size = (height: number) => {
      const frame = sampleCinematicCamera({ time: 1 + height / 60, pad: PAD, height, vehicleHeight: 65, azimuth: 0.9 })
      const base = project(frame, [PAD[0], PAD[1] + height, PAD[2]])
      const top = project(frame, [PAD[0], PAD[1] + height + 65, PAD[2]])
      return Math.abs(top.y - base.y)
    }
    const near = size(0)
    const mid = size(300)
    const far = size(1500)
    expect(mid).toBeLessThan(near)
    expect(far).toBeLessThan(mid / 2)
  })
})
