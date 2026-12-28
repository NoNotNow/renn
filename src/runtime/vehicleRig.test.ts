import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { setVehicleDoor, vehicleDoorOpenness, vehicleMarker, vehicleRootPose } from './vehicleRig'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

describe('vehicle rig', () => {
  it('respects transformed markers and rotates the door around its pivot', () => {
    const root = new THREE.Group()
    root.position.set(4, 2, 8)
    root.rotation.y = Math.PI / 2
    const marker = new THREE.Group()
    marker.name = 'VehicleSeatGround'
    marker.position.set(-1, 0, 0)
    const door = new THREE.Group()
    door.name = 'VehicleDoorPivot'
    root.add(marker, door)
    const p = vehicleMarker(root, 'VehicleSeatGround')!
    expect(p.x).toBeCloseTo(4)
    expect(p.z).toBeCloseTo(9)
    setVehicleDoor(root, 1)
    expect(door.rotation.y).toBeCloseTo(-1.12)
    setVehicleDoor(root, 0)
    expect(door.rotation.y).toBeCloseTo(0)
  })

  it('opens before seating and closes after leaving', () => {
    const outside = new THREE.Vector3(-1.5, 0, 0)
    const seat = new THREE.Vector3(-.3, 0, -.2)
    expect(vehicleRootPose(outside, seat, 0, 'EnterVehicle', 0).position.x).toBe(-1.5)
    expect(vehicleRootPose(outside, seat, 0, 'EnterVehicle', 1).position.x).toBeCloseTo(-.3)
    expect(vehicleRootPose(outside, seat, 0, 'ExitVehicle', 1).position.x).toBe(-1.5)
    expect(vehicleDoorOpenness('EnterVehicle', .5)).toBe(1)
    expect(vehicleDoorOpenness('ExitVehicle', .5)).toBe(1)
    expect(vehicleDoorOpenness('SeatedDrive', .5)).toBe(0)
  })

  it('samples vehicle clips without advancing locomotion', () => {
    const entity = new THREE.Group()
    const root = new THREE.Group()
    const bone = new THREE.Object3D()
    bone.name = 'hip'
    root.add(bone)
    entity.add(root)
    const clip = new THREE.AnimationClip('EnterVehicle', 3, [
      new THREE.NumberKeyframeTrack('hip.position[y]', [0, 3], [1, .5]),
    ])
    const idle = new THREE.AnimationClip('Idle', 1, [
      new THREE.NumberKeyframeTrack('hip.position[y]', [0, 1], [1, 1]),
    ])
    const walk = idle.clone()
    walk.name = 'Walk'
    registerCharacterClips(entity, root, [idle, walk, clip])
    const animation = CharacterAnimation.create(entity)!
    expect(animation.setVehiclePose('EnterVehicle', .5)).toBe(true)
    expect(bone.position.y).toBeCloseTo(.75)
    animation.advance(entity.position, 1)
    expect(bone.position.y).toBeCloseTo(.75)
    animation.clearVehiclePose()
    animation.advance(entity.position, .1)
    expect(bone.position.y).toBeCloseTo(1)
    animation.dispose()
  })
})
