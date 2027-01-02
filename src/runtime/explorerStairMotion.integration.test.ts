import { readFileSync } from 'node:fs'
import { beforeAll, expect, it } from 'vitest'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { EXPLORER_TRAVERSAL } from '@/globalCharacters/explorer'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import type { Entity, RennWorld } from '@/types/world'
import { registerCharacterClips } from './characterAnimation'
import { RenderItemRegistry } from './renderItemRegistry'

beforeAll(async () => { await initRapier() })

async function stairScene(depth?: number, height = 1) {
  const bytes = readFileSync('public/global/characters/explorer.glb')
  const model = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
  const actor: Entity = { ...EXPLORER_TRAVERSAL.entity, transformers: [], id: 'actor', position: [0, 0.95, 0] }
  const box = (id: string, z: number, depth: number, top: number, thickness = 1): Entity => ({
    id, bodyType: 'static', position: [0, top - thickness / 2, z],
    shape: { type: 'box', width: 4, height: thickness, depth },
  })
  // A climbable wall stands on the floor, so its face reaches foot height.
  const entities = depth === undefined
    ? [actor, box('ground', 0, 6, 0), box('ledge', -5, 4, height, height)] : [actor, box('ground', 0, 6, 0),
    ...Array.from({ length: 6 }, (_, i) => box('step' + i, -3 - (i + 0.5) * depth, depth, 0.5 * (i + 1))),
    box('deck', -6 - 6 * depth, 6, 3)]
  const world: RennWorld = { version: '1.0', world: { gravity: [0, -60, 0] }, entities }
  const loaded = entities.map(entity => ({ entity, mesh: new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()) }))
  const root = loaded[0]!.mesh
  const visual = new THREE.Group()
  const bounds = new THREE.Box3().setFromObject(model.scene)
  const size = bounds.getSize(new THREE.Vector3())
  const normalized = new THREE.Group()
  normalized.scale.setScalar(1 / Math.max(size.x, size.y, size.z))
  normalized.position.copy(bounds.getCenter(new THREE.Vector3())).multiplyScalar(-normalized.scale.x)
  normalized.add(model.scene)
  visual.rotation.y = Math.PI
  visual.scale.setScalar(1.85)
  visual.add(normalized)
  root.add(visual)
  registerCharacterClips(root, model.scene, model.animations)
  const hips = model.scene.getObjectByName('Explorer_Hips')!
  const physics = await createPhysicsWorld(world, loaded)
  const registry = RenderItemRegistry.create(loaded, physics, undefined, { current: 'actor' })
  registry.get(actor.id)!.characterAnimation!.restoreGetUpState()
  return { physics, registry, model, root, hips }
}

const dt = 1 / 60

it.each([0.6, 0.8, 0.9])('keeps the rendered Explorer moving smoothly up large stairs with %s m treads', async depth => {
  const { physics, registry, model, root, hips } = await stairScene(depth)
  const samples: number[] = [], roots: number[] = []
  const feet = ['L', 'R'].map(side => ({
    bone: model.scene.getObjectByName(`Explorer_${side}_Foot`)!,
    heights: [] as number[],
  }))
  const point = new THREE.Vector3()
  try {
    for (let frame = -10; frame < 88; frame++) {
      const p = physics.getBody('actor')!.translation()
      physics.setNextKinematicPose('actor', 0, p.y, p.z - (frame < 0 ? 0 : 8 * dt), [0, 0, 0])
      physics.setCharacterMotion('actor', { jump: false, crouch: false, explorerAssist: true, explorerDrive: true, standingJumpForward: true })
      physics.step(dt)
      registry.syncFromPhysics(dt)
      for (const alpha of [0, 0.5]) {
        registry.applyInterpolatedVisualPoses(alpha)
        if (frame < 10) continue
        for (const foot of feet) foot.heights.push(foot.bone.getWorldPosition(point).y)
        roots.push(root.position.y)
        samples.push(hips.getWorldPosition(point).y)
      }
    }
    // Two display frames per physics step. A half-metre stair must not
    // move the whole rig in one frame or yank the hips back to the old tread.
    const differences = (ys: number[]) => ys.slice(1).map((y, i) => y - ys[i]!)
    const changes = differences(samples)
    expect(Math.max(...differences(roots))).toBeLessThan(0.1)
    for (const foot of feet) expect(Math.max(...differences(foot.heights).map(Math.abs))).toBeLessThan(0.3)
    expect(physics.getBody('actor')!.translation().y).toBeGreaterThan(3.8)
    expect(Math.max(...changes)).toBeLessThan(0.13)
    expect(Math.min(...changes)).toBeGreaterThan(-0.09)
  } finally { registry.clear(); physics.dispose() }
})

it.each([1, 1.5])('braces both palms on the actual %s m ledge during a forward climb', async height => {
  const { physics, registry, model, hips } = await stairScene(undefined, height)
  const hands = ['L', 'R'].map(side => model.scene.getObjectByName(`Explorer_${side}_Hand`)!)
  const feet = ['L', 'R'].map(side => model.scene.getObjectByName(`Explorer_${side}_Foot`)!)
  const heights: number[] = []
  let planted = false
  try {
    for (let frame = -10; frame < 110; frame++) {
      const p = physics.getBody('actor')!.translation()
      physics.setNextKinematicPose('actor', 0, p.y, p.z - (frame < 0 ? 0 : 8 * dt), [0, 0, 0])
      physics.setCharacterMotion('actor', { jump: false, crouch: false, explorerAssist: true, explorerDrive: true, standingJumpForward: true })
      physics.step(dt)
      registry.syncFromPhysics(dt)
      registry.applyInterpolatedVisualPoses(1)
      const m = physics.getCharacterMotionState('actor')?.mantle
      if (!m) continue
      const palms = hands.map((hand, i) => hand.localToWorld(new THREE.Vector3(i ? -0.012 : 0.012, -0.035, -0.0136)))
      const soles = feet.map(foot => foot.localToWorld(new THREE.Vector3(0, -0.13, 0.042)))
      if (m.progress > 0.15 && m.progress < 0.75) {
        for (const sole of soles) expect(sole.y).toBeGreaterThan(-0.02)
      }
      if (m.progress > 0.75 && m.progress < 0.9) {
        planted ||= soles.every(sole => Math.abs(sole.y - height) < 0.035 && sole.z < -3.1)
      }
      if (m.progress < 0.23 || m.progress > 0.55) continue
      expect(m.style).toBe('step')
      for (const [i, palm] of palms.entries()) {
        const grip = i ? m.handTargets!.right : m.handTargets!.left
        expect(palm.distanceTo(new THREE.Vector3(grip.x, grip.y, grip.z))).toBeLessThan(0.04)
      }
      heights.push(hips.getWorldPosition(new THREE.Vector3()).y)
    }
    expect(planted).toBe(true)
    expect(heights.length).toBeGreaterThan(10)
    expect(heights[heights.length - 1]! - Math.min(...heights)).toBeGreaterThan(0.15)
  } finally { registry.clear(); physics.dispose() }
})
