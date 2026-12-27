import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { ModelMotion, sampleTrackPath } from './modelMotion'

describe('model look direction', () => {
  it('holds every joint at its authored pose while frozen', () => {
    const root = new THREE.Group()
    const joint = new THREE.Group()
    joint.userData.rennMotion = { axis: [0, 1, 0], amplitude: 0.5, idleAmplitude: 0.2, idleHz: 1 }
    root.add(joint)
    const motion = new ModelMotion(root)
    motion.advance(root.position, 0.125)
    expect(joint.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.1)
    motion.setFrozen(true)
    for (let i = 0; i < 60; i++) motion.advance(root.position, 1 / 60)
    expect(joint.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0)
    motion.setFrozen(false)
    motion.advance(root.position, 0.25)
    expect(joint.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.1)
  })
  function makeModel() {
    const root = new THREE.Group()
    root.position.set(10, 0, 0)
    root.rotation.y = Math.PI / 2
    const head = new THREE.Group()
    head.name = 'Head'
    head.userData.rennMotion = { axis: [0, 1, 0], amplitude: 0.1, idleAmplitude: 0.05, idleHz: 1 }
    root.add(head)
    return { root, head, motion: new ModelMotion(root) }
  }

  it('immediately aims at a world target independently of the body and gait', () => {
    const { root, head, motion } = makeModel()
    const target = new THREE.Vector3(20, 5, -10)
    motion.setLookAt({ nodeName: 'Head', position: [target.x, target.y, target.z] })
    motion.advance(root.position, 1 / 60)
    const actual = head.getWorldDirection(new THREE.Vector3())
    const expected = target.clone().sub(head.getWorldPosition(new THREE.Vector3())).normalize()
    expect(actual.dot(expected)).toBeGreaterThan(0.99999)
    expect(root.rotation.y).toBeCloseTo(Math.PI / 2)
  })

  it('tracks a target behind the body and eases back after losing sight', () => {
    const { root, head, motion } = makeModel()
    const target = new THREE.Vector3(0, 0, 0)
    motion.setLookAt({ nodeName: 'Head', position: [target.x, target.y, target.z] })
    motion.advance(root.position, 1 / 60)
    expect(head.getWorldDirection(new THREE.Vector3()).dot(target.clone().sub(root.position).normalize())).toBeGreaterThan(0.99999)
    motion.setLookAt(undefined)
    for (let i = 0; i < 120; i++) motion.advance(root.position, 1 / 60)
    expect(head.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.06)
  })
})

describe('tracked model motion', () => {
  it('leans and reaches with both arms, moving the grab socket with the hands', () => {
    const root = new THREE.Group()
    const body = new THREE.Group()
    body.userData.rennMotion = { mode: 'gaitBody', axis: [0, 0, 1] }
    root.add(body)
    const socket = new THREE.Group()
    socket.name = 'GrabSocket'
    root.add(socket)
    for (const [side, x] of [['L', 0.3], ['R', -0.3]] as const) {
      const shoulder = new THREE.Group()
      shoulder.name = side + '_Shoulder'
      shoulder.position.set(x, 1, 0)
      shoulder.userData.rennMotion = { axis: [1, 0, 0] }
      const elbow = new THREE.Group()
      elbow.name = side + '_Elbow'
      elbow.position.y = -0.5
      elbow.userData.rennMotion = { axis: [1, 0, 0] }
      const hand = new THREE.Group()
      hand.name = side + '_Hand'
      hand.position.y = -0.5
      body.add(shoulder)
      shoulder.add(elbow)
      elbow.add(hand)
    }
    const motion = new ModelMotion(root)
    motion.setReach({ position: [0, 0.5, 0.8] })
    for (let i = 0; i < 60; i++) motion.advance(root.position, 1 / 60)
    expect(body.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.9)
    expect(socket.position.z).toBeGreaterThan(0.2)
    motion.setReach(undefined)
    for (let i = 0; i < 120; i++) motion.advance(root.position, 1 / 60)
    expect(body.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.001)
  })

  it('runs with alternating two-link leg poses and returns to rest', () => {
    const root = new THREE.Group()
    const hips: THREE.Group[] = []
    const knees: THREE.Group[] = []
    for (const [side, phase] of [['L', 0], ['R', Math.PI]] as const) {
      const hip = new THREE.Group()
      hip.name = side + '_Hip'
      hip.position.y = 1.77
      hip.userData.rennMotion = { mode: 'runLeg', axis: [1, 0, 0], cyclesPerMeter: 0.8, phase, knee: side + '_Knee', ankle: side + '_Ankle' }
      const knee = new THREE.Group()
      knee.name = side + '_Knee'
      knee.position.set(0, -0.75, 0.08)
      knee.userData.rennMotion = { axis: [1, 0, 0] }
      const ankle = new THREE.Group()
      ankle.name = side + '_Ankle'
      ankle.position.set(0, -0.83, -0.065)
      ankle.userData.rennMotion = { axis: [1, 0, 0] }
      root.add(hip)
      hip.add(knee)
      knee.add(ankle)
      hips.push(hip)
      knees.push(knee)
    }
    const motion = new ModelMotion(root)
    root.position.z = -0.3
    motion.advance(root.position, 0.1)
    expect(hips[0]!.quaternion.angleTo(hips[1]!.quaternion)).toBeGreaterThan(0.1)
    expect(knees[0]!.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.1)
    for (let i = 0; i < 120; i++) motion.advance(root.position, 1 / 60)
    expect(hips[0]!.position.y).toBeCloseTo(1.77, 4)
    expect(knees[0]!.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.001)
  })

  it('keeps the lower articulated foot on its authored ground plane', () => {
    const root = new THREE.Group()
    const frame = new THREE.Group()
    root.add(frame)
    const feet: THREE.Group[] = []
    for (const side of [-1, 1]) {
      const hip = new THREE.Group()
      hip.position.set(side * 0.2, 1, 0)
      hip.userData.rennMotion = { axis: [1, 0, 0], amplitude: 0.6, cyclesPerMeter: 0.48, phase: side < 0 ? 0 : Math.PI }
      const knee = new THREE.Group()
      knee.position.y = -0.5
      const foot = new THREE.Group()
      foot.position.y = -0.5
      foot.userData.rennMotion = { axis: [1, 0, 0], amplitude: 0.2, cyclesPerMeter: 0.48, phase: side < 0 ? 0 : Math.PI }
      foot.userData.rennFootSole = [[0, 0, 0]]
      frame.add(hip)
      hip.add(knee)
      knee.add(foot)
      feet.push(foot)
    }
    const motion = new ModelMotion(root)
    for (let i = 1; i <= 30; i++) {
      root.position.z = -i * 0.05
      motion.advance(root.position, 1 / 60)
      const heights = feet.map(foot => frame.worldToLocal(foot.getWorldPosition(new THREE.Vector3())).y)
      expect(Math.min(...heights)).toBeCloseTo(0, 5)
    }
  })

  it('sways the body with alternating steps and lowers it at maximum leg lift', () => {
    const root = new THREE.Group()
    const body = new THREE.Group()
    body.position.y = 2
    body.userData.rennMotion = {
      mode: 'gaitBody', axis: [0, 0, 1], amplitude: 0.055,
      sway: 0.045, offset: 0.06, cyclesPerMeter: 0.48,
    }
    root.add(body)
    const motion = new ModelMotion(root)
    const quarter = 1 / (4 * 0.48)
    root.position.z = -quarter
    motion.advance(root.position, 0.1)
    expect(body.position.x).toBeGreaterThan(0.03)
    expect(body.position.y).toBeLessThan(1.97)
    root.position.z = -2 * quarter
    motion.advance(root.position, 0.1)
    expect(body.position.y).toBeCloseTo(2)
    root.position.z = -3 * quarter
    motion.advance(root.position, 0.1)
    expect(body.position.x).toBeLessThan(-0.03)
    expect(body.position.y).toBeLessThan(1.97)
    for (let i = 0; i < 120; i++) motion.advance(root.position, 1 / 60)
    expect(body.position.x).toBeCloseTo(0, 4)
    expect(body.position.y).toBeCloseTo(2, 4)
  })

  it('raises the suspension on tread contact and settles when stopped', () => {
    const root = new THREE.Group()
    const chassis = new THREE.Group()
    chassis.position.y = 1
    chassis.userData.rennMotion = {
      mode: 'bob', axis: [0, 1, 0], amplitude: 0.1, cyclesPerMeter: 1, phase: 0,
    }
    root.add(chassis)
    const motion = new ModelMotion(root)
    root.position.z = -0.5
    motion.advance(root.position, 0.1)
    expect(chassis.position.y).toBeCloseTo(1)
    root.position.z = -1
    motion.advance(root.position, 0.1)
    expect(chassis.position.y).toBeGreaterThan(1.09)
    for (let i = 0; i < 120; i++) motion.advance(root.position, 1 / 60)
    expect(chassis.position.y).toBeCloseTo(1, 4)
  })

  it('wraps smoothly around both ends of a tread', () => {
    const h = 0.73
    const r = 0.42
    const length = 4 * h + 2 * Math.PI * r
    const start = sampleTrackPath(0, h, r, new THREE.Vector3())
    const end = sampleTrackPath(length, h, r, new THREE.Vector3())
    expect(start.distanceTo(end)).toBeLessThan(1e-8)
    const front = sampleTrackPath(2 * h + Math.PI * r / 2, h, r, new THREE.Vector3())
    expect(front.y).toBeCloseTo(h + r)
    expect(front.z).toBeCloseTo(Math.PI / 2)
  })

  it('rolls forward, reverses and moves opposite tracks during a turn', () => {
    const root = new THREE.Group()
    const belts = [-1, 1].map(x => {
      const node = new THREE.Group()
      node.userData.rennMotion = {
        mode: 'belt', axis: [1, 0, 0],
        track: { x, y: 0, z: 0, halfLength: 0.73, radius: 0.42, phase: 0 },
      }
      root.add(node)
      return node
    })
    const motion = new ModelMotion(root)
    root.position.z = -0.2
    motion.advance(root.position, 1 / 60)
    expect(belts[0]!.position.z).toBeCloseTo(-0.53)
    root.position.z = 0
    motion.advance(root.position, 1 / 60)
    expect(belts[0]!.position.z).toBeCloseTo(-0.73)
    root.rotation.y = 0.2
    motion.advance(root.position, 1 / 60)
    expect(belts[0]!.position.z).not.toBeCloseTo(belts[1]!.position.z)
  })
})
