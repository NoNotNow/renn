import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

function createCharacter() {
  const entity = new THREE.Group()
  const model = new THREE.Group()
  const body = new THREE.Object3D()
  body.name = 'body'
  model.add(body)
  entity.add(model)
  const getUp = new THREE.AnimationClip('GetUp', 2, [
    new THREE.NumberKeyframeTrack('body.rotation[x]', [0, 1, 2], [1.5, 0.75, 0]),
  ])
  const idle = new THREE.AnimationClip('Idle', 1, [
    new THREE.NumberKeyframeTrack('body.rotation[x]', [0, 1], [0, 0]),
  ])
  const walk = new THREE.AnimationClip('Walk', 1, [
    new THREE.NumberKeyframeTrack('body.rotation[x]', [0, 1], [0.2, 0.2]),
  ])
  registerCharacterClips(entity, model, [getUp, idle, walk])
  return { entity, body, animation: CharacterAnimation.create(entity)! }
}

describe('character get-up animation', () => {
  it('starts prone, plays once while stationary, and settles into idle', () => {
    const { entity, body, animation } = createCharacter()
    expect(body.rotation.x).toBeCloseTo(1.5)
    animation.advance(entity.position, 1)
    expect(body.rotation.x).toBeCloseTo(0.75)
    for (let i = 0; i < 50; i++) animation.advance(entity.position, 0.1)
    expect(body.rotation.x).toBeCloseTo(0)
    animation.dispose()
  })

  it('blends out the get-up animation when the character starts moving', () => {
    const { entity, body, animation } = createCharacter()
    for (let i = 0; i < 10; i++) {
      entity.position.x += 0.15
      animation.advance(entity.position, 0.1)
    }
    expect(body.rotation.x).toBeCloseTo(0.2)
    for (let i = 0; i < 20; i++) animation.advance(entity.position, 0.1)
    expect(body.rotation.x).toBeCloseTo(0)
    animation.dispose()
  })
})
