import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { ExplorerVerticalMotion } from './explorerVerticalMotion'

function makeExplorer(enabled = true) {
  const root = new THREE.Group()
  root.userData.characterRig = { explorerGait: enabled, forwardAxis: '+Z' }
  const bone = (name: string, role?: string) => {
    const node = new THREE.Bone()
    node.name = name
    if (role) node.userData.characterRole = role
    root.add(node)
    return node
  }
  const hips = bone('Explorer_Hips')
  hips.position.y = 0.86
  const spine = bone('spine', 'spine')
  bone('chest', 'chest')
  bone('left', 'leftUpperArm'); bone('right', 'rightUpperArm')
  const thigh = bone('Explorer_L_Thigh')
  bone('Explorer_L_Shin'); bone('Explorer_L_Foot')
  bone('Explorer_R_Thigh'); bone('Explorer_R_Shin'); bone('Explorer_R_Foot')
  return { hips, spine, thigh, motion: ExplorerVerticalMotion.create(root) }
}

describe('explorer vertical posture', () => {
  it('lowers the pelvis and bends the legs for a crouch, then restores the authored pose', () => {
    const { hips, spine, thigh, motion } = makeExplorer()
    for (let i = 0; i < 90; i++) {
      motion!.restoreBase(); motion!.captureBase()
      motion!.advance({ crouch: 1, airborne: false, verticalSpeed: 0 }, 1 / 60)
    }
    expect(hips.position.y).toBeCloseTo(0.68, 3)
    expect(spine.quaternion.x).toBeGreaterThan(0.09)
    expect(thigh.quaternion.x).toBeLessThan(-0.3)
    motion!.reset()
    expect(hips.position.y).toBeCloseTo(0.86)
    expect(thigh.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-7)
  })

  it('responds differently to ascent and descent while leaving the root fixed', () => {
    const ascent = makeExplorer(), descent = makeExplorer()
    for (let i = 0; i < 60; i++) {
      for (const [rig, speed] of [[ascent, 4], [descent, -4]] as const) {
        rig.motion!.restoreBase(); rig.motion!.captureBase()
        rig.motion!.advance({ crouch: 0, airborne: true, verticalSpeed: speed }, 1 / 60)
      }
    }
    expect(ascent.spine.quaternion.x).toBeLessThan(0)
    expect(descent.spine.quaternion.x).toBeGreaterThan(0)
    expect(ascent.hips.position.y).toBeCloseTo(0.86)
  })

  it('keeps lateral posture upright and restores it smoothly', () => {
    const { hips, motion } = makeExplorer()
    const heights: number[] = []
    for (let frame = 0; frame < 150; frame++) {
      motion!.restoreBase(); motion!.captureBase()
      motion!.advance({ crouch: 0, airborne: false, verticalSpeed: 0, lateral: frame < 75 ? 1 : 0 }, 1 / 60)
      heights.push(hips.position.y)
    }
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(0.74 - 1e-6)
    expect(heights.at(-1)).toBeCloseTo(0.86, 4)
    for (let frame = 1; frame < heights.length; frame++) {
      expect(Math.abs(heights[frame]! - heights[frame-1]!)).toBeLessThan(0.03)
    }
  })

  it('leaves untagged rigs unchanged', () => {
    expect(makeExplorer(false).motion).toBeNull()
  })
})
