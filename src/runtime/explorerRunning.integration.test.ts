import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { heelPivot, toePivot } from './explorerFootRoll.mjs'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

type FootSample = {
  point: THREE.Vector3; pivot: string; heel: THREE.Vector3; toe: THREE.Vector3
  pitch: number; toeBend: number; toePitch: number; ankleAhead: number; torsoLean: number; thighAngle: number
}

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
  const spine = model.scene.getObjectByName('Explorer_Spine')!
  const thighs = ['L', 'R'].map(side => model.scene.getObjectByName(`Explorer_${side}_Thigh`)!)
  const shins = ['L', 'R'].map(side => model.scene.getObjectByName(`Explorer_${side}_Shin`)!)
  const toes = ['L', 'R'].map(side => model.scene.getObjectByName(`Explorer_${side}_Toe`)!)
  const ground = (p: THREE.Vector3) => ({
    point: new THREE.Vector3(p.x, 0, p.z), normal: new THREE.Vector3(0, 1, 0),
  })
  const samples: FootSample[][] = []
  try {
    animation.advance(root.position, 1 / 120, ground)
    for (let frame = 0; frame < 600; frame++) {
      root.position.z += direction * speedAt(frame) / 120
      animation.advance(root.position, 1 / 120, ground)
      if (frame < sampleFrom) continue
      spine.updateWorldMatrix(true, false)
      const torsoLean = new THREE.Vector3(0, 1, 0).transformDirection(spine.matrixWorld).z
      samples.push(feet.map((foot, side) => {
        foot.updateWorldMatrix(true, false)
        const forward = new THREE.Vector3(0, 0, 1).transformDirection(foot.matrixWorld)
        const pivot = forward.y < 0 ? 'toe' : 'heel'
        const heel = new THREE.Vector3().fromArray(heelPivot).applyMatrix4(foot.matrixWorld)
        const toe = new THREE.Vector3().fromArray(toePivot).applyMatrix4(foot.matrixWorld)
        const toeBone = toes[side]!
        toeBone.updateWorldMatrix(true, false)
        const toeForward = new THREE.Vector3(0, 0, 1).transformDirection(toeBone.matrixWorld)
        const ankle = foot.getWorldPosition(new THREE.Vector3())
        const thighDirection = shins[side]!.getWorldPosition(new THREE.Vector3())
          .sub(thighs[side]!.getWorldPosition(new THREE.Vector3()))
        const thighAngle = Math.atan2(thighDirection.z, -thighDirection.y)
        const toeBend = new THREE.Euler().setFromQuaternion(toeBone.quaternion).x
        return { point: pivot === 'toe' ? toe : heel, pivot, heel, toe,
          pitch: -Math.asin(THREE.MathUtils.clamp(forward.y, -1, 1)), toeBend,
          toePitch: -Math.asin(THREE.MathUtils.clamp(toeForward.y, -1, 1)), ankleAhead: ankle.z - root.position.z, torsoLean, thighAngle }
      }))
    }
    return samples
  } finally { animation.dispose() }
}

describe('explorer running on flat ground', () => {
  it('covers the extra speed with longer strides at a similar cadence', async () => {
    const measure = (samples: FootSample[][]) => {
      const contacts: number[] = []
      let start = -1
      for (let i = 0; i < samples.length; i++) {
        const grounded = Math.abs(samples[i]![0]!.point.y) < 0.00001
        if (grounded && start < 0) start = i
        if (!grounded && start >= 0) {
          if (i - start >= 3) contacts.push(Math.floor((start + i - 1) / 2))
          start = -1
        }
      }
      const periods = contacts.slice(1).map((frame, i) => ({
        time: (frame - contacts[i]!) / 120,
        length: Math.abs(samples[frame]![0]!.point.z - samples[contacts[i]!]![0]!.point.z),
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

  it('pushes off the rear foot through the toes and lengthens flight at speed', async () => {
    const normal = await sampleRun(1, () => 3.6)
    const fast = await sampleRun(1)
    const flight = (samples: FootSample[][]) =>
      samples.filter(feet => feet.every(foot => foot.point.y > 0.015)).length / samples.length
    expect(flight(fast)).toBeGreaterThan(flight(normal) + 0.025)
    const forwardReach = (samples: FootSample[][]) => Math.max(...samples.flat().map(foot => foot.ankleAhead))
    expect(forwardReach(fast)).toBeLessThan(0.65)
    const rearReach = (samples: FootSample[][]) => Math.min(...samples.flat().map(foot => foot.ankleAhead))
    expect(rearReach(fast)).toBeLessThan(rearReach(normal) - 0.025)
    expect(Math.max(...fast.flat().map(foot => foot.thighAngle))).toBeLessThan(1.55)
    expect(Math.min(...fast.flat().map(foot => foot.thighAngle))).toBeLessThan(-0.75)
    expect(fast.every(feet => feet[0]!.torsoLean > 0.08 && feet[0]!.torsoLean < 0.3)).toBe(true)
    const push = fast.flat().filter(foot => foot.pitch > 0.65 && foot.toeBend < -0.5 &&
      foot.ankleAhead < -0.12 && Math.abs(foot.toe.y) < 0.00001)
    expect(push.length).toBeGreaterThan(15)
    expect(Math.min(...push.map(foot => foot.thighAngle))).toBeLessThan(-0.3)
    expect(Math.min(...fast.flat().map(foot => foot.point.y))).toBeGreaterThan(-0.015)
    expect(push.filter(foot => Math.abs(foot.toePitch) < 0.02).length).toBe(push.length)
  })

  it('keeps the feet continuous through acceleration and braking', async () => {
    const samples = await sampleRun(1, frame => Math.min(5.04, frame * 0.0252, (600 - frame) * 0.0504), 0)
    let largestStep = 0
    for (let i = 1; i < samples.length; i++) {
      for (let side = 0; side < 2; side++) {
        const sole = samples[i]![side]!.point
        expect(sole.toArray().every(Number.isFinite)).toBe(true)
        const previous = samples[i - 1]![side]!
        largestStep = Math.max(largestStep, samples[i]![side]!.heel.distanceTo(previous.heel),
          samples[i]![side]!.toe.distanceTo(previous.toe))
      }
    }
    expect(largestStep).toBeLessThan(0.2)
  })

  it.each([-1, 1])('has flight, planted contacts and a relaxed rhythm in direction %s', async direction => {
    const samples = await sampleRun(direction)
    const flight = samples.filter(feet => feet.every(sole => sole.point.y > 0.015)).length
    expect(flight / samples.length).toBeGreaterThan(0.08)
    let contacts = 0, slip = 0
    const peaks: number[] = []
    for (let i = 1; i < samples.length - 1; i++) {
      const previous = samples[i - 1]!, current = samples[i]!, next = samples[i + 1]!
      for (let side = 0; side < 2; side++) {
        const a = previous[side]!.point, b = current[side]!.point, c = next[side]!.point
        if (previous[side]!.pivot === current[side]!.pivot && next[side]!.pivot === current[side]!.pivot &&
          Math.abs(b.y) < 0.00001 && Math.abs(a.y) < 0.00001 && Math.abs(c.y) < 0.00001) {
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
