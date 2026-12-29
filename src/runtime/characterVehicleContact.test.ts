import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

function createArm() {
  const entity = new THREE.Group()
  entity.position.set(3, -1, 7)
  entity.rotation.set(.3, -.7, .2)
  const model = new THREE.Group()
  model.rotation.set(-.2, .4, .5)
  entity.add(model)
  const upper = new THREE.Bone()
  upper.name = 'Explorer_L_Arm'
  upper.position.set(.2, 1, -.3)
  upper.rotation.set(.5, .2, -.3)
  const lower = new THREE.Bone()
  lower.name = 'Explorer_L_Forearm'
  lower.position.set(1, 0, 0)
  const hand = new THREE.Bone()
  hand.name = 'Explorer_L_Hand'
  hand.position.set(.8, 0, 0)
  model.add(upper)
  upper.add(lower)
  lower.add(hand)

  const pose = upper.quaternion.toArray()
  const track = new THREE.QuaternionKeyframeTrack(`${upper.name}.quaternion`, [0, 1], [...pose, ...pose])
  registerCharacterClips(entity, model, [
    new THREE.AnimationClip('Walk', 1, [track]),
    new THREE.AnimationClip('EnterVehicle', 1, [track.clone()]),
  ])
  const animation = CharacterAnimation.create(entity)!
  expect(animation.setVehiclePose('EnterVehicle', .5)).toBe(true)
  const grip = (offset: THREE.Vector3) => upper.localToWorld(offset)
  return { animation, upper, lower, hand, grip }
}

function worldPosition(bone: THREE.Object3D) {
  return bone.getWorldPosition(new THREE.Vector3())
}

function expectSegmentLengths(upper: THREE.Object3D, lower: THREE.Object3D, hand: THREE.Object3D) {
  expect(worldPosition(upper).distanceTo(worldPosition(lower))).toBeCloseTo(1, 5)
  expect(worldPosition(lower).distanceTo(worldPosition(hand))).toBeCloseTo(.8, 5)
}

describe('vehicle handle contact', () => {
  it.each([
    ['directly along a straight arm', new THREE.Vector3(1.2, 0, 0)],
    ['off the arm axis', new THREE.Vector3(1, .6, .3)],
  ])('reaches a grip %s while preserving segment lengths', (_, offset) => {
    const { animation, upper, lower, hand, grip } = createArm()
    const target = grip(offset.clone())
    animation.reachVehicleHandle(target, 1)
    expectSegmentLengths(upper, lower, hand)
    expect(worldPosition(hand).distanceTo(target)).toBeLessThan(1e-5)
    animation.dispose()
  })

  it('extends toward an unreachable grip without stretching', () => {
    const { animation, upper, lower, hand, grip } = createArm()
    const target = grip(new THREE.Vector3(4, 0, 0))
    const reachable = grip(new THREE.Vector3(1.8, 0, 0))
    animation.reachVehicleHandle(target, 1)
    expectSegmentLengths(upper, lower, hand)
    expect(worldPosition(hand).distanceTo(reachable)).toBeLessThan(.001)
    animation.dispose()
  })

  it('leaves the sampled pose at zero weight and restores it when sampling again or leaving the vehicle', () => {
    const { animation, upper, lower, hand, grip } = createArm()
    const target = grip(new THREE.Vector3(1, .6, .3))
    const initialUpper = upper.quaternion.clone()
    const initialLower = lower.quaternion.clone()
    const initialHand = worldPosition(hand)
    const expectSampledPose = () => {
      expect(upper.quaternion.angleTo(initialUpper)).toBeLessThan(1e-5)
      expect(lower.quaternion.angleTo(initialLower)).toBeLessThan(1e-5)
      expect(worldPosition(hand).distanceTo(initialHand)).toBeLessThan(1e-5)
    }
    animation.reachVehicleHandle(target, 0)
    expectSampledPose()
    animation.reachVehicleHandle(target, 1)
    expect(worldPosition(hand).distanceTo(target)).toBeLessThan(1e-5)
    expect(animation.setVehiclePose('EnterVehicle', .5)).toBe(true)
    expectSampledPose()
    animation.reachVehicleHandle(target, 1)
    animation.clearVehiclePose()
    expectSampledPose()
    animation.dispose()
  })
})
