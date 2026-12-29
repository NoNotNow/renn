import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { toePivot } from '@/runtime/explorerFootRoll.mjs'
import { ExplorerFootPlant } from '@/runtime/explorerFootPlant'

async function loadExplorer() {
  const bytes = readFileSync('public/exampleWorlds/self_hunt_rebuild/assets/explorer.glb')
  return new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
}

function sole(root: THREE.Object3D, side: 'L' | 'R') {
  const foot = root.getObjectByName(`Explorer_${side}_Foot`)!
  foot.updateWorldMatrix(true, false)
  return new THREE.Vector3().fromArray(toePivot).applyMatrix4(foot.matrixWorld)
}

describe('measured explorer gait', () => {
  it('raises the swing sole and holds the stance sole during forward and reverse travel', async () => {
    const model = await loadExplorer()
    const root = new THREE.Group()
    root.add(model.scene)
    const mixer = new THREE.AnimationMixer(model.scene)
    const walk = model.animations.find(clip => clip.name === 'Walk')!
    const action = mixer.clipAction(walk).play()
    const pose = (phase: number) => {
      action.time = phase * walk.duration
      mixer.update(0)
    }
    pose(0)
    const stanceHeight = sole(root, 'L').y
    pose(0.5)
    expect(sole(root, 'L').y).toBeGreaterThan(stanceHeight + 0.06)
    pose(0)
    const plant = ExplorerFootPlant.create(model.scene)!
    expect(plant).not.toBeNull()
    const ground = (p: THREE.Vector3) => ({
      point: new THREE.Vector3(p.x, 0, p.z),
      normal: new THREE.Vector3(0, 1, 0),
    })
    plant.advance(0, 1, ground, 1 / 60)
    plant.apply(0, 1, ground)
    const anchor = sole(root, 'L')
    for (const phase of [0.01, 0.02, 0.01, 0]) {
      plant.reset()
      root.position.z = phase * 1.55
      pose(phase)
      plant.advance(phase, 1, ground, 1 / 60)
      plant.apply(phase, 1, ground)
      expect(sole(root, 'L').distanceTo(anchor)).toBeLessThan(0.0001)
    }
    plant.clear()
    mixer.stopAllAction()
  })
})
