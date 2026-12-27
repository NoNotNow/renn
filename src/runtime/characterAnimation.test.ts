import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

function createAnimatedCharacter(withIdle = false, withRun = false) {
  const entity = new THREE.Group()
  const model = new THREE.Group()
  const limb = new THREE.Object3D()
  limb.name = 'limb'
  model.add(limb)
  entity.add(model)
  const walk = new THREE.AnimationClip('Walk', 1, [
    new THREE.NumberKeyframeTrack('limb.rotation[x]', [0, 0.5, 1], [0, 1, 0]),
  ])
  const clips = [walk]
  if (withIdle) clips.push(new THREE.AnimationClip('Idle', 1, [
    new THREE.NumberKeyframeTrack('limb.rotation[x]', [0, 1], [0, 0]),
  ]))
  if (withRun) clips.push(new THREE.AnimationClip('Run', 1, [
    new THREE.NumberKeyframeTrack('limb.position[y]', [0, 1], [1, 1]),
  ]))
  registerCharacterClips(entity, model, clips)
  return { entity, limb, animation: CharacterAnimation.create(entity)! }
}

describe('character animation', () => {
  it('only advances locomotion while the character actually moves', () => {
    const { entity, limb, animation } = createAnimatedCharacter()
    animation.advance(entity.position, 0.1)
    expect(limb.rotation.x).toBeCloseTo(0)
    entity.position.x += 0.15
    animation.advance(entity.position, 0.1)
    expect(limb.rotation.x).toBeGreaterThan(0.1)
    const stopped = limb.rotation.x
    animation.advance(entity.position, 0.1)
    expect(limb.rotation.x).toBeCloseTo(stopped)
    animation.dispose()
  })

  it('blends toward idle when blocked and ignores teleports', () => {
    const { entity, limb, animation } = createAnimatedCharacter(true)
    entity.position.x += 0.15
    animation.advance(entity.position, 0.1)
    expect(limb.rotation.x).toBeGreaterThan(0)
    for (let i = 0; i < 10; i++) animation.advance(entity.position, 0.1)
    expect(limb.rotation.x).toBeLessThan(0.001)
    entity.position.x += 20
    animation.advance(entity.position, 0.1)
    expect(limb.rotation.x).toBeLessThan(0.001)
    animation.dispose()
  })

  it('keeps independently animated instances separate', () => {
    const a = createAnimatedCharacter()
    const b = createAnimatedCharacter()
    a.entity.position.z += 0.15
    a.animation.advance(a.entity.position, 0.1)
    expect(a.limb.rotation.x).toBeGreaterThan(0)
    expect(b.limb.rotation.x).toBe(0)
    a.animation.dispose()
    b.animation.dispose()
  })

  it('uses the run clip at sprint speed and returns to idle when stopped', () => {
    const { entity, limb, animation } = createAnimatedCharacter(true, true)
    for (let i = 0; i < 20; i++) {
      entity.position.z += 0.18
      animation.advance(entity.position, 0.1)
    }
    expect(limb.position.y).toBeCloseTo(0)
    for (let i = 0; i < 20; i++) {
      entity.position.z += 0.8
      animation.advance(entity.position, 0.1)
    }
    expect(limb.position.y).toBeGreaterThan(0.99)
    for (let i = 0; i < 20; i++) animation.advance(entity.position, 0.1)
    expect(limb.position.y).toBeLessThan(0.001)
    animation.dispose()
  })

  it('uses the rig walking speed to match cadence and delay the run blend', () => {
    const { entity, limb, animation } = createAnimatedCharacter(false, true)
    animation.dispose()
    const model = entity.children[0]
    model.userData.characterRig = { walkReferenceSpeed: 2.5 }
    const calibrated = CharacterAnimation.create(entity)!
    entity.position.z += 0.3
    calibrated.advance(entity.position, 0.1)
    // The walk track advances 0.12 s at 3 m/s, and sprint has not started.
    expect(limb.rotation.x).toBeCloseTo(0.24, 4)
    for (let i = 0; i < 20; i++) {
      entity.position.z += 0.3
      calibrated.advance(entity.position, 0.1)
    }
    expect(limb.position.y).toBeCloseTo(0)
    calibrated.dispose()
  })

  it('returns no player for models without clips', () => {
    expect(CharacterAnimation.create(new THREE.Group())).toBeNull()
  })
})
