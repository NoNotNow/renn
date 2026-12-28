import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

async function explorer() {
  const bytes = readFileSync('public/exampleWorlds/self_hunt_rebuild/assets/explorer.glb')
  const buffer = new ArrayBuffer(bytes.length)
  new Uint8Array(buffer).set(bytes)
  const gltf = await new GLTFLoader().parseAsync(buffer, '')
  const entity = new THREE.Group()
  entity.add(gltf.scene)
  registerCharacterClips(entity, gltf.scene, gltf.animations)
  const animation = CharacterAnimation.create(entity)!
  const sole = (side: string) => {
    const foot = gltf.scene.getObjectByName(`Explorer_${side}_Foot`)!
    foot.updateWorldMatrix(true, false)
    return new THREE.Vector3(0, -0.13, 0.042).applyMatrix4(foot.matrixWorld)
  }
  const ground = (p: THREE.Vector3) => ({
    point: new THREE.Vector3(p.x, 0, p.z), normal: new THREE.Vector3(0, 1, 0),
  })
  return { entity, model: gltf.scene, animation, sole, ground }
}

describe('exported explorer steering animation', () => {
  it('keeps fast turning poses finite and lifts the feet', async () => {
    const { entity, animation, sole, ground } = await explorer()
    const dt = 1 / 60
    let highest = 0
    try {
      animation.advance(entity.position, dt, ground)
      for (let i = 0; i < 180; i++) {
        const heading = entity.rotation.y + 2.4 * dt / 2
        entity.position.x += Math.sin(heading) * 7.2 * dt
        entity.position.z += Math.cos(heading) * 7.2 * dt
        entity.rotation.y += 2.4 * dt
        animation.advance(entity.position, dt, ground)
        const feet = [sole('L'), sole('R')]
        expect(feet.every(p => p.toArray().every(Number.isFinite))).toBe(true)
        highest = Math.max(highest, ...feet.map(p => p.y))
      }
      expect(highest).toBeGreaterThan(0.06)
    } finally { animation.dispose() }
  })

  for (const turn of [-1, 1]) {
    it(`leans the running torso into a turn ${turn} at a rotated heading`, async () => {
      const { entity, model, animation, ground } = await explorer()
      const chest = model.getObjectByName('Explorer_Chest')!
      const dt = 1 / 60
      let inward = 0
      // The shipped explorer has a 180-degree model rotation on its entity.
      model.rotation.y = Math.PI
      entity.rotation.y = 1.1
      try {
        animation.advance(entity.position, dt, ground)
        for (let i = 0; i < 180; i++) {
          const midpoint = entity.rotation.y + turn * 1.5 * dt / 2
          entity.position.x -= Math.sin(midpoint) * 5 * dt
          entity.position.z -= Math.cos(midpoint) * 5 * dt
          entity.rotation.y += turn * 1.5 * dt
          animation.advance(entity.position, dt, ground)
          if (i > 120) {
            const up = new THREE.Vector3(0, 1, 0).applyQuaternion(chest.getWorldQuaternion(new THREE.Quaternion()))
            const side = new THREE.Vector3(-1, 0, 0).applyQuaternion(entity.quaternion)
            inward += turn * up.dot(side) / 59
          }
        }
        expect(inward).toBeGreaterThan(0.07)
        expect(inward).toBeLessThan(0.2)
      } finally { animation.dispose() }
    })
  }

  for (const direction of [-1, 1]) {
    it(`lifts and replants feet during lateral motion and a pivot ${direction}`, async () => {
      const { entity, animation, sole, ground } = await explorer()
      const dt = 1 / 60
      let highest = 0
      try {
        animation.advance(entity.position, dt, ground)
        for (let i = 0; i < 80; i++) {
          if (i < 40) entity.position.x += direction * 0.015
          else entity.rotation.y += direction * 0.04
          animation.advance(entity.position, dt, ground)
          highest = Math.max(highest, sole('L').y, sole('R').y)
          const before = sole('L')
          animation.refreshFootPlant(ground)
          expect(sole('L').distanceTo(before)).toBeLessThan(1e-6)
        }
        expect(highest).toBeGreaterThan(0.045)
      } finally {
        animation.dispose()
      }
    })
  }
})
