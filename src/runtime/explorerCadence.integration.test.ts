import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

async function sampleWalk(turn: number, turnUntil = 90, pivotRest: number | null = null) {
  const bytes = readFileSync('public/exampleWorlds/self_hunt_rebuild/assets/explorer.glb')
  const buffer = new ArrayBuffer(bytes.length)
  new Uint8Array(buffer).set(bytes)
  const model = await new GLTFLoader().parseAsync(buffer, '')
  const entity = new THREE.Group()
  model.scene.rotation.y = Math.PI
  entity.add(model.scene)
  registerCharacterClips(entity, model.scene, model.animations)
  const animation = CharacterAnimation.create(entity)!
  const feet = ['L', 'R'].map(side => model.scene.getObjectByName(`Explorer_${side}_Foot`)!)
  const ground = (p: THREE.Vector3) => ({
    point: new THREE.Vector3(p.x, 0, p.z), normal: new THREE.Vector3(0, 1, 0),
  })
  const dt = 1 / 60
  const heights: number[][] = []
  try {
    animation.advance(entity.position, dt, ground)
    for (let frame = 0; frame < 720; frame++) {
      const yaw = frame >= 60 && frame < turnUntil ? turn * 2.4 * dt : 0
      const midpoint = entity.rotation.y + yaw / 2
      if (pivotRest === null || frame >= turnUntil + pivotRest) {
        entity.position.x -= Math.sin(midpoint) * 1.8 * dt
        entity.position.z -= Math.cos(midpoint) * 1.8 * dt
      }
      entity.rotation.y += yaw
      animation.advance(entity.position, dt, ground)
      const soles = feet.map(foot => {
        foot.updateWorldMatrix(true, false)
        return new THREE.Vector3(0, -0.13, 0.042).applyMatrix4(foot.matrixWorld)
      })
      heights.push(soles.map(sole => sole.y))
    }
    return heights
  } finally { animation.dispose() }
}

function peakFrames(heights: number[][], start: number, end: number) {
  const peaks: number[][] = [[], []]
  for (let frame = start + 1; frame < end - 1; frame++) {
    for (let side = 0; side < 2; side++) {
      if (heights[frame]![side]! > 0.075 &&
        heights[frame]![side]! >= heights[frame - 1]![side]! &&
        heights[frame]![side]! > heights[frame + 1]![side]!) peaks[side]!.push(frame)
    }
  }
  // Ignore small local maxima at the contact/swing boundary. Keep the
  // highest peak in each recovery arc.
  for (let side = 0; side < 2; side++) {
    const separated: number[] = []
    for (const frame of peaks[side]!) {
      const last = separated[separated.length - 1]
      if (last !== undefined && frame - last < 20) {
        if (heights[frame]![side]! > heights[last]![side]!) separated[separated.length - 1] = frame
      } else separated.push(frame)
    }
    peaks[side] = separated
  }
  return peaks
}

describe('explorer walking cadence after turning', () => {
  it.each([-1, 1])('keeps steady alternating steps after a turn of direction %s', async turn => {
    const straight = await sampleWalk(0)
    const turned = await sampleWalk(turn)
    const reference = peakFrames(straight, 150, 600)
    const actual = peakFrames(turned, 150, 600)
    const intervals = (frames: number[]) => frames.slice(1).map((frame, i) => frame - frames[i]!)
    const expected = intervals(reference[0]!)
    const measured = intervals(actual[0]!)
    expect(measured.length).toBeGreaterThan(3)
    expect(Math.max(...measured) - Math.min(...measured)).toBeLessThanOrEqual(2)
    expect(Math.abs(measured.reduce((a, b) => a + b, 0) / measured.length -
      expected.reduce((a, b) => a + b, 0) / expected.length)).toBeLessThanOrEqual(1)
  })

  it.each([-1, 1])('keeps walking cadence during a sustained turn of direction %s', async turn => {
    const straight = await sampleWalk(0)
    const turned = await sampleWalk(turn, 600)
    const reference = peakFrames(straight, 210, 590)
    const actual = peakFrames(turned, 210, 590)
    for (let side = 0; side < 2; side++) {
      const intervals = (frames: number[]) => frames.slice(1).map((frame, i) => frame - frames[i]!)
      const expected = intervals(reference[side]!)
      const measured = intervals(actual[side]!)
      expect(measured.length).toBeGreaterThan(1)
      expect(Math.max(...measured) - Math.min(...measured)).toBeLessThanOrEqual(2)
      expect(Math.abs(measured.reduce((a, b) => a + b, 0) / measured.length -
        expected.reduce((a, b) => a + b, 0) / expected.length)).toBeLessThanOrEqual(1)
    }
  })

  it.each([0, 60])('settles after a pivot and resumes walking with a %s-frame pause', async pause => {
    const pivoted = await sampleWalk(1, 120, pause)
    if (pause) {
      // Allow the last pivot swing to land before checking the resting pose.
      for (const heights of pivoted.slice(150, 175)) {
        expect(Math.max(...heights)).toBeLessThan(0.04)
      }
    }
    const actual = peakFrames(pivoted, 420, 700)
    for (let side = 0; side < 2; side++) {
      const intervals = (frames: number[]) => frames.slice(1).map((frame, i) => frame - frames[i]!)
      const measured = intervals(actual[side]!)
      expect(measured.length).toBeGreaterThan(3)
      expect(Math.max(...measured) - Math.min(...measured)).toBeLessThanOrEqual(2)
      expect(Math.abs(measured.reduce((a, b) => a + b, 0) / measured.length - (60 * 1.55 / 1.8))).toBeLessThanOrEqual(1)
    }
  })

})
