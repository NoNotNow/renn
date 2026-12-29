import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

async function pivotTrace(direction: number, radians: number) {
  const bytes = readFileSync('public/exampleWorlds/self_hunt_rebuild/assets/explorer.glb')
  const buffer = new ArrayBuffer(bytes.length)
  new Uint8Array(buffer).set(bytes)
  const model = await new GLTFLoader().parseAsync(buffer, '')
  const entity = new THREE.Group()
  model.scene.rotation.y = Math.PI
  entity.add(model.scene)
  registerCharacterClips(entity, model.scene, model.animations)
  const animation = CharacterAnimation.create(entity)!
  const feet = ['L', 'R'].map(side => model.scene.getObjectByName(`Explorer_${side}_Foot`)!)
  const ground = (p: THREE.Vector3) => ({
    point: new THREE.Vector3(p.x, 0, p.z), normal: new THREE.Vector3(0, 1, 0),
  })
  const toe = (foot: THREE.Object3D) => {
    foot.updateWorldMatrix(true, false)
    return new THREE.Vector3(0, -0.13, 0.088).applyMatrix4(foot.matrixWorld)
  }
  const dt = 1 / 60
  const trace: THREE.Vector3[][] = []
  animation.advance(entity.position, dt, ground)
  try {
    for (let frame = 0; frame < Math.ceil(radians / (2.4 * dt)) + 40; frame++) {
      entity.rotation.y = direction * Math.min(radians, (frame + 1) * 2.4 * dt)
      animation.advance(entity.position, dt, ground)
      trace.push(feet.map(toe))
    }
    return trace
  } finally { animation.dispose() }
}

describe('explorer in-place pivots', () => {
  it.each([-1, 1])('uses a stable forefoot and alternating steps for a full turn (%s)', async direction => {
    const trace = await pivotTrace(direction, Math.PI * 2)
    const support = direction > 0 ? 0 : 1
    // The first short turn stays on the same forefoot.
    const first = trace[0]![support]!
    for (const frame of trace.slice(1, 5)) expect(frame[support]!.distanceTo(first)).toBeLessThan(0.012)
    for (let frame = 1; frame < trace.length; frame++) {
      expect(Math.min(...trace[frame]!.map((p, side) =>
        p.y < 0.015 ? p.distanceTo(trace[frame - 1]![side]!) : Infinity))).toBeLessThan(0.012)
    }
    // A long turn must reposition both feet instead of twisting one leg indefinitely.
    for (let side = 0; side < 2; side++) {
      const positions = trace.map(frame => frame[side]!)
      expect(Math.max(...positions.map(p => p.distanceTo(positions[0]!)))).toBeGreaterThan(0.08)
      expect(Math.max(...positions.map(p => p.y))).toBeGreaterThan(0.035)
      const plantedFrames = positions.slice(1).filter((p, i) =>
        p.y < 0.015 && p.distanceTo(positions[i]!) < 0.008)
      expect(plantedFrames.length).toBeGreaterThan(10)
    }
    // At rest the soles return to the floor.
    for (const p of trace[trace.length - 1]!) expect(p.y).toBeLessThan(0.035)
  })
})
