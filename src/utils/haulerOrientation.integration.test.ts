import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { convertZUpToYUpIfNeeded } from './normalizeModelToUnitCube'

describe('tracked hauler model orientation', () => {
  it.each([
    'public/global/characters/tracked-hauler.glb',
    'public/exampleWorlds/self_hunt_rebuild/assets/robot-hauler-guard.glb',
  ])('keeps the authored Y-up axis for %s', async path => {
    const bytes = Uint8Array.from(readFileSync(path))
    const { scene } = await new GLTFLoader().parseAsync(bytes.buffer, '')
    const hull = scene.getObjectByName('Hull')!
    const turret = scene.getObjectByName('Turret')!
    const before = turret.getWorldPosition(new THREE.Vector3()).sub(hull.getWorldPosition(new THREE.Vector3()))
    expect(before.y).toBeGreaterThan(0.5)
    convertZUpToYUpIfNeeded(scene)
    scene.updateMatrixWorld(true)
    const after = turret.getWorldPosition(new THREE.Vector3()).sub(hull.getWorldPosition(new THREE.Vector3()))
    expect(after.distanceTo(before)).toBeLessThan(1e-5)
  })
})
