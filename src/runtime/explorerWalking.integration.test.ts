import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { heelPivot, toePivot } from './explorerFootRoll.mjs'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

describe('explorer leisurely walking', () => {
  it.each([-1, 1])('coordinates the knees, feet and relaxed arms at walking speed %s', async direction => {
    const bytes = readFileSync('public/exampleWorlds/self_hunt_rebuild/assets/explorer.glb')
    const model = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    const root = new THREE.Group()
    root.add(model.scene)
    registerCharacterClips(root, model.scene, model.animations)
    const animation = CharacterAnimation.create(root)!
    const ground = (p: THREE.Vector3) => ({
      point: new THREE.Vector3(p.x, 0, p.z), normal: new THREE.Vector3(0, 1, 0),
    })
    const bone = (side: string, name: string) => model.scene.getObjectByName(`Explorer_${side}_${name}`)!
    const point = (side: string, name: string) => bone(side, name).getWorldPosition(new THREE.Vector3())
    const knees: number[] = [], elbows: number[] = [], opposition: number[] = []
    let contacts = 0, slip = 0, minHeight = Infinity, maxHeight = -Infinity, airborne = 0, doubleSupport = 0
    let previous: { point: THREE.Vector3; pivot: number } | null = null
    try {
      animation.advance(root.position, 1 / 120, ground)
      for (let frame = 0; frame < 600; frame++) {
        root.position.z += direction * 1.8 / 120
        animation.advance(root.position, 1 / 120, ground)
        if (frame < 120) continue
        const thigh = point('L', 'Shin').sub(point('L', 'Thigh')).normalize()
        const shin = point('L', 'Foot').sub(point('L', 'Shin')).normalize()
        knees.push(thigh.angleTo(shin))
        const arm = point('L', 'Forearm').sub(point('L', 'Arm')).normalize()
        const forearm = point('L', 'Hand').sub(point('L', 'Forearm')).normalize()
        elbows.push(arm.angleTo(forearm))
        opposition.push(arm.z * thigh.z)
        const heights = ['L', 'R'].map(side => {
          const foot = bone(side, 'Foot')
          foot.updateWorldMatrix(true, false)
          const forward = new THREE.Vector3(0, 0, 1).transformDirection(foot.matrixWorld)
          return new THREE.Vector3().fromArray(forward.y < 0 ? toePivot : heelPivot).applyMatrix4(foot.matrixWorld).y
        })
        if (heights.every(h => h > 0.01)) airborne++
        if (heights.every(h => Math.abs(h) < 0.01)) doubleSupport++
        const foot = bone('L', 'Foot')
        foot.updateWorldMatrix(true, false)
        const forward = new THREE.Vector3(0, 0, 1).transformDirection(foot.matrixWorld)
        const pivot = forward.y < 0 ? 1 : 0
        const contact = new THREE.Vector3().fromArray(pivot ? toePivot : heelPivot).applyMatrix4(foot.matrixWorld)
        minHeight = Math.min(minHeight, contact.y)
        maxHeight = Math.max(maxHeight, contact.y)
        if (previous && previous.pivot === pivot && Math.abs(contact.y) < 1e-5 && Math.abs(previous.point.y) < 1e-5) {
          contacts++
          slip = Math.max(slip, contact.distanceTo(previous.point))
        }
        previous = { point: contact, pivot }
      }
      expect(Math.min(...knees)).toBeGreaterThan(0)
      expect(Math.max(...knees)).toBeLessThan(1.2)
      expect(Math.min(...elbows)).toBeGreaterThan(0.35)
      expect(Math.max(...elbows)).toBeLessThan(1.05)
      expect(opposition.reduce((a, b) => a + b, 0) / opposition.length).toBeLessThan(-0.04)
      expect(minHeight).toBeGreaterThan(-0.008)
      expect(maxHeight).toBeGreaterThan(0.07)
      expect(maxHeight).toBeLessThan(0.18)
      expect(airborne).toBe(0)
      expect(doubleSupport).toBeGreaterThan(50)
      expect(contacts).toBeGreaterThan(30)
      expect(slip).toBeLessThan(0.004)
    } finally { animation.dispose() }
  })
})
