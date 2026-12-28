import type { LoadedEntity } from '@/loader/loadWorld'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import { AvatarSession } from '@/runtime/avatarSession'
import type { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { createGameAPI } from '@/scripts/gameApi'
import { ScriptRunner } from '@/scripts/scriptRunner'
import type { RennWorld } from '@/types/world'
import type { SnapshotScripts } from '../snapshot'

interface HeadlessScriptOptions {
  world: RennWorld
  entities: LoadedEntity[]
  registry: RenderItemRegistry
  physicsWorld: PhysicsWorld
  controlledEntityIdRef: { current: string | null }
  initialAvatarId?: string | null
  getTime: () => number
  mode: 'run' | 'restore'
}

/** The same script APIs and avatar control routing as Play, without the render/HUD side effects. */
export class GameTesterHeadlessScripts {
  private readonly avatarSession: AvatarSession
  private readonly runner: ScriptRunner
  private readonly registry: RenderItemRegistry
  private readonly physicsWorld: PhysicsWorld

  constructor(options: HeadlessScriptOptions) {
    const { world, entities, registry, physicsWorld, controlledEntityIdRef } = options
    this.registry = registry
    this.physicsWorld = physicsWorld
    this.avatarSession = new AvatarSession({
      entities: world.entities,
      worldCamera: world.world.camera,
      getCameraController: () => null,
      controlledEntityIdRef,
    })
    // Agent-controlled entities need not be roster members. Preserve the explicit
    // headless controller ID, including an explicitly inactive avatar.
    if (options.initialAvatarId !== undefined) controlledEntityIdRef.current = options.initialAvatarId
    const game = createGameAPI(
      id => registry.getPosition(id),
      (id, x, y, z) => registry.setPositionXYZ(id, x, y, z),
      id => registry.getRotation(id),
      (id, x, y, z) => registry.setRotationEuler(id, x, y, z),
      id => registry.getUpVector(id),
      id => registry.getForwardVector(id),
      () => physicsWorld,
      () => registry,
      () => entities.map(({ entity }) => entity),
      { get current() { return options.getTime() } },
      undefined,
      undefined,
      this.avatarSession,
    )
    // ScriptRunner owns its membership list independently of the scene registry.
    this.runner = new ScriptRunner(world, game, id => registry.get(id)?.mesh ?? null, [...entities], true)
    if (options.mode === 'run') for (const { entity } of entities) this.runner.runOnSpawn(entity.id)
  }

  step(dt: number): void {
    const skip = this.registry.culledSleepingEntityIds
    for (const { entityIdA, entityIdB, impact } of this.physicsWorld.getCollisions()) {
      this.runner.runOnCollision(entityIdA, entityIdB, impact, skip)
      this.runner.runOnCollision(entityIdB, entityIdA, impact, skip)
    }
    this.runner.runOnUpdate(dt, skip)
  }

  capture(): SnapshotScripts | null {
    return this.runner.captureGameTesterState()
  }

  restore(state: SnapshotScripts): string[] {
    return this.runner.restoreGameTesterState(state)
  }

  syncWorld(world: RennWorld): void {
    this.avatarSession.syncWorld(world)
  }

  removeEntity(id: string): void {
    this.runner.removeEntity(id)
  }

  addEntity(entity: LoadedEntity['entity'], world: RennWorld): void {
    this.runner.addEntity(entity, world)
    this.runner.runOnSpawn(entity.id)
  }
}
