import { expect, it } from 'vitest'
import * as THREE from 'three'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

it('can finish waking up after restoring a seated vehicle pose and exiting', () => {
  const entity = new THREE.Group()
  const model = new THREE.Group()
  const limb = new THREE.Object3D()
  limb.name = 'limb'
  model.add(limb)
  entity.add(model)
  const clips = ['GetUp', 'Walk', 'Idle', 'SeatedDrive', 'ExitVehicle'].map(name =>
    new THREE.AnimationClip(name, 1, [
      new THREE.NumberKeyframeTrack('limb.rotation[x]', [0, 1], [0, 1]),
    ]),
  )
  registerCharacterClips(entity, model, clips)
  const animation = CharacterAnimation.create(entity)!
  try {
    // A freshly loaded model starts in GetUp's waiting pose. Game Tester
    // restores a seated save by sampling the vehicle animation on that model.
    expect(animation.setVehiclePose('SeatedDrive', 0)).toBe(true)
    expect(animation.setVehiclePose('ExitVehicle', 1)).toBe(true)
    animation.clearVehiclePose()

    // A fresh movement key requests get-up. It must actually finish so the
    // controlled explorer's transformer chain can run again.
    if (animation.isGetUpLocked) expect(animation.requestGetUp()).toBe(true)
    for (let frame = 0; frame < 120; frame++) animation.advance(entity.position, 1 / 60)
    expect(animation.isGetUpLocked).toBe(false)
  } finally {
    animation.dispose()
  }
})
