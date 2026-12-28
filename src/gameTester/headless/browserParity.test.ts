import { expect, it } from 'vitest'
import { loadAgentVerificationCarWorld } from '@/agent/fixtures/agentVerificationCarWorld'
import { buildScriptedRawInput } from '@/agent/logicVerificationHost'
import { initRapier, createPhysicsWorld } from '@/physics/rapierPhysics'
import { loadWorld } from '@/loader/loadWorld'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import { captureBrowserSnapshot } from '@/gameTester/runtime/browserState'
import { captureSnapshotEntities } from '@/gameTester/runtime/entityState'
import { restoreGameTesterHeadless } from './gameTesterHeadless'
import { AvatarSession } from '@/runtime/avatarSession'
import { createGameAPI } from '@/scripts/gameApi'
import { ScriptRunner } from '@/scripts/scriptRunner'
import { gameTesterWorldHash } from '@/gameTester/snapshot'

it('restores a browser capture into a newly initialized headless world', async () => {
  await initRapier()
  const world = loadAgentVerificationCarWorld()
  const runtimeWorld = structuredClone(world)
  const loaded = await loadWorld(runtimeWorld)
  const physics = await createPhysicsWorld(runtimeWorld, loaded.entities)
  const input = buildScriptedRawInput({ w: true, a: true })
  const registry = RenderItemRegistry.create(loaded.entities, physics, () => input, undefined, runtimeWorld.transformers, runtimeWorld.transformerPipes)
  try {
    await registry.waitForTransformerInitialization()
    physics.setLinearVelocity('car', 3, 1, -2)
    physics.setAngularVelocity('car', .1, .2, .3)
    const handles = {
      registryRef: { current: registry }, physicsRef: { current: physics }, worldRef: { current: runtimeWorld },
      rawKeyboardRef: { current: input.keys }, rawWheelRef: { current: input.wheel }, touchDriveRef: { current: null },
      timeRef: { current: 1.25 }, gameTesterTickRef: { current: 75 },
      avatarSessionRef: { current: null }, scriptRunnerRef: { current: null }, cameraCtrlRef: { current: null },
    } as unknown as SceneRuntimeHandleBag
    const snapshot = captureBrowserSnapshot(handles, null, 'test-world', world)!
    const changedSource = structuredClone(world)
    captureBrowserSnapshot(handles, null, 'test-world', changedSource)
    changedSource.entities[0]!.name = 'Changed while the editor is running'
    expect(captureBrowserSnapshot(handles, null, 'test-world', changedSource)!.worldHash)
      .toBe(gameTesterWorldHash(changedSource))
    const result = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot })
    try {
      expect(result.ok, result.warnings.join('; ')).toBe(true)
      expect(result.host).not.toBeNull()
      expect(result.host!.getStepCount()).toBe(75)
      expect(result.host!.getSimTime()).toBe(1.25)
      expect(result.host!.getGameTesterInput().keys).toMatchObject({ w: true, a: true })
      const restored = result.host!.getLiveSceneConfig()
      const entities = captureSnapshotEntities(restored.registry, restored.physicsWorld)
      expect(entities.map(({ id }) => id).sort()).toEqual(snapshot.simulation.entities.map(({ id }) => id).sort())
      for (const entity of entities) {
        const saved = snapshot.simulation.entities.find(({ id }) => id === entity.id)!
        for (const key of ['position', 'scale', 'linearVelocity', 'angularVelocity', 'quaternion'] as const) {
          expect(Boolean(entity[key])).toBe(Boolean(saved[key]))
          if (entity[key] && saved[key]) entity[key]!.forEach((value, index) => expect(value).toBeCloseTo(saved[key]![index]!, 4))
        }
      }
    } finally { result.host?.dispose() }
  } finally { registry.clear(); physics.dispose(); loaded.assetResolver?.dispose() }
})

it('continues a browser script checkpoint in a fresh headless host without spawning twice', async () => {
  await initRapier()
  const world = loadAgentVerificationCarWorld()
  const car = world.entities.find(({ id }) => id === 'car')!
  car.avatar = { enabled: true }
  car.scripts = ['update', 'spawn']
  world.scripts = {
    update: { event: 'onUpdate', source: 'ctx.progress ??= { ticks: 0 }; ctx.progress.ticks++; ctx.setScore(ctx.progress.ticks)' },
    spawn: { event: 'onSpawn', source: 'ctx.setDamage(42)' },
  }
  const runtimeWorld = structuredClone(world)
  const loaded = await loadWorld(runtimeWorld)
  const physics = await createPhysicsWorld(runtimeWorld, loaded.entities)
  const input = buildScriptedRawInput({})
  const controlled = { current: 'car' as string | null }
  const registry = RenderItemRegistry.create(loaded.entities, physics, () => input, controlled, runtimeWorld.transformers, runtimeWorld.transformerPipes)
  const time = { current: 0 }
  const avatar = new AvatarSession({ entities: runtimeWorld.entities, worldCamera: runtimeWorld.world.camera,
    getCameraController: () => null, controlledEntityIdRef: controlled })
  const game = createGameAPI(id => registry.getPosition(id), (id, x, y, z) => registry.setPositionXYZ(id, x, y, z),
    id => registry.getRotation(id), (id, x, y, z) => registry.setRotationEuler(id, x, y, z),
    id => registry.getUpVector(id), id => registry.getForwardVector(id), () => physics, () => registry,
    () => runtimeWorld.entities, time, undefined, undefined, avatar)
  const runner = new ScriptRunner(runtimeWorld, game, id => registry.get(id)?.mesh ?? null, loaded.entities, true)
  try {
    await registry.waitForTransformerInitialization()
    runner.runOnSpawn('car')
    time.current = .1
    runner.runOnUpdate(.1)
    const handles = {
      registryRef: { current: registry }, physicsRef: { current: physics }, worldRef: { current: runtimeWorld },
      rawKeyboardRef: { current: input.keys }, rawWheelRef: { current: input.wheel }, touchDriveRef: { current: null },
      timeRef: time, gameTesterTickRef: { current: 1 }, avatarSessionRef: { current: avatar },
      scriptRunnerRef: { current: runner }, cameraCtrlRef: { current: null },
    } as unknown as SceneRuntimeHandleBag
    const snapshot = captureBrowserSnapshot(handles, null, 'test-world', world)!
    const result = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot })
    try {
      expect(result.ok, result.warnings.join('; ')).toBe(true)
      expect(result.host!.captureGameTesterScripts()?.damage).toBe(42)
      time.current = .2
      runner.runOnUpdate(.1)
      result.host!.runSteps(1)
      expect(result.host!.captureGameTesterScripts()).toEqual(runner.captureGameTesterState())
      expect(result.host!.getControlledEntityId()).toBe(controlled.current)
    } finally { result.host?.dispose() }
  } finally { registry.clear(); physics.dispose(); loaded.assetResolver?.dispose() }
})
