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
  const leftArm = bone('left', 'leftUpperArm'), rightArm = bone('right', 'rightUpperArm')
  const thigh = bone('Explorer_L_Thigh')
  const shin = bone('Explorer_L_Shin'); bone('Explorer_L_Foot')
  const rightThigh = bone('Explorer_R_Thigh'); bone('Explorer_R_Shin'); bone('Explorer_R_Foot')
  return { hips, spine, thigh, shin, rightThigh, leftArm, rightArm, motion: ExplorerVerticalMotion.create(root) }
}

describe('explorer vertical posture', () => {
  it('swings the hanging body in either direction and clears the swing on release', () => {
    const { spine, thigh, motion } = makeExplorer()
    const frame = (swing?: number) => {
      motion!.restoreBase(); motion!.captureBase()
      motion!.advance({ crouch: 0, airborne: true, verticalSpeed: 0,
        mantle: swing === undefined ? undefined : { progress: 0.5, height: 1.2, phase: 'hang', swing } }, 1 / 60)
    }
    frame(0.6)
    const forward = spine.rotation.x, leg = thigh.rotation.x
    frame(-0.6)
    expect(forward).toBeGreaterThan(spine.rotation.x + 0.5)
    expect(leg).toBeGreaterThan(thigh.rotation.x + 0.5)
    for (let i = 0; i < 60; i++) frame()
    expect(thigh.rotation.x).toBeCloseTo(-0.34, 3)
  })
  it('absorbs a higher fall more deeply even without a running leap', () => {
    const landing = (height: number) => {
      const { hips, thigh, shin, motion } = makeExplorer()
      motion!.captureBase()
      motion!.advance({ crouch: 0, airborne: true, verticalSpeed: -4 }, 1 / 60)
      for (let i = 0; i < 6; i++) {
        motion!.restoreBase(); motion!.captureBase()
        motion!.advance({ crouch: 0, airborne: false, verticalSpeed: 0, fallHeight: height }, 1 / 60)
      }
      return { hip: hips.position.y, thigh: thigh.rotation.x, knee: shin.rotation.x }
    }
    const low = landing(0.3), high = landing(2)
    expect(high.hip).toBeLessThan(low.hip)
    expect(high.thigh).toBeLessThan(low.thigh)
    expect(high.knee).toBeGreaterThan(low.knee)
  })

  it('does not turn ladder dismount into a landing', () => {
    const { hips, motion } = makeExplorer()
    for (let i = 0; i < 10; i++) {
      motion!.restoreBase(); motion!.captureBase()
      motion!.advance({ crouch: 0, airborne: true, verticalSpeed: -8, ladderPhase: i }, 1 / 60)
    }
    for (let i = 0; i < 6; i++) {
      motion!.restoreBase(); motion!.captureBase()
      motion!.advance({ crouch: 0, airborne: false, verticalSpeed: 0, fallHeight: 2 }, 1 / 60)
    }
    expect(hips.position.y).toBeCloseTo(0.86)
  })
  it('alternates opposite arms and legs while climbing a ladder', () => {
    const { thigh, rightThigh, leftArm, rightArm, motion } = makeExplorer()
    const frame = (phase: number) => {
      motion!.restoreBase(); motion!.captureBase()
      motion!.advance({ crouch: 0, airborne: false, verticalSpeed: 0, ladderPhase: phase }, 1 / 60)
    }
    for (let i = 0; i < 60; i++) frame(Math.PI / 2)
    expect(thigh.rotation.x).toBeLessThan(-0.3)
    expect(rightThigh.rotation.x).toBeGreaterThan(0.1)
    expect(leftArm.rotation.x).toBeGreaterThan(rightArm.rotation.x)
    for (let i = 0; i < 60; i++) frame(-Math.PI / 2)
    expect(thigh.rotation.x).toBeGreaterThan(0.1)
    expect(rightThigh.rotation.x).toBeLessThan(-0.3)
    expect(leftArm.rotation.x).toBeLessThan(rightArm.rotation.x)
  })
  it('sits with bent knees and restores standing posture when released', () => {
    const { thigh, motion, hips } = makeExplorer()
    for (let i = 0; i < 60; i++) {
      motion!.restoreBase(); motion!.captureBase()
      motion!.advance({ crouch: 0, airborne: false, verticalSpeed: 0, sitting: true }, 1 / 60)
    }
    expect(thigh.rotation.x).toBeLessThan(-1.3)
    expect(hips.position.y).toBeCloseTo(0.20, 3)
    for (let i = 0; i < 60; i++) {
      motion!.restoreBase(); motion!.captureBase()
      motion!.advance({ crouch: 0, airborne: false, verticalSpeed: 0 }, 1 / 60)
    }
    expect(thigh.rotation.x).toBeCloseTo(0, 3)
  })

  it('places seated feet forward at ground level', () => {
    const root = new THREE.Group()
    root.userData.characterRig = { explorerGait: true, forwardAxis: '+Z' }
    const bone = (name: string, parent: THREE.Object3D, x: number, y: number, z: number, role?: string) => {
      const node = new THREE.Bone()
      node.name = name; node.position.set(x, y, z)
      if (role) node.userData.characterRole = role
      parent.add(node)
      return node
    }
    const hips = bone('Explorer_Hips', root, 0, 0.86, 0)
    const spine = bone('spine', hips, 0, 0.18, 0, 'spine')
    const chest = bone('chest', spine, 0, 0.23, 0, 'chest')
    bone('left', chest, 0.2, 0.12, 0, 'leftUpperArm')
    bone('right', chest, -0.2, 0.12, 0, 'rightUpperArm')
    const feet = ['L', 'R'].map((side, index) => {
      const sign = index === 0 ? 1 : -1
      const thigh = bone(`Explorer_${side}_Thigh`, hips, sign * 0.105, 0.015, 0)
      const shin = bone(`Explorer_${side}_Shin`, thigh, sign * 0.01, -0.405, 0.026)
      return bone(`Explorer_${side}_Foot`, shin, sign * 0.015, -0.34, -0.026)
    })
    const motion = ExplorerVerticalMotion.create(root)!
    let previous = hips.position.y
    for (let i = 0; i < 60; i++) {
      motion.restoreBase(); motion.captureBase()
      motion.advance({ crouch: 0, airborne: false, verticalSpeed: 0, sitting: true }, 1 / 60)
      expect(Math.abs(hips.position.y - previous)).toBeLessThan(0.14)
      previous = hips.position.y
    }
    for (const foot of feet) {
      const sole = foot.localToWorld(new THREE.Vector3(0, -0.13, 0.042))
      expect(Math.abs(sole.y)).toBeLessThan(0.02)
      expect(sole.z).toBeGreaterThan(0.5)
    }
  })
  it('keeps the forward leg in front and swings its opposite arm forward', () => {
    const { thigh, rightThigh, leftArm, rightArm, motion } = makeExplorer()
    thigh.rotation.x = 0.3
    rightThigh.rotation.x = -0.5
    for (let i = 0; i < 12; i++) {
      motion!.restoreBase(); motion!.captureBase()
      motion!.advance({ crouch: 0, airborne: true, verticalSpeed: 3, forwardSpeed: 5 }, 1 / 60)
    }
    expect(rightThigh.rotation.x).toBeLessThan(-0.7)
    expect(thigh.rotation.x).toBeGreaterThan(0.35)
    expect(leftArm.rotation.x).toBeLessThan(-0.6)
    expect(rightArm.rotation.x).toBeGreaterThan(0.4)
  })

  it('uses an asymmetric running leap and absorbs the landing before returning to gait', () => {
    const { hips, thigh, rightThigh, motion } = makeExplorer()
    const frame = (airborne: boolean, verticalSpeed: number) => {
      motion!.restoreBase(); motion!.captureBase()
      motion!.advance({ crouch: 0, airborne, verticalSpeed, forwardSpeed: 5 }, 1 / 60)
    }
    for (let i = 0; i < 10; i++) frame(true, 4)
    expect(Math.abs(thigh.quaternion.x - rightThigh.quaternion.x)).toBeGreaterThan(0.35)
    for (let i = 0; i < 45; i++) frame(true, -4)
    const landingHeight = hips.position.y
    let lowest = landingHeight
    for (let i = 0; i < 15; i++) { frame(false, 0); lowest = Math.min(lowest, hips.position.y) }
    expect(lowest).toBeLessThan(0.84)
    for (let i = 0; i < 60; i++) frame(false, 0)
    expect(hips.position.y).toBeCloseTo(0.86, 3)
    expect(thigh.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.01)
  })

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

  it('reaches for the ledge with both hands, lifts a knee, and restores the pose', () => {
    const root = new THREE.Group()
    root.userData.characterRig = { explorerGait: true, forwardAxis: '+Z' }
    const bone = (name: string, parent: THREE.Object3D, x: number, y: number, role?: string) => {
      const node = new THREE.Bone()
      node.name = name
      node.position.set(x, y, 0)
      if (role) node.userData.characterRole = role
      parent.add(node)
      return node
    }
    const hips = bone('Explorer_Hips', root, 0, 0.86)
    const spine = bone('spine', hips, 0, 0.18, 'spine')
    const chest = bone('chest', spine, 0, 0.23, 'chest')
    const head = bone('head', chest, 0, 0.3, 'head')
    const hands: THREE.Object3D[] = [], thighs: THREE.Object3D[] = []
    for (const [index, side] of ['L', 'R'].entries()) {
      const sign = index === 0 ? 1 : -1
      const upper = bone(`Explorer_${side}_Arm`, chest, sign * 0.2, 0.12, index === 0 ? 'leftUpperArm' : 'rightUpperArm')
      const fore = bone(`Explorer_${side}_Forearm`, upper, 0, -0.3)
      bone(`Explorer_${side}_ElbowSleeve`, upper, 0, -0.3)
      hands.push(bone(`Explorer_${side}_Hand`, fore, 0, -0.25))
      const thigh = bone(`Explorer_${side}_Thigh`, hips, sign * 0.1, 0)
      thighs.push(thigh)
      const shin = bone(`Explorer_${side}_Shin`, thigh, 0, -0.4)
      bone(`Explorer_${side}_Foot`, shin, 0, -0.4)
    }
    const motion = ExplorerVerticalMotion.create(root)!
    const frame = (progress?: number, targetY = 1, targetZ = 0.4, phase?: 'catch' | 'hang' | 'climb') => {
      motion.restoreBase(); motion.captureBase()
      motion.advance({ crouch: 0, airborne: true, verticalSpeed: 0,
        mantle: progress === undefined ? undefined : { progress, height: 1.2, phase, handTarget: { x: 0, y: targetY, z: targetZ } } }, 1 / 60)
    }
    frame(0.35)
    for (const [index, hand] of hands.entries()) {
      const position = hand.getWorldPosition(new THREE.Vector3())
      expect(position.x).toBeCloseTo(index === 0 ? 0.128 : -0.128, 2)
      expect(position.z).toBeCloseTo(0.4, 2)
      const fingers = new THREE.Vector3(0, -1, 0).applyQuaternion(hand.getWorldQuaternion(new THREE.Quaternion()))
      expect(fingers.z).toBeGreaterThan(0.95)
    }
    frame(0.35, 2)
    for (const hand of hands) {
      const fingers = new THREE.Vector3(0, -1, 0).applyQuaternion(hand.getWorldQuaternion(new THREE.Quaternion()))
      expect(fingers.y).toBeGreaterThan(0.95)
    }
    frame(0.5, 1.8, 0.05, 'hang')
    expect(spine.rotation.x).toBeLessThanOrEqual(0)
    const headCenter = head.getWorldPosition(new THREE.Vector3()).add(
      new THREE.Vector3(0, 0.14, 0.064).applyQuaternion(head.getWorldQuaternion(new THREE.Quaternion())))
    expect(headCenter.z + 0.16).toBeLessThanOrEqual(0.05 - 0.06 + 0.025)
    frame(0.65, 0.8, 0.4, 'climb')
    expect(spine.rotation.x).toBeGreaterThan(0.05)
    frame(0.65)
    expect(Math.abs(thighs[0]!.quaternion.x - thighs[1]!.quaternion.x)).toBeGreaterThan(0.3)
    motion.reset()
    for (const thigh of thighs) expect(thigh.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-7)
    for (const hand of hands) expect(hand.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-7)
    const hand = hands[0]!.getWorldPosition(new THREE.Vector3())
    expect(hand.x).toBeCloseTo(0.2)
    expect(hand.z).toBeCloseTo(0)
  })
})
