import { beforeAll, expect, it } from 'vitest'
import * as THREE from 'three'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { registerCharacterClips } from '@/runtime/characterAnimation'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import type { RennWorld } from '@/types/world'
import { captureBrowserSnapshot, restoreBrowserSnapshot } from './browserState'
import { emptyKeyboardState } from '@/input/keyboardState'
import { setMobileDirection } from '@/input/mobileKeyboard'

beforeAll(async () => { await initRapier() })

it('releases proportional touch input when restoring a browser snapshot', async () => {
  const runtime = await createExplorer()
  try {
    const mobile = emptyKeyboardState()
    runtime.handles.mobileKeysRef = { current: mobile }
    setMobileDirection(mobile, 'wasd', { w: 0.5 })
    const snapshot = captureBrowserSnapshot(runtime.handles, null)!
    expect(restoreBrowserSnapshot(runtime.handles, null, snapshot).ok).toBe(true)
    expect(mobile).toEqual(emptyKeyboardState())
    setMobileDirection(mobile, 'wasd', { d: 0.5 })
    expect((mobile as import('@/types/transformer').MobileKeyboardState).strengths?.d).toBe(0.5)
  } finally {
    runtime.registry.clear()
    runtime.physics.dispose()
  }
})

async function createExplorer() {
  const world: RennWorld = {
    version: '1.0', world: { gravity: [0, 0, 0] },
    entities: [{
      id: 'explorer', bodyType: 'kinematic',
      shape: { type: 'capsule', radius: 0.28, height: 1.85 },
      position: [0, 1, 0], characterController: {},
    }],
  }
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  mesh.position.set(0, 1, 0)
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
  const loaded = [{ entity: world.entities[0]!, mesh }]
  const physics = await createPhysicsWorld(world, loaded)
  const registry = RenderItemRegistry.create(loaded, physics)
  const handles = {
    registryRef: { current: registry }, physicsRef: { current: physics }, worldRef: { current: world },
    rawKeyboardRef: { current: null }, rawWheelRef: { current: null },
    timeRef: { current: 0 }, avatarSessionRef: { current: null },
    scriptRunnerRef: { current: null }, cameraCtrlRef: { current: null },
    activeDebugForcesRef: { current: [] },
  } as unknown as SceneRuntimeHandleBag
  const animation = registry.get('explorer')!.characterAnimation!
  return { body, animation, handles, registry, physics, mesh }
}

it.each([
  { label: 'waiting on the floor', steps: 0, locked: true },
  { label: 'in the middle of getting up', steps: 5, locked: true },
  { label: 'already standing', steps: 30, locked: false },
])('restores an explorer $label', async ({ steps, locked }) => {
  const original = await createExplorer()
  const restored = await createExplorer()
  try {
    if (steps > 0) expect(original.registry.requestCharacterGetUp('explorer')).toBe(true)
    for (let i = 0; i < steps; i++) original.animation.advance(original.mesh.position, 0.1)
    expect(original.animation.isGetUpLocked).toBe(locked)
    const snapshot = captureBrowserSnapshot(original.handles, null)!
    // IndexedDB persistence clones the document and snapshot, then a newly built scene receives it.
    const result = restoreBrowserSnapshot(restored.handles, null, structuredClone(snapshot))
    expect(result.ok, result.warnings.join('; ')).toBe(true)
    expect(restored.animation.isGetUpLocked).toBe(locked)
    expect(restored.body.rotation.x).toBeCloseTo(original.body.rotation.x, 4)
    original.animation.advance(original.mesh.position, 0.1)
    restored.animation.advance(restored.mesh.position, 0.1)
    expect(restored.body.rotation.x).toBeCloseTo(original.body.rotation.x, 4)
  } finally {
    for (const runtime of [original, restored]) {
      runtime.registry.clear()
      runtime.physics.dispose()
    }
  }
})

it('stands up when loading an older save without get-up state', async () => {
  const original = await createExplorer()
  const restored = await createExplorer()
  try {
    original.registry.requestCharacterGetUp('explorer')
    for (let i = 0; i < 30; i++) original.animation.advance(original.mesh.position, 0.1)
    const snapshot = captureBrowserSnapshot(original.handles, null)!
    delete snapshot.simulation.entities[0]!.characterGetUp
    expect(restoreBrowserSnapshot(restored.handles, null, snapshot).ok).toBe(true)
    expect(restored.animation.isGetUpLocked).toBe(false)
    expect(restored.body.rotation.x).toBeCloseTo(0)
  } finally {
    for (const runtime of [original, restored]) { runtime.registry.clear(); runtime.physics.dispose() }
  }
})
