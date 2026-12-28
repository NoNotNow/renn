import { beforeAll, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from './renderItemRegistry'
import { registerCharacterClips } from './characterAnimation'
import type { RennWorld } from '@/types/world'

beforeAll(async () => { await initRapier() })

it('holds controlled movement until the requested get-up clip finishes', async () => {
  const entity = {
    id: 'avatar', bodyType: 'kinematic' as const,
    shape: { type: 'capsule' as const, radius: 0.28, height: 1.85 },
    position: [0, 1, 0] as [number, number, number],
    characterController: {},
  }
  const world: RennWorld = { version: '1.0', world: { gravity: [0, 0, 0] }, entities: [entity] }
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  const model = new THREE.Group()
  const body = new THREE.Group()
  body.name = 'body'
  model.add(body)
  mesh.add(model)
  registerCharacterClips(mesh, model, [
    new THREE.AnimationClip('GetUp', 1, [
      new THREE.NumberKeyframeTrack('body.rotation[x]', [0, 1], [1.5, 0]),
    ]),
    new THREE.AnimationClip('Idle', 1, [
      new THREE.NumberKeyframeTrack('body.rotation[x]', [0, 1], [0, 0]),
    ]),
  ])
  const loaded = [{ entity, mesh }]
  const physics = await createPhysicsWorld(world, loaded)
  const registry = RenderItemRegistry.create(loaded, physics, undefined, { current: 'avatar' })
  const execute = vi.fn(() => ({}))
  registry.get('avatar')!.transformerChain = { getAll: () => [], execute } as never
  registry.markTransformerSetDirty()
  try {
    registry.executeTransformers(1 / 60)
    registry.syncFromPhysics(1 / 60)
    expect(execute).not.toHaveBeenCalled()
    expect(body.rotation.x).toBeCloseTo(1.5)
    expect(registry.requestCharacterGetUp('avatar')).toBe(true)
    registry.executeTransformers(0.5)
    registry.syncFromPhysics(0.5)
    expect(execute).not.toHaveBeenCalled()
    registry.syncFromPhysics(0.6)
    registry.syncFromPhysics(0.01)
    registry.executeTransformers(1 / 60)
    expect(execute).toHaveBeenCalledTimes(1)
  } finally {
    registry.clear()
    physics.dispose()
  }
})

it('previews get-up in Builder without a physics world', () => {
  const entity = {
    id: 'avatar', bodyType: 'kinematic' as const,
    shape: { type: 'capsule' as const, radius: 0.28, height: 1.85 },
    characterController: {},
  }
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  const model = new THREE.Group()
  const body = new THREE.Group()
  body.name = 'body'
  model.add(body)
  mesh.add(model)
  registerCharacterClips(mesh, model, [
    new THREE.AnimationClip('GetUp', 1, [
      new THREE.NumberKeyframeTrack('body.rotation[x]', [0, 1], [1.5, 0]),
    ]),
  ])
  const registry = RenderItemRegistry.create([{ entity, mesh }], null)
  try {
    expect(body.rotation.x).toBeCloseTo(1.5)
    expect(registry.requestCharacterGetUp('avatar', true)).toBe(true)
    registry.advanceCharacterPreviews(0.5)
    expect(body.rotation.x).toBeCloseTo(0.75)
    registry.advanceCharacterPreviews(0.6)
    expect(body.rotation.x).toBeCloseTo(0)
  } finally {
    registry.clear()
  }
})
