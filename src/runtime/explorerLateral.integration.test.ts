import type { RennWorld } from '@/types/world'
import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { CharacterAnimation, registerCharacterClips } from './characterAnimation'

async function lateralTrace(speed: number, direction: number, velocity?: (frame: number) => number | [number, number]) {
  const bytes = readFileSync('public/global/characters/explorer-source.glb')
  const buffer = new ArrayBuffer(bytes.length)
  new Uint8Array(buffer).set(bytes)
  const model = await new GLTFLoader().parseAsync(buffer, '')
  model.scene.rotation.y = Math.PI
  const entity = new THREE.Group()
  entity.add(model.scene)
  registerCharacterClips(entity, model.scene, model.animations)
  const animation = CharacterAnimation.create(entity)!
  const feet = ['L', 'R'].map(side => model.scene.getObjectByName(`Explorer_${side}_Foot`)!)
  const ground = (p: THREE.Vector3) => ({ point: new THREE.Vector3(p.x, 0, p.z), normal: new THREE.Vector3(0, 1, 0) })
  const frames: THREE.Vector3[][] = []
  try {
    animation.advance(entity.position, 1 / 60, ground)
    for (let frame = 0; frame < 360; frame++) {
      const movement = velocity?.(frame) ?? direction * speed
      const [x, z] = typeof movement === 'number' ? [movement, 0] : movement
      entity.position.x += x! / 60
      entity.position.z += z! / 60
      animation.advance(entity.position, 1 / 60, ground)
      frames.push(feet.map(foot => {
        foot.updateWorldMatrix(true, false)
        return new THREE.Vector3(0, -0.13, 0.042).applyMatrix4(foot.matrixWorld)
      }))
    }
  } finally { animation.dispose() }
  return frames
}

function peaks(frames: THREE.Vector3[][], side: number) {
  const result: number[] = []
  for (let i = 31; i < frames.length - 1; i++) {
    const y = frames[i]![side]!.y
    if (y > 0.045 && y >= frames[i-1]![side]!.y && y > frames[i+1]![side]!.y) {
      const last = result.at(-1)
      if (last !== undefined && i - last < 10) {
        if (y > frames[last]![side]!.y) result[result.length-1] = i
      } else result.push(i)
    }
  }
  return result
}

describe('explorer lateral gait', () => {
  it.each([[-1, 0.9], [1, 0.9], [-1, 2.52], [1, 2.52]])('steps regularly without crossing the feet in direction %s at %s m/s', async (direction, speed) => {
    const frames = await lateralTrace(speed!, direction!)
    const minSeparation = Math.min(...frames.slice(30).map(feet => feet[1]!.x - feet[0]!.x))
    const cycles = [0, 1].map(side => peaks(frames, side))
    const intervals = cycles.map(p => p.slice(1).map((f, i) => f - p[i]!))
    expect(minSeparation).toBeGreaterThan(0.06)
    let plantedFrames = 0
    for (let frame = 31; frame < frames.length; frame++) {
      for (let side = 0; side < 2; side++) {
        const previous = frames[frame - 1]![side]!
        const current = frames[frame]![side]!
        expect(current.y).toBeGreaterThan(-0.015)
        if (Math.abs(previous.y) < 0.00001 && Math.abs(current.y) < 0.00001) {
          expect(current.distanceTo(previous)).toBeLessThan(0.003)
          plantedFrames++
        }
      }
    }
    expect(plantedFrames).toBeGreaterThan(40)
    for (const times of intervals) {
      expect(times.length).toBeGreaterThan(3)
      expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(3)
    }
  })

  it('settles and reverses without snapping the feet', async () => {
    const frames = await lateralTrace(2.52, 1, frame => {
      if (frame < 90) return 2.52
      if (frame < 99) return 2.52 * (99 - frame) / 9
      if (frame < 155) return 0
      if (frame < 171) return -2.52 * (frame - 155) / 16
      return -2.52
    })
    let largest = 0
    for (let frame = 70; frame < 200; frame++) {
      for (let side = 0; side < 2; side++) {
        largest = Math.max(largest, frames[frame]![side]!.distanceTo(frames[frame-1]![side]!))
      }
    }
    expect(largest).toBeLessThan(0.25)
    for (const feet of frames.slice(145, 155)) {
      expect(Math.max(...feet.map(foot => foot.y))).toBeLessThan(0.04)
    }
  })


  it('transitions from lateral to forward movement without snapping', async () => {
    const frames = await lateralTrace(2.52, 1, frame => {
      const t = Math.max(0, Math.min(1, (frame - 90) / 25))
      return [2.52 * (1 - t), -1.8 * t]
    })
    let largest = 0
    for (let frame = 80; frame < 145; frame++) {
      for (let side = 0; side < 2; side++) {
        largest = Math.max(largest, frames[frame]![side]!.distanceTo(frames[frame-1]![side]!))
      }
    }
    expect(largest).toBeLessThan(0.25)
  })


  it.each(['lateral', 'forward'] as const)('starts and stops %s smoothly at low speed', async mode => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
    const config = world.transformers!['explorer-fast-walking']
    const transform = new Function(`${config.code}; return transform`)()
    const state = {}
    const speeds: number[] = []
    const frames = await lateralTrace(0, 1, frame => {
      const result = transform({ isControlled: true, actions: {
        forward: mode === 'forward' && frame < 140 ? 1 : 0,
        strafe_right: mode === 'lateral' && frame < 140 ? 1 : 0,
      }, position: [0, 0, 0], quaternion: [0, 0, 0, 1] }, 1 / 60, config.params, state, {})
      const p = result.setPose?.position ?? [0, 0, 0]
      speeds.push(Math.hypot(p[0], p[2]) * 60)
      return [p[0] * 60, p[2] * 60]
    })
    let largest = 0
    for (let frame = 2; frame < 300; frame++) {
      if (Math.max(...speeds.slice(frame-2, frame+1)) > 1) continue
      for (let side = 0; side < 2; side++) {
        const acceleration = frames[frame]![side]!.clone().add(frames[frame-2]![side]!)
          .addScaledVector(frames[frame-1]![side]!, -2).length()
        largest = Math.max(largest, acceleration)
      }
    }
    expect(largest).toBeLessThan(0.045)
    for (const feet of frames.slice(290, 300)) {
      expect(Math.max(...feet.map(foot => foot.y))).toBeLessThan(0.04)
    }
  })


  it('can interrupt a side step with forward and reverse input', async () => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
    const config = world.transformers!['explorer-fast-walking']
    const transform = new Function(`${config.code}; return transform`)()
    const state = {}
    const frames = await lateralTrace(0, 1, frame => {
      const result = transform({ isControlled: true, actions: {
        strafe_right: frame < 90 ? 1 : 0,
        forward: frame >= 90 && frame < 180 ? 1 : 0,
        strafe_left: frame >= 180 && frame < 270 ? 1 : 0,
        backward: frame >= 270 ? 1 : 0,
      }, position: [0, 0, 0], quaternion: [0, 0, 0, 1] }, 1 / 60, config.params, state, {})
      const p = result.setPose?.position ?? [0, 0, 0]
      return [p[0] * 60, p[2] * 60]
    })
    for (let frame = 2; frame < frames.length; frame++) {
      for (let side = 0; side < 2; side++) {
        // The faster Self Hunt runner covers more ground per frame.
        expect(frames[frame]![side]!.distanceTo(frames[frame-1]![side]!)).toBeLessThan(0.38)
      }
    }
  })


  it.each((['left', 'right', 'forward', 'backward'] as const).flatMap(direction =>
    [1, 4, 12, 24].map(frames => ({ direction, frames }))))('keeps $direction foot adjustments proportional to a $frames-frame nudge', async ({ direction, frames: count }) => {
    const speed = 0.3
    const distance = speed * count / 60
    const frames = await lateralTrace(0, 1, frame => {
      const v = frame < count ? speed : 0
      return direction === 'left' ? [-v, 0] : direction === 'right' ? [v, 0]
        : direction === 'forward' ? [0, -v] : [0, v]
    })
    let excursion = 0, lift = 0
    for (const feet of frames.slice(1, 150)) for (let side = 0; side < 2; side++) {
      const foot = feet[side]!, start = frames[0]![side]!
      excursion = Math.max(excursion, Math.hypot(foot.x - start.x, foot.z - start.z))
      lift = Math.max(lift, foot.y)
    }
    expect(excursion).toBeLessThan(distance * 1.6 + 0.025)
    expect(lift).toBeLessThan(distance * 0.35 + 0.012)
  })

})
