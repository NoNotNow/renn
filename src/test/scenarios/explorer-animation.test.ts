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
      const crossing = thigh.findIndex((angle, i) => i > 0 && Math.abs(angle) < 0.12 && thigh[i - 1] > angle)
      expect(crossing).toBeGreaterThan(0)
      expect(shin[crossing].angleTo(new Quaternion())).toBeGreaterThan(0.90)
    })
  }
  for (const [clip, minExcursion] of [['Walk', 0.60], ['Run', 0.75]] as const) {
    for (const side of ['L', 'R']) {
      it(`${clip} articulates the ${side} elbow throughout the cycle`, () => {
        const forearm = rotations(clip, `Explorer_${side}_Forearm`)
        const sleeve = rotations(clip, `Explorer_${side}_ElbowSleeve`)
        const identity = new Quaternion()
        const flex = forearm.map(q => q.angleTo(identity))
        expect(Math.max(...flex) - Math.min(...flex)).toBeGreaterThan(minExcursion)
        for (let i = 0; i < flex.length; i++) {
          const expected = new Quaternion().slerp(forearm[i], 0.5)
          expect(sleeve[i].angleTo(expected)).toBeLessThan(0.001)
        }
      })
    }
  }
})
