/**
 * WorldSimulator: headless physics + transformer simulation harness for integration tests.
 *
 * Loads a RennWorld JSON (primitive shapes only — no GLB assets required), wires up
 * Rapier physics and the transformer pipeline, and exposes a simple scripted-input API
 * for writing scenarios that assert entity positions over time.
 *
 * Usage:
 *   const sim = await WorldSimulator.create(world)
 *   sim.setInput({ w: true })
 *   sim.runFrames(60)  // 1 second at default 60 fps
 *   expect(sim.getPosition('car')[2]).toBeLessThan(0)
 *   sim.dispose()
 */

import * as THREE from 'three'
import { initRapier, createPhysicsWorld, PhysicsWorld, rapierReady } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { createTransformerChain } from '@/transformers/transformerRegistry'
import { TransformerChain } from '@/transformers/transformer'
import { CustomCodeTransformer } from '@/transformers/customCodeTransformer'
import { CarTransformer2 } from '@/transformers/presets/car2Transformer'
import { resolveMergedTransformerConfigsForEntitySync } from '@/utils/pipeStageResolve'
import { migrateEntityTransformersToRegistry, migrateCustomTransformerNames } from '@/scripts/migrateWorld'
import { DEFAULT_GRAVITY } from '@/types/world'
import type { RennWorld, Entity } from '@/types/world'
import type { LoadedEntity } from '@/loader/loadWorld'
import type { RawInput, RawKeyboardState, Transformer, TransformerConfig } from '@/types/transformer'
import { createMeshForShape } from './three'

export const DEFAULT_DT = 1 / 60

const EMPTY_KEYS: RawKeyboardState = {
  w: false,
  a: false,
  s: false,
  d: false,
  space: false,
  shift: false,
  arrowUp: false,
  arrowDown: false,
  arrowLeft: false,
  arrowRight: false,
}

function buildRawInput(keys: Partial<RawKeyboardState>): RawInput {
  return {
    keys: { ...EMPTY_KEYS, ...keys },
    wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
  }
}

function buildLoadedEntities(world: RennWorld): LoadedEntity[] {
  return world.entities.map((entity: Entity) => ({
    entity,
    mesh: entity.shape
      ? createMeshForShape(entity.shape)
      : new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()),
  }))
}

/** Per-frame timing breakdown for benchmark analysis. */
export interface FramePhaseTiming {
  transformersMs: number
  physicsStepMs: number
  syncMs: number
  totalMs: number
}

/**
 * Snapshot of all dynamic/kinematic entity states at a point in time.
 * Useful for logging before converting to assertions.
 */
export interface SimSnapshot {
  [entityId: string]: {
    position: [number, number, number]
    velocity: [number, number, number]
    rotation: { x: number; y: number; z: number; w: number }
  }
}

export class WorldSimulator {
  private readonly physicsWorld: PhysicsWorld
  private readonly registry: RenderItemRegistry
  private currentKeys: Partial<RawKeyboardState> = {}
  private renderFrameIndex = 0
  private readonly entities: LoadedEntity[]
  private readonly wind: [number, number, number] | undefined

  private constructor(
    physicsWorld: PhysicsWorld,
    registry: RenderItemRegistry,
    entities: LoadedEntity[],
    wind?: [number, number, number],
  ) {
    this.physicsWorld = physicsWorld
    this.registry = registry
    this.entities = entities
    this.wind = wind
  }

  /**
   * Prep a raw document for simulation: migrate legacy transformer formats to the registry format (test worlds
   * (JSON) with inline TransformerConfig objects work transparently) and build the loaded entities.
   */
  private static prepare(world: RennWorld): LoadedEntity[] {
    migrateCustomTransformerNames(world)
    migrateEntityTransformersToRegistry(world)
    return buildLoadedEntities(world)
  }

  /** Resolved transformer configs of an entity (merged pipe stages, else its raw registry entries); undefined when it declares none. */
  private static resolvedConfigs(world: RennWorld, entity: Entity): TransformerConfig[] | undefined {
    if (!entity.transformers || entity.transformers.length === 0) return undefined
    return (
      resolveMergedTransformerConfigsForEntitySync(world, entity.id) ??
      entity.transformers
        .map((id) => world.transformers?.[id])
        .filter((c): c is TransformerConfig => c != null)
    )
  }

  /**
   * Shared tail of `create`/`createSync`: the instance, the wind field and the input-getter wiring — the registry
   * and every transformer must read the SAME mutable currentKeys the instance's setInput/clearInput replace (the
   * getter captured at registry construction reads the original scope, so it is re-pointed at sim.currentKeys).
   */
  private static assemble(
    world: RennWorld,
    physicsWorld: PhysicsWorld,
    registry: RenderItemRegistry,
    entities: LoadedEntity[],
    currentKeys: Partial<RawKeyboardState>,
    warmupFrames: number,
  ): WorldSimulator {
    const wind = world.world.wind as [number, number, number] | undefined
    const sim = new WorldSimulator(physicsWorld, registry, entities, wind)
    sim.currentKeys = currentKeys
    const simInputGetter = (): RawInput => buildRawInput(sim.currentKeys)
    registry.setRawInputGetter(simInputGetter)
    for (const { entity } of entities) {
      const item = registry.get(entity.id)
      if (item?.transformerChain) {
        item.transformerChain.getAll().forEach((t) => {
          const withRawInput = t as { setRawInputGetter?: (getter: () => RawInput) => void }
          if (typeof withRawInput.setRawInputGetter === 'function') {
            withRawInput.setRawInputGetter(simInputGetter)
          }
        })
      }
    }
    if (warmupFrames > 0) {
      sim.runFrames(warmupFrames)
    }
    return sim
  }

  /**
   * Build a simulator from a RennWorld definition.
   * Rapier is initialised once globally; subsequent calls are no-ops.
   *
   * @param world  Parsed RennWorld (from JSON import or inline).
   * @param warmupFrames  Frames to advance before returning so transformer chains
   *                      finish their async init. Default 15 (~250 ms at 60 fps).
   */
  static async create(world: RennWorld, warmupFrames = 15): Promise<WorldSimulator> {
    await initRapier()
    const entities = WorldSimulator.prepare(world)
    const physicsWorld = await createPhysicsWorld(world, entities)

    const currentKeys: Partial<RawKeyboardState> = {}
    const rawInputGetter = (): RawInput => buildRawInput(currentKeys)

    const registry = RenderItemRegistry.create(entities, physicsWorld, rawInputGetter, undefined, world.transformers)

    // Eagerly build transformer chains for entities that declare them so tests
    // don't need to wait for the async fire-and-forget inside RenderItemRegistry.
    for (const { entity } of entities) {
      const configs = WorldSimulator.resolvedConfigs(world, entity)
      if (!configs) continue
      const chain = await createTransformerChain(
        configs,
        rawInputGetter,
        entity,
        // other entities' poses for `follow`-style goal sources (the real runtime provides the same)
        (id) => {
          const cached = physicsWorld.getCachedTransform(id)
          // static bodies are not in the physics cache and headless meshes sit at the origin: use the document pose
          const doc = world.entities.find((e) => e.id === id)
          const position = cached ? ([cached.position.x, cached.position.y, cached.position.z] as [number, number, number]) : doc?.position
          if (!position) return null
          return { position: [position[0], position[1], position[2]], rotation: doc?.rotation ?? [0, 0, 0] }
        },
      )
      const item = registry.get(entity.id)
      if (item && chain) {
        item.transformerChain = chain
      }
    }

    return WorldSimulator.assemble(world, physicsWorld, registry, entities, currentKeys, warmupFrames)
  }

  /**
   * Synchronous twin of `create` for an ALREADY-INITIALIZED engine (throws while Rapier is cold - see rapierReady()).
   * Every await of `create` is a no-op once `initRapier()` has completed: the physics world construction is plain
   * synchronous code, and the transformer factories of the policy worlds (`custom` stage code, `car2` actuator) are
   * synchronous too, so this builds the same simulator without awaiting. Used by the crux chain acceptance gate, which
   * must run inside the synchronous chain enumeration. No warmup frames (the policy episodes create their worlds with
   * warmupFrames = 0 as well).
   */
  static createSync(world: RennWorld): WorldSimulator {
    if (!rapierReady()) throw new Error('WorldSimulator.createSync: Rapier is not initialized - await initRapier() first')
    const entities = WorldSimulator.prepare(world)
    const physicsWorld = new PhysicsWorld(world.world.gravity ?? DEFAULT_GRAVITY, world.world.sleeping)
    for (const { entity, mesh } of entities) {
      physicsWorld.addEntity(entity, mesh, world.scripts)
    }
    const currentKeys: Partial<RawKeyboardState> = {}
    const rawInputGetter = (): RawInput => buildRawInput(currentKeys)
    const registry = RenderItemRegistry.create(entities, physicsWorld, rawInputGetter, undefined, world.transformers)
    for (const { entity } of entities) {
      const configs = WorldSimulator.resolvedConfigs(world, entity)
      if (!configs) continue
      // the sync factories of the transformer types a policy world uses; anything else is not built sync on purpose
      const chain = new TransformerChain()
      for (const [i, config] of configs.entries()) {
        const transformer: Transformer | null =
          config.type === 'custom'
            ? new CustomCodeTransformer(config)
            : config.type === 'car2'
              ? new CarTransformer2(config.priority ?? 10, config.params ?? {})
              : null
        if (!transformer) throw new Error(`WorldSimulator.createSync: transformer type '${config.type}' has no synchronous factory`)
        transformer.enabled = config.enabled ?? true
        transformer.configStackIndex = i
        if (entity.id) transformer.runtimeEntityId = entity.id
        chain.add(transformer)
      }
      const item = registry.get(entity.id)
      if (item) {
        item.transformerChain = chain
      }
    }
    return WorldSimulator.assemble(world, physicsWorld, registry, entities, currentKeys, 0)
  }

  // ---------------------------------------------------------------------------
  // Input control
  // ---------------------------------------------------------------------------

  /**
   * Set which keys are currently held. Unspecified keys default to false.
   * Call clearInput() to release all keys.
   */
  setInput(keys: Partial<RawKeyboardState>): void {
    this.currentKeys = keys
  }

  /** Release all keys. */
  clearInput(): void {
    this.currentKeys = {}
  }

  // ---------------------------------------------------------------------------
  // Simulation stepping
  // ---------------------------------------------------------------------------

  /**
   * Advance the simulation by `count` frames of `dt` seconds each.
   * Mirrors the production frame loop: transformers → physics step → sync.
   */
  runFrames(count: number, dt = DEFAULT_DT): void {
    for (let i = 0; i < count; i++) {
      this.runFrameSteps(1, dt)
    }
  }

  /** Advance one render frame containing zero or more fixed physics steps. */
  runFrameSteps(steps: number, dt = DEFAULT_DT): void {
    const frameIndex = ++this.renderFrameIndex
    for (let i = 0; i < steps; i++) {
      this.registry.executeTransformers(dt, this.wind, frameIndex)
      this.physicsWorld.step(dt)
      this.registry.syncFromPhysics(dt)
    }
  }

  /**
   * Advance the simulation for `seconds` wall-clock seconds at the given frame rate.
   */
  runSeconds(seconds: number, dt = DEFAULT_DT): void {
    this.runFrames(Math.round(seconds / dt), dt)
  }

  /**
   * Like `runFrames` but returns per-frame phase timings (milliseconds).
   * Useful for benchmarks that need to measure where time is spent without
   * depending on absolute wall-clock speed.
   */
  runFramesTimed(count: number, dt = DEFAULT_DT): FramePhaseTiming[] {
    const timings: FramePhaseTiming[] = []
    for (let i = 0; i < count; i++) {
      const t0 = performance.now()
      this.registry.executeTransformers(dt, this.wind, ++this.renderFrameIndex)
      const t1 = performance.now()
      this.physicsWorld.step(dt)
      const t2 = performance.now()
      this.registry.syncFromPhysics(dt)
      const t3 = performance.now()
      timings.push({
        transformersMs: t1 - t0,
        physicsStepMs: t2 - t1,
        syncMs: t3 - t2,
        totalMs: t3 - t0,
      })
    }
    return timings
  }

  // ---------------------------------------------------------------------------
  // State reading
  // ---------------------------------------------------------------------------

  /** Position of an entity as [x, y, z]. Returns [0,0,0] if entity not found. */
  getPosition(entityId: string): [number, number, number] {
    const cached = this.physicsWorld.getCachedTransform(entityId)
    if (cached) {
      return [cached.position.x, cached.position.y, cached.position.z]
    }
    const body = this.physicsWorld.getBody(entityId)
    if (body) {
      const t = body.translation()
      return [t.x, t.y, t.z]
    }
    return [0, 0, 0]
  }

  /** Linear velocity of an entity as [x, y, z]. Returns [0,0,0] if entity not found. */
  getVelocity(entityId: string): [number, number, number] {
    return this.physicsWorld.getLinearVelocity(entityId) ?? [0, 0, 0]
  }

  /** Rapier quaternion rotation of an entity. */
  getRotation(entityId: string): { x: number; y: number; z: number; w: number } {
    const cached = this.physicsWorld.getCachedTransform(entityId)
    if (cached) return cached.rotation
    const body = this.physicsWorld.getBody(entityId)
    if (body) {
      const r = body.rotation()
      return { x: r.x, y: r.y, z: r.z, w: r.w }
    }
    return { x: 0, y: 0, z: 0, w: 1 }
  }

  /** Entity ids with a narrow-phase contact to this entity's collider (contact state from the last physics step). */
  getTouchingEntityIds(entityId: string): string[] {
    return this.physicsWorld.getTouchingEntityIds(entityId)
  }

  /**
   * Capture the current state of all dynamic/kinematic entities.
   * Log the result (JSON.stringify) to build expected values for assertions.
   */
  snapshot(): SimSnapshot {
    const result: SimSnapshot = {}
    for (const { entity } of this.entities) {
      if (!entity.bodyType || entity.bodyType === 'static') continue
      result[entity.id] = {
        position: this.getPosition(entity.id),
        velocity: this.getVelocity(entity.id),
        rotation: this.getRotation(entity.id),
      }
    }
    return result
  }

  // ---------------------------------------------------------------------------
  // Test-only accessors
  // ---------------------------------------------------------------------------

  /** Exposes the render-item registry (transformer chains) for lab / introspection tooling. */
  getRegistry(): RenderItemRegistry {
    return this.registry
  }

  /** Entity ids that have a running transformer chain. */
  getChainEntityIds(): string[] {
    return this.entities.map((e) => e.entity.id).filter((id) => this.registry.get(id)?.transformerChain)
  }

  /** True while Rapier has the body asleep (sleeping bodies skip their transformer chain). */
  isSleeping(entityId: string): boolean {
    return this.physicsWorld.getBody(entityId)?.isSleeping() ?? false
  }

  /** Exposes the underlying PhysicsWorld for benchmark / introspection tests. */
  getPhysicsWorld(): PhysicsWorld {
    return this.physicsWorld
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  dispose(): void {
    this.physicsWorld.dispose()
  }
}
