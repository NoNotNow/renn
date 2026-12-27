import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { CharacterAttention, type AttentionActor } from './characterAttention'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

function rig(id = 'test-character', axis: '+Z' | '-Z' = '+Z') {
  const entity = new THREE.Group()
  entity.name = id
  const wrapper = new THREE.Group()
  wrapper.rotation.y = Math.PI
  wrapper.scale.set(2, 1, 0.5)
  entity.add(wrapper)
  const root = new THREE.Group()
  root.userData.characterRig = { forwardAxis: axis }
  wrapper.add(root)
  const bone = (role: string, parent: THREE.Object3D, y: number) => {
    const node = new THREE.Bone()
    node.name = role
    node.userData.characterRole = role
    node.position.y = y
    parent.add(node)
    return node
  }
  const neck = bone('neck', root, 1.4)
  const head = bone('head', neck, 0.1)
  const eye = bone('leftEye', head, 0.1)
  const rightEye = bone('rightEye', head, 0.1)
  eye.position.x = 0.04
  rightEye.position.x = -0.04
  const upper = bone('leftUpperLid', head, 0.1)
  upper.userData.blinkClosedAngle = 0.6
  const lower = bone('leftLowerLid', head, 0.1)
  lower.userData.blinkClosedAngle = -0.5
  const point = (x: number, z: number) => root.localToWorld(new THREE.Vector3(x, 1.5, z))
  return { entity, root, neck, head, eye, rightEye, upper, lower, point }
}

function tick(attention: CharacterAttention, dt: number, speed = 0) {
  attention.restoreBase()
  attention.captureBase()
  attention.advance(dt, speed)
}

describe('character attention', () => {
  it('tracks a frontal and elevated side target on a -Z rig', () => {
    const r = rig('negative-axis', '-Z')
    const attention = CharacterAttention.create(r.root, r.entity.name)!
    const camera = r.root.localToWorld(new THREE.Vector3(0, 1.6, 8))
    const frontal = r.root.localToWorld(new THREE.Vector3(0, 1.6, -4))
    for (let i = 0; i < 60; i++) {
      attention.setContext([{ id: 'front', position: frontal }], camera, r.entity.name)
      tick(attention, 1 / 60)
    }
    expect(r.head.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6)
    const target = r.root.localToWorld(new THREE.Vector3(0.6, 1.9, -4))
    const direction = target.clone().sub(attention.focusPosition(new THREE.Vector3())).normalize()
    const forward = () => r.head.localToWorld(new THREE.Vector3(0, 0, -1))
      .sub(r.head.getWorldPosition(new THREE.Vector3())).normalize()
    const before = forward().dot(direction)
    for (let i = 0; i < 120; i++) {
      attention.setContext([{ id: 'side', position: target }], camera, r.entity.name)
      tick(attention, 1 / 60)
    }
    expect(forward().dot(direction)).toBeGreaterThan(before + 0.01)
    expect(r.head.rotation.x).toBeGreaterThan(0)
    expect(r.head.rotation.y).toBeLessThan(0)
    expect(r.eye.quaternion.toArray().every(Number.isFinite)).toBe(true)
    const pose = r.head.quaternion.clone()
    for (let i = 0; i < 120; i++) {
      attention.setContext([{ id: 'side', position: target }], camera, r.entity.name)
      tick(attention, 1 / 60)
    }
    expect(r.head.quaternion.angleTo(pose)).toBeLessThan(0.001)
  })

  it('uses the eye line as the origin for an eye-level target', () => {
    const r = rig()
    const attention = CharacterAttention.create(r.root, r.entity.name)!
    const target = r.root.localToWorld(new THREE.Vector3(0, 1.6, 4))
    const focus = attention.focusPosition(new THREE.Vector3())
    const expected = r.root.localToWorld(new THREE.Vector3(0, 1.6, 0))
    expect(focus.distanceTo(expected)).toBeLessThan(1e-8)
    for (let i = 0; i < 60; i++) {
      attention.setContext([{ id: 'other', position: target }], r.point(0, -4), r.entity.name)
      tick(attention, 1 / 60)
    }
    expect(Math.abs(r.head.rotation.x)).toBeLessThan(1e-6)
    expect(Math.abs(r.eye.rotation.x)).toBeLessThan(0.02)
  })

  it('looks toward a world target through rotated and nonuniformly scaled model wrappers', () => {
    const r = rig()
    const attention = CharacterAttention.create(r.root.parent!, r.entity.name)!
    const target = r.point(0.7, 4)
    const camera = r.point(0, -4)
    const origin = attention.focusPosition(new THREE.Vector3())
    const direction = target.clone().sub(origin).normalize()
    const forward = () => r.head.localToWorld(new THREE.Vector3(0, 0, 1))
      .sub(r.head.getWorldPosition(new THREE.Vector3())).normalize()
    const before = forward().dot(direction)
    for (let i = 0; i < 120; i++) {
      attention.setContext([{ id: 'other', position: target }], camera, r.entity.name)
      tick(attention, 1 / 60)
    }
    expect(forward().dot(direction)).toBeGreaterThan(before + 0.01)
    expect(r.head.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(25 * Math.PI / 180)
    expect(r.eye.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(16 * Math.PI / 180)
  })

  it('holds a valid target, switches to a substantially closer one, and rejects targets behind or occluded', () => {
    const r = rig()
    const attention = CharacterAttention.create(r.root, r.entity.name)!
    const camera = r.point(0, -4)
    const a = { id: 'a', position: r.point(0.6, 4) }
    const b = { id: 'b', position: r.point(-0.6, 4.1) }
    attention.setContext([a, b], camera, r.entity.name)
    tick(attention, 1 / 60)
    b.position.copy(r.point(-0.6, 3.8))
    attention.setContext([a, b], camera, r.entity.name)
    for (let i = 0; i < 80; i++) tick(attention, 1 / 60)
    expect(r.head.quaternion.y).toBeGreaterThan(0)
    b.position.copy(r.point(-0.4, 1.8))
    attention.setContext([a, b], camera, r.entity.name)
    for (let i = 0; i < 100; i++) tick(attention, 1 / 60)
    expect(r.head.quaternion.y).toBeLessThan(0)
    attention.setContext([a, { id: 'back', position: r.point(0, -2) }], camera, r.entity.name, () => false)
    for (let i = 0; i < 180; i++) tick(attention, 1 / 60)
    expect(r.head.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.001)
  })

  it('glances at a frontal camera intermittently while idle and attenuates tracking when running', () => {
    const r = rig()
    const attention = CharacterAttention.create(r.root, r.entity.name)!
    const camera = r.point(0.7, 4)
    let glanced = false, returned = false
    for (let i = 0; i < 900; i++) {
      attention.setContext([], camera, r.entity.name)
      tick(attention, 1 / 60)
      const angle = r.head.quaternion.angleTo(new THREE.Quaternion())
      if (angle > 0.05) glanced = true
      if (glanced && angle < 0.01) returned = true
    }
    expect(glanced && returned).toBe(true)
    const actors: AttentionActor[] = [{ id: 'other', position: camera }]
    for (let i = 0; i < 120; i++) { attention.setContext(actors, camera, r.entity.name); tick(attention, 1 / 60, 8) }
    const running = r.head.quaternion.angleTo(new THREE.Quaternion())
    for (let i = 0; i < 120; i++) { attention.setContext(actors, camera, r.entity.name); tick(attention, 1 / 60, 0) }
    expect(running).toBeLessThan(r.head.quaternion.angleTo(new THREE.Quaternion()) * 0.25)
    attention.setContext([], r.point(0, -4), r.entity.name)
    for (let i = 0; i < 120; i++) tick(attention, 1 / 60, 8)
    expect(r.head.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.001)
  })

  it('closes both lids and reopens without drift at different frame rates', () => {
    for (const hz of [30, 60, 120]) {
      const r = rig()
      const attention = CharacterAttention.create(r.root, r.entity.name)!
      let upperMax = 0, lowerMin = 0
      for (let i = 0; i < hz * 12; i++) {
        tick(attention, 1 / hz)
        upperMax = Math.max(upperMax, r.upper.rotation.x)
        lowerMin = Math.min(lowerMin, r.lower.rotation.x)
      }
      expect(upperMax).toBeGreaterThan(0.5)
      expect(lowerMin).toBeLessThan(-0.4)
      // Between blinks the authored lid pose is exact.
      let open = false
      for (let i = 0; i < hz; i++) {
        tick(attention, 1 / hz)
        if (Math.abs(r.upper.rotation.x) < 1e-8 && Math.abs(r.lower.rotation.x) < 1e-8) open = true
      }
      expect(open).toBe(true)
    }
  })

  it('preserves mixer-authored head tracks over repeated additive updates', () => {
    const a = rig('animated')
    const b = rig('reference')
    b.head.userData.characterRole = ''
    const q0 = new THREE.Quaternion().toArray()
    const q1 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.1).toArray()
    const clip = new THREE.AnimationClip('Idle', 1, [new THREE.QuaternionKeyframeTrack('head.quaternion', [0, 1], [...q0, ...q1])])
    registerCharacterClips(a.entity, a.root, [clip])
    // Use a standard mixer for the independent baseline.
    const mixer = new THREE.AnimationMixer(b.root)
    mixer.clipAction(clip).play()
    const animation = CharacterAnimation.create(a.entity)!
    const target = a.point(0.7, 4), camera = a.point(0, -4)
    for (let i = 0; i < 600; i++) {
      animation.setAttentionContext([{ id: 'other', position: target }], camera, a.entity.name)
      animation.advance(a.entity.position, 1 / 60)
      mixer.update(1 / 60)
    }
    animation.setAttentionContext([], camera, a.entity.name)
    // Keep the camera behind the head for the recovery phase.
    for (let i = 0; i < 300; i++) {
      animation.setAttentionContext([], camera, a.entity.name)
      animation.advance(a.entity.position, 1 / 60)
      mixer.update(1 / 60)
    }
    expect(a.head.quaternion.angleTo(b.head.quaternion)).toBeLessThan(1e-6)
    animation.dispose()
    mixer.stopAllAction()
    mixer.uncacheRoot(b.root)
  })
})
