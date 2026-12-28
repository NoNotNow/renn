import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

async function sampleRun(direction: number, speedAt = (_frame: number) => 5.04, sampleFrom = 120) {
  const bytes = readFileSync('public/exampleWorlds/self_hunt_rebuild/assets/explorer.glb')
  const buffer = new ArrayBuffer(bytes.length)
  new Uint8Array(buffer).set(bytes)
  const model = await new GLTFLoader().parseAsync(buffer, '')
  const root = new THREE.Group()
  root.add(model.scene)
  registerCharacterClips(root, model.scene, model.animations)
  const animation = CharacterAnimation.create(root)!
  const feet = ['L', 'R'].map(side => model.scene.getObjectByName(`Explorer_${side}_Foot`)!)
  const ground = (p: THREE.Vector3) => ({
    point: new THREE.Vector3(p.x, 0, p.z), normal: new THREE.Vector3(0, 1, 0),
  })
  const samples: THREE.Vector3[][] = []
  try {
    animation.advance(root.position, 1 / 120, ground)
    for (let frame = 0; frame < 600; frame++) {
      root.position.z += direction * speedAt(frame) / 120
      animation.advance(root.position, 1 / 120, ground)
      if (frame < sampleFrom) continue
      samples.push(feet.map(foot => {
        foot.updateWorldMatrix(true, false)
        return new THREE.Vector3(0, -0.13, 0.042).applyMatrix4(foot.matrixWorld)
      }))
    }
    return samples
  } finally { animation.dispose() }
}

describe('explorer running on flat ground', () => {
  it('covers the extra speed with longer strides at a similar cadence', async () => {
    const measure = (samples: THREE.Vector3[][]) => {
      const contacts: number[] = []
      let start = -1
      for (let i = 0; i < samples.length; i++) {
        const grounded = Math.abs(samples[i]![0]!.y) < 0.00001
        if (grounded && start < 0) start = i
        if (!grounded && start >= 0) {
          if (i - start >= 3) contacts.push(Math.floor((start + i - 1) / 2))
          start = -1
        }
      }
      const periods = contacts.slice(1).map((frame, i) => ({
        time: (frame - contacts[i]!) / 120,
        length: Math.abs(samples[frame]![0]!.z - samples[contacts[i]!]![0]!.z),
      }))
      expect(periods.length).toBeGreaterThan(3)
      return {
        time: periods.reduce((sum, p) => sum + p.time, 0) / periods.length,
        length: periods.reduce((sum, p) => sum + p.length, 0) / periods.length,
      }
    }
    const normal = measure(await sampleRun(1, () => 3.6))
    const fast = measure(await sampleRun(1))
    expect(normal.length).toBeCloseTo(2.5, 1)
    expect(fast.length).toBeCloseTo(3.5, 1)
    expect(Math.abs(normal.time - fast.time)).toBeLessThan(0.03)
  })

  it('keeps the feet continuous through acceleration and braking', async () => {
    const samples = await sampleRun(1, frame => Math.min(5.04, frame * 0.0252, (600 - frame) * 0.0504), 0)
    let largestStep = 0
    for (let i = 1; i < samples.length; i++) {
      for (let side = 0; side < 2; side++) {
        const sole = samples[i]![side]!
        expect(sole.toArray().every(Number.isFinite)).toBe(true)
        largestStep = Math.max(largestStep, sole.distanceTo(samples[i - 1]![side]!))
      }
    }
    expect(largestStep).toBeLessThan(0.2)
  })

  it.each([-1, 1])('has flight, planted contacts and a relaxed rhythm in direction %s', async direction => {
    const samples = await sampleRun(direction)
    const flight = samples.filter(feet => feet.every(sole => sole.y > 0.015)).length
    expect(flight / samples.length).toBeGreaterThan(0.08)
    let contacts = 0, slip = 0
    const peaks: number[] = []
    for (let i = 1; i < samples.length - 1; i++) {
      const previous = samples[i - 1]!, current = samples[i]!, next = samples[i + 1]!
      for (let side = 0; side < 2; side++) {
        const a = previous[side]!, b = current[side]!, c = next[side]!
        if (Math.abs(b.y) < 0.00001 && Math.abs(a.y) < 0.00001 && Math.abs(c.y) < 0.00001) {
          contacts++
          const movement = Math.hypot(b.x - a.x, b.z - a.z)
          slip = Math.max(slip, movement)
        }
        if (side === 0 && b.y > 0.1 && b.y >= a.y && b.y > c.y &&
          (peaks.length === 0 || i - peaks[peaks.length - 1]! > 40)) peaks.push(i)
      }
    }
    expect(contacts).toBeGreaterThan(40)
    expect(slip).toBeLessThan(0.004)
    // Four seconds of sampling should contain roughly six full strides.
    expect(peaks.length).toBeGreaterThanOrEqual(5)
    expect(peaks.length).toBeLessThanOrEqual(7)
  })
})
