import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { CameraController } from './cameraController'
import { FollowCharacterVisibility } from './followCharacterVisibility'

describe('followed character fade configuration', () => {
  it('is off by default and restores materials when disabled', () => {
    const scene = new THREE.Scene()
    const material = new THREE.MeshStandardMaterial()
    const character = new THREE.Mesh(new THREE.BoxGeometry(), material)
    character.name = 'player'
    scene.add(character)
    const controller = new CameraController({
      camera: new THREE.PerspectiveCamera(), scene,
      getEntityPosition: () => new THREE.Vector3(),
      cameraConfig: { control: 'follow', mode: 'thirdPerson', target: 'player', distance: 0.3, height: 0 },
    })
    const fade = vi.spyOn(FollowCharacterVisibility.prototype, 'update')
    try {
      controller.update(1 / 60)
      expect(fade).not.toHaveBeenCalled()
      expect(character.material).toBe(material)
      controller.setConfig({ ...controller.getConfig(), fadeFollowCharacter: true })
      controller.update(1 / 60)
      expect(fade).toHaveBeenCalled()
      expect(character.material).not.toBe(material)
      controller.setConfig({ ...controller.getConfig(), fadeFollowCharacter: false })
      controller.update(1 / 60)
      expect(character.material).toBe(material)
    } finally {
      fade.mockRestore()
      controller.dispose()
      character.geometry.dispose()
      material.dispose()
    }
  })
})
