import { readFileSync } from 'node:fs'
import { Quaternion } from 'three'
import { describe, expect, it } from 'vitest'

const glb = readFileSync('public/exampleWorlds/self_hunt_rebuild/assets/explorer.glb')
const jsonLength = glb.readUInt32LE(12)
const model = JSON.parse(glb.subarray(20, 20 + jsonLength).toString())
const binaryStart = 20 + jsonLength + 8

function rotations(clipName: string, nodeName: string): Quaternion[] {
  const clip = model.animations.find((a: { name: string }) => a.name === clipName)
  const channel = clip.channels.find((c: { target: { node: number; path: string } }) =>
    c.target.path === 'rotation' && model.nodes[c.target.node].name === nodeName)
  const accessor = model.accessors[clip.samplers[channel.sampler].output]
  const view = model.bufferViews[accessor.bufferView]
  const offset = binaryStart + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  return Array.from({ length: accessor.count }, (_, i) => {
    const start = offset + i * (view.byteStride ?? 16)
    return new Quaternion(...[0, 4, 8, 12].map(n => glb.readFloatLE(start + n)) as [number, number, number, number]).normalize()
  })
}

describe('exported explorer locomotion', () => {
  for (const side of ['L', 'R']) {
    it(`lifts the ${side} knee as the leg swings forward during walking`, () => {
      const thigh = rotations('Walk', `Explorer_${side}_Thigh`).map(q => 2 * Math.atan2(q.x, q.w))
      const shin = rotations('Walk', `Explorer_${side}_Shin`)
      const flex = shin.map(q => q.angleTo(new Quaternion()))
      const peak = flex.indexOf(Math.max(...flex))
      expect(flex[peak]).toBeGreaterThan(0.90)
      // Positive X rotation moves the +Z-forward leg backward.
      const count = thigh.length - 1
      expect(thigh[(peak + 1) % count]).toBeLessThan(thigh[(peak + count - 1) % count])
    })
  }
  for (const [clip, minExcursion] of [['Walk', 0.25], ['Run', 0.75]] as const) {
    for (const side of ['L', 'R']) {
      it(`${clip} articulates the ${side} elbow throughout the cycle`, () => {
        const forearm = rotations(clip, `Explorer_${side}_Forearm`)
        const sleeve = rotations(clip, `Explorer_${side}_ElbowSleeve`)
        const identity = new Quaternion()
        const flex = forearm.map(q => q.angleTo(identity))
        expect(Math.max(...flex) - Math.min(...flex)).toBeGreaterThan(minExcursion)
        if (clip === 'Walk') {
          expect(Math.min(...flex)).toBeGreaterThan(0.25)
          expect(Math.max(...flex)).toBeLessThan(0.9)
        }
        for (let i = 0; i < flex.length; i++) {
          const expected = new Quaternion().slerp(forearm[i], 0.5)
          expect(sleeve[i].angleTo(expected)).toBeLessThan(0.001)
        }
      })
    }
  }
})

describe('exported explorer vehicle choreography', () => {
  for (const [name, duration] of [['EnterVehicle', 3], ['SeatedDrive', 2], ['ExitVehicle', 2.5]] as const) {
    it(`exports ${name} with articulated arms and legs`, () => {
      const clip = model.animations.find((a: { name: string }) => a.name === name)
      expect(clip).toBeDefined()
      const sampler = clip.samplers[0]
      const time = model.accessors[sampler.input]
      const view = model.bufferViews[time.bufferView]
      const start = binaryStart + (view.byteOffset ?? 0) + (time.byteOffset ?? 0)
      expect(glb.readFloatLE(start + (time.count - 1) * 4)).toBeCloseTo(duration, 4)
      for (const side of ['L', 'R']) {
        for (const joint of ['Thigh', 'Shin', 'Arm', 'Forearm']) {
          const samples = rotations(name, `Explorer_${side}_${joint}`)
          expect(samples.length).toBeGreaterThan(10)
          expect(samples.every(q => q.toArray().every(Number.isFinite))).toBe(true)
        }
      }
    })
  }
  it('uses a distinct exit choreography', () => {
    const enter = rotations('EnterVehicle', 'Explorer_Hips')
    const exit = rotations('ExitVehicle', 'Explorer_Hips')
    const enterArm = rotations('EnterVehicle', 'Explorer_L_Arm')
    const exitArm = rotations('ExitVehicle', 'Explorer_L_Arm')
    expect(enter.length).toBeGreaterThan(exit.length)
    expect(enterArm[Math.floor(enterArm.length * 0.6)].angleTo(exitArm[Math.floor(exitArm.length * 0.4)])).toBeGreaterThan(0.1)
  })
})
