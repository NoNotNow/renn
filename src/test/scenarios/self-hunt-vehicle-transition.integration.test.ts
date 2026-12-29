import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createPhysicsWorld, initRapier, type PhysicsWorld } from '@/physics/rapierPhysics'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { AvatarSession } from '@/runtime/avatarSession'
import { createGameAPI, type GameAPI } from '@/scripts/gameApi'
import { ScriptRunner } from '@/scripts/scriptRunner'
import { createTransformerChain } from '@/transformers/transformerRegistry'
import type { EntityWorldPoseGetter, RawInput } from '@/types/transformer'
import type { Entity, RennWorld } from '@/types/world'
import { captureBrowserSnapshot, restoreBrowserSnapshot } from '@/gameTester/runtime/browserState'
import type { GameTesterSnapshot } from '@/gameTester/snapshot'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'

const directory = 'public/exampleWorlds/self_hunt_rebuild'
const EXPLORER = 'explorer-player'
const CAR = 'plaza-coupe'
const DT = 1 / 60

beforeAll(async () => { await initRapier() })

interface Harness {
  entities: Entity[]
  physics: PhysicsWorld
  registry: RenderItemRegistry
  session: AvatarSession
  api: GameAPI
  runner: ScriptRunner
  raw: RawInput
  frame: (count?: number) => void
  /** Mimics sceneRuntimeSessionFrame: any keydown asks the current avatar to stand up. */
  keyDown: (key: keyof RawInput['keys']) => void
  keyUp: (key: keyof RawInput['keys']) => void
  pressInteraction: () => void
  standUp: () => number
  /** Collects the shrine key, walks up to the driver door and boards with E. */
  boardAtDoor: (options?: { walkingKeys?: (keyof RawInput['keys'])[] }) => void
  leaveCar: () => void
  explorerItem: () => ReturnType<RenderItemRegistry['get']>
  explorerDistance: (from: [number, number, number]) => number
  carPose: () => { position: [number, number, number]; yaw: number }
  scriptState: () => Record<string, unknown>
  rebuildCarChain: () => Promise<void>
  saveGame: () => GameTesterSnapshot
  loadGame: (snapshot: GameTesterSnapshot) => void
  dispose: () => void
}

async function createHarness(): Promise<Harness> {
  const original = resolveGlobalCharacters(JSON.parse(readFileSync(directory + '/world.json', 'utf8')) as RennWorld)
  const ids = ['ground', EXPLORER, CAR, 'self-hunt-fox-guide', 'self-hunt-shrine-key']
  const entities = ids.map((id) => structuredClone(original.entities.find((e) => e.id === id)!))
  const world: RennWorld = {
    version: '1.0',
    world: { ...original.world },
    entities,
    scripts: original.scripts,
    transformers: original.transformers,
  }
  const loaded = await Promise.all(entities.map(async (entity) => {
    if (entity.id === EXPLORER || entity.id === CAR) {
      const asset = entity.id === EXPLORER ? 'explorer-wakeup.glb' : 'plaza-coupe.glb'
      const bytes = Uint8Array.from(readFileSync(entity.id === EXPLORER ? 'public/global/characters/explorer.glb' : directory + '/assets/' + asset)).buffer
      const gltf = await new GLTFLoader().parseAsync(bytes, '')
      const resolver = { loadModel: async () => gltf } as unknown as DisposableAssetResolver
      const mesh = await buildEntityMesh(entity.shape, undefined, entity.position ?? [0, 0, 0],
        entity.rotation ?? [0, 0, 0], entity.scale ?? [1, 1, 1], resolver, entity.model,
        entity.modelPosition, entity.modelRotation, entity.modelScale)
      return { entity, mesh }
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    mesh.position.fromArray(entity.position ?? [0, 0, 0])
    mesh.rotation.set(...(entity.rotation ?? [0, 0, 0]))
    return { entity, mesh }
  }))

  const raw: RawInput = {
    keys: {
      w: false, a: false, s: false, d: false, space: false, shift: false,
      arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false,
    },
    wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
    lookYaw: 0,
  }
  const getter = () => raw
  const physics = await createPhysicsWorld(world, loaded)
  const controlled = { current: EXPLORER as string | null }
  const registry = RenderItemRegistry.create(loaded, physics, getter, controlled, world.transformers)
  for (const entity of entities) {
    if (!entity.transformers?.length) continue
    const configs = entity.transformers.map((id) => world.transformers![id]!)
    const chain = await createTransformerChain(configs, getter, entity,
      (id) => (registry as unknown as { getEntityWorldPoseForTransformers: EntityWorldPoseGetter })
        .getEntityWorldPoseForTransformers(id), controlled)
    const item = registry.get(entity.id)
    if (chain && item) item.transformerChain = chain
  }
  registry.markTransformerSetDirty()

  const session = new AvatarSession({
    entities, worldCamera: world.world.camera, getCameraController: () => null,
    controlledEntityIdRef: controlled,
  })
  const api = createGameAPI(
    (id) => registry.getPosition(id),
    (id, x, y, z) => registry.setPosition(id, [x, y, z]),
    (id) => registry.getRotation(id),
    (id, x, y, z) => registry.setRotation(id, [x, y, z]),
    (id) => registry.getUpVector(id),
    (id) => registry.getForwardVector(id),
    () => physics, () => registry, entities, { current: 0 }, undefined, undefined, session,
  )
  const runner = new ScriptRunner(world, api, () => null, loaded, true)
  const handles = {
    registryRef: { current: registry }, physicsRef: { current: physics }, worldRef: { current: world },
    rawKeyboardRef: { current: raw.keys }, rawWheelRef: { current: raw.wheel }, touchDriveRef: { current: null },
    timeRef: { current: 0 }, gameTesterTickRef: { current: 0 },
    avatarSessionRef: { current: session }, scriptRunnerRef: { current: runner },
    cameraCtrlRef: { current: null }, activeDebugForcesRef: { current: [] },
  } as unknown as SceneRuntimeHandleBag

  const frame = (count = 1) => {
    for (let i = 0; i < count; i++) {
      handles.timeRef.current += DT
      handles.gameTesterTickRef!.current++
      registry.executeTransformers(DT)
      physics.step(DT)
      registry.syncFromPhysics(DT)
      runner.runOnUpdate(DT)
    }
  }
  const keyDown = (key: keyof RawInput['keys']) => {
    raw.keys[key] = true
    const avatarId = session.getCurrentAvatarId()
    if (avatarId) registry.requestCharacterGetUp(avatarId)
  }
  const keyUp = (key: keyof RawInput['keys']) => { raw.keys[key] = false }
  const pressInteraction = () => {
    session.setInteractionDown(true)
    frame(1)
    session.setInteractionDown(false)
    frame(1)
  }
  const explorerItem = () => registry.get(EXPLORER)
  /** Rebuilds the vehicle chain, as the app does whenever entity configs are re-synced. */
  const rebuildCarChain = async () => {
    const configs = (entities.find((e) => e.id === CAR)?.transformers ?? []).map((id) => world.transformers![id]!)
    registry.syncEntityTransformers(CAR, configs)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  /** Holds W until the get-up clip finished; returns the frames spent lying down. */
  const standUp = () => {
    keyDown('w')
    let frames = 0
    while (explorerItem()?.characterAnimation?.isGetUpLocked && frames < 600) {
      frame(1)
      frames++
    }
    keyUp('w')
    frame(2)
    return frames
  }
  const collectKey = () => {
    const key = entities.find((e) => e.id === 'self-hunt-shrine-key')!.position!
    registry.setPosition(EXPLORER, [key[0], 1.1, key[2]])
    frame(2)
  }
  const boardAtDoor = (options: { walkingKeys?: (keyof RawInput['keys'])[] } = {}) => {
    collectKey()
    const door = api.getVehicleDoorPosition(CAR)!
    const car = api.getPosition(CAR)!
    const outX = door[0] - car[0]
    const outZ = door[2] - car[2]
    const length = Math.hypot(outX, outZ) || 1
    const startX = door[0] + (outX / length) * 1.6
    const startZ = door[2] + (outZ / length) * 1.6
    registry.setPosition(EXPLORER, [startX, door[1] + 0.1, startZ])
    // Face the driver door so the walking keys carry the astronaut into it.
    registry.setRotation(EXPLORER, [0, Math.atan2(-(door[0] - startX), -(door[2] - startZ)), 0])
    frame(2)
    const walkingKeys = options.walkingKeys ?? []
    for (const key of walkingKeys) keyDown(key)
    if (walkingKeys.length) frame(10)
    pressInteraction()
    frame(240)
  }
  const leaveCar = () => {
    frame(30)
    pressInteraction()
    frame(240)
  }
  const carPose = () => {
    const p = api.getPosition(CAR)!
    const rotation = api.getRotation(CAR)!
    return { position: [p[0], p[1], p[2]] as [number, number, number], yaw: rotation[1] }
  }
  const explorerDistance = (from: [number, number, number]) => {
    const p = api.getPosition(EXPLORER)!
    return Math.hypot(p[0] - from[0], p[2] - from[2])
  }
  const scriptState = () => {
    const entry = (runner as unknown as { onUpdateEntries: { ctx: Record<string, unknown> }[] })
      .onUpdateEntries[0]
    return (entry?.ctx.selfHuntEncounter ?? {}) as Record<string, unknown>
  }
  const dispose = () => {
    physics.dispose()
    for (const { mesh } of loaded) {
      mesh.geometry.dispose()
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose()
    }
  }

  // Prime the Rapier query index before the first character movement.
  physics.step(DT)
  registry.syncFromPhysics(DT)
  return {
    entities, physics, registry, session, api, runner, raw, frame, keyDown, keyUp,
    pressInteraction, standUp, boardAtDoor, leaveCar, explorerItem, explorerDistance,
    carPose, scriptState, rebuildCarChain, dispose,
    saveGame: () => captureBrowserSnapshot(handles, null, 'self_hunt_rebuild', world)!,
    loadGame: snapshot => {
      const result = restoreBrowserSnapshot(handles, null, structuredClone(snapshot))
      expect(result.ok, result.warnings.join('; ')).toBe(true)
    },
  }
}

describe('self hunt vehicle transition', () => {
  it('restores a driven car and lets the explorer move with keys and arrows after exiting', async () => {
    const original = await createHarness()
    const restored = await createHarness()
    try {
      original.standUp()
      original.boardAtDoor()
      expect(original.session.getCurrentAvatarId()).toBe(CAR)
      original.keyDown('w')
      original.frame(90)
      original.keyUp('w')
      original.frame(600)
      const saved = original.saveGame()
      expect(saved.simulation.activeAvatarId).toBe(CAR)
      restored.loadGame(saved)
      expect(restored.session.getCurrentAvatarId()).toBe(CAR)
      restored.leaveCar()
      expect(restored.session.getCurrentAvatarId()).toBe(EXPLORER)
      expect(restored.explorerItem()!.characterAnimation?.isGetUpLocked).toBe(false)

      for (const key of ['w', 's', 'arrowLeft', 'arrowRight'] as const) {
        const start: [number, number, number] = [...restored.api.getPosition(EXPLORER)!]
        restored.keyDown(key)
        restored.frame(40)
        restored.keyUp(key)
        expect(restored.explorerDistance(start), key).toBeGreaterThan(0.3)
      }
      for (const key of ['a', 'd'] as const) {
        const start = restored.api.getForwardVector(EXPLORER)!
        restored.keyDown(key)
        restored.frame(40)
        restored.keyUp(key)
        const end = restored.api.getForwardVector(EXPLORER)!
        expect(Math.hypot(end[0] - start[0], end[2] - start[2]), key).toBeGreaterThan(0.1)
      }
      const startY = restored.api.getPosition(EXPLORER)![1]
      restored.keyDown('arrowUp')
      let peakY = startY
      for (let i = 0; i < 90; i++) {
        restored.frame()
        peakY = Math.max(peakY, restored.api.getPosition(EXPLORER)![1])
      }
      restored.keyUp('arrowUp')
      expect(peakY - startY).toBeGreaterThan(0.2)
      restored.keyDown('arrowDown')
      restored.frame(15)
      expect(restored.physics.getCharacterMotionState(EXPLORER)?.crouch).toBe(1)
      restored.keyUp('arrowDown')
    } finally { original.dispose(); restored.dispose() }
  }, 120_000)

  it('leaves the astronaut free to walk forward after exiting the parked car', async () => {
    const harness = await createHarness()
    try {
      const standUpFrames = harness.standUp()
      // Baseline: walking works before a vehicle is involved.
      harness.keyDown('w')
      harness.frame(30)
      const before: [number, number, number] = [...harness.api.getPosition(EXPLORER)!]
      harness.frame(60)
      const beforeBoarding = harness.explorerDistance(before)
      harness.keyUp('w')
      expect(beforeBoarding).toBeGreaterThan(0.5)

      harness.boardAtDoor()
      expect(harness.session.getCurrentAvatarId()).toBe(CAR)
      harness.leaveCar()
      expect(harness.session.getCurrentAvatarId()).toBe(EXPLORER)
      expect(harness.scriptState().vehiclePhase).toBe('OnFoot')

      // W walks forward from the exit spot: the astronaut has to face away from the car.
      harness.keyDown('w')
      harness.frame(30)
      const after: [number, number, number] = [...harness.api.getPosition(EXPLORER)!]
      const forward = harness.api.getForwardVector(EXPLORER)!
      const car = harness.api.getPosition(CAR)!
      const awayX = after[0] - car[0]
      const awayZ = after[2] - car[2]
      const awayLength = Math.hypot(awayX, awayZ) || 1
      const facing = (forward[0] * awayX + forward[2] * awayZ) / awayLength
      harness.frame(60)
      const afterExit = harness.explorerDistance(after)
      harness.keyUp('w')
      const item = harness.explorerItem()!
      console.info('exit walk', {
        standUpFrames,
        beforeBoarding,
        afterExit,
        facingAwayDot: facing,
        vehicleTransitionLocked: item.vehicleTransitionLocked,
        getUpLocked: item.characterAnimation?.isGetUpLocked,
      })
      expect(facing).toBeGreaterThan(0.5)
      expect(afterExit).toBeGreaterThan(0.5)
    } finally { harness.dispose() }
  }, 120_000)

  it('does not set the parked car drifting when boarding while walking', async () => {
    const harness = await createHarness()
    try {
      harness.standUp()
      // Walking with W and turning with A: both are held when E hands over control.
      harness.boardAtDoor({ walkingKeys: ['w', 'a'] })
      expect(harness.session.getCurrentAvatarId()).toBe(CAR)
      const before = harness.carPose()
      harness.frame(120)
      const after = harness.carPose()
      const displacement = Math.hypot(
        after.position[0] - before.position[0], after.position[2] - before.position[2])
      const yawChange = Math.abs(Math.atan2(
        Math.sin(after.yaw - before.yaw), Math.cos(after.yaw - before.yaw)))
      console.info('boarding drift', { displacement, yawChange })
      expect(displacement).toBeLessThan(0.05)
      expect(yawChange).toBeLessThan(0.02)

      // The hold only waits for a release: a fresh W press still drives the car.
      harness.keyUp('w')
      harness.keyUp('a')
      harness.frame(2)
      harness.keyDown('w')
      harness.frame(120)
      const driven = Math.hypot(
        harness.api.getPosition(CAR)![0] - after.position[0],
        harness.api.getPosition(CAR)![2] - after.position[2])
      harness.keyUp('w')
      console.info('drive after release', { driven })
      expect(driven).toBeGreaterThan(2)
    } finally { harness.dispose() }
  }, 120_000)

  it('lets the seated astronaut tilt with the car on uneven ground', async () => {
    const harness = await createHarness()
    try {
      harness.standUp()
      harness.boardAtDoor()
      expect(harness.session.getCurrentAvatarId()).toBe(CAR)
      harness.frame(2)
      const yaw = harness.api.getRotation(CAR)![1]
      // Park it on its side, the way it ends up on rough ground.
      harness.physics.setRotation(CAR, [0.5, yaw, 0.2])
      harness.frame(2)
      const carTilt = harness.api.getRotation(CAR)!
      const seated = harness.api.getRotation(EXPLORER)!
      const carUp = harness.api.getUpVector(CAR)!
      const seatedUp = harness.api.getUpVector(EXPLORER)!
      const alignment = carUp[0] * seatedUp[0] + carUp[1] * seatedUp[1] + carUp[2] * seatedUp[2]
      console.info('seated tilt', { carTilt, seated, alignment })
      expect(Math.abs(carTilt[0])).toBeGreaterThan(0.2)
      expect(Math.abs(seated[0] - carTilt[0])).toBeLessThan(0.05)
      expect(Math.abs(seated[2] - carTilt[2])).toBeLessThan(0.05)
      expect(alignment).toBeGreaterThan(0.98)
    } finally { harness.dispose() }
  }, 120_000)

  it('keeps the held keys ignored when the vehicle chain is rebuilt after boarding', async () => {
    const harness = await createHarness()
    try {
      harness.standUp()
      harness.boardAtDoor({ walkingKeys: ['w', 'a'] })
      expect(harness.session.getCurrentAvatarId()).toBe(CAR)
      // Configs are re-synced on ordinary scene syncs; a fresh chain must keep the hold.
      await harness.rebuildCarChain()
      const before = harness.carPose()
      harness.frame(120)
      const after = harness.carPose()
      const displacement = Math.hypot(
        after.position[0] - before.position[0], after.position[2] - before.position[2])
      const yawChange = Math.abs(Math.atan2(
        Math.sin(after.yaw - before.yaw), Math.cos(after.yaw - before.yaw)))
      harness.keyUp('w')
      harness.keyUp('a')
      console.info('drift after chain rebuild', { displacement, yawChange })
      expect(displacement).toBeLessThan(0.05)
      expect(yawChange).toBeLessThan(0.02)
    } finally { harness.dispose() }
  }, 120_000)
})
