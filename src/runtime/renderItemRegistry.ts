import * as THREE from 'three'
import type { LoadedEntity } from '@/loader/loadWorld'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type {
  Vec3,
  Rotation,
  Entity,
  DistanceCullingSettings,
  ResolvedDistanceCullingSettings,
} from '@/types/world'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { RenderItem } from './renderItem'
import { CharacterAnimation } from './characterAnimation'
import type { AttentionActor } from './characterAttention'
import { isTransformerSnapshotArmed, setTransformerSnapshotPhysicsProbe } from './transformerSnapshotBridge'
import { rapierQuaternionToEulerInto } from '@/utils/rotationUtils'
import { configureTransformerScheduling, createTransformerChain, transformerUsesFrameScheduling } from '@/transformers/transformerRegistry'
import { resolveEntityStageRuntime } from '@/utils/pipeStageResolve'
import {
  setTransformerRuntimeEntityLookup,
  setTransformerRuntimeLivePositionLookup,
  setTransformerRuntimeRaycast,
} from '@/transformers/customCodeTransformer'
import type {
  EntityWorldPose,
  EnvironmentState,
  TransformInput,
  TransformOutput,
  TransformerConfig,
  TransformerDef,
  TransformerPipe,
  RawInput,
} from '@/types/transformer'
import { clearActionRecord, hasTrackedKeyboardActivity } from '@/types/transformer'
import { interpolateVisualPose } from './visualPoseInterpolation'
import {
  bakeMeshScaleIntoModelScaleEntity,
  bakeScaleIntoPrimitiveShape,
  isModelBackedMesh,
} from '@/editor/bakeScaleIntoShape'
import { computeMeshWorldMaxExtent } from '@/utils/meshWorldExtent'
import {
  applyDistanceCullingPass,
  clearDistanceCullingPass,
  type CullingViewContext,
  type DistanceCullingSleepToggleState,
} from '@/runtime/renderItemRegistryDistanceCulling'
import type { CullingCamera } from '@/utils/screenSpaceCulling'
import type { RenderStats } from '@/runtime/renderStats'
import { applyVisualBase, stripVisualBase } from '@/utils/visualBaseQuaternion'
import {
  getTransformerTraceTargetEntityId,
  isAgentObservationTraceEntity,
  publishTransformerLiveTrace,
} from '@/runtime/transformerTraceBridge'
import { getSmoothedChainMs, isTransformerProfilerEnabled, noteChainMs, profilerNow, recordChainTiming } from '@/runtime/transformerProfilerBridge'
import type { TransformerTraceStep } from '@/transformers/transformerTrace'
import type { TransformerChain } from '@/transformers/transformer'
import { clearCoordinateEntries } from '@/runtime/coordinateOverlayBridge'
import type { EntityHandlePort, SceneEditPort, SimulationFramePort } from '@/runtime/renderItemRegistryPorts'
import { VisualPoseStateRegistry } from '@/runtime/renderItemRegistryVisualPose'
import {
  ASSIGN_REJECTED,
  createInstanceBatchManager,
  instanceBatchKey,
  type InstanceBatch,
  type InstanceBatchFlags,
  type InstanceBatchManager,
  type PromotionReason,
} from '@/runtime/instanceBatches'
import { geometryCacheKey, materialCacheKey } from '@/loader/sharedAssets'
import {
  applyModelTransformSync,
  disposeMeshHierarchy,
  getMeshColor,
  patchEntityAppearanceSync,
  resetMeshColor,
  setMeshColor,
  syncAllShapeWireframeOverlaysForItems,
  syncShadowCastersForPass,
  updateEntityMaterialSync,
  updateEntityShapeSync,
} from '@/runtime/renderItemRegistryMeshSync'

/**
 * Registry of render items: one per entity. Owns body→mesh sync each frame.
 * All pose read/write goes through this layer.
 *
 * Implements audience ports ({@link SimulationFramePort}, {@link SceneEditPort},
 * {@link EntityHandlePort}) so consumers depend on narrow interfaces, not this class.
 */
/** Sleeping chain entities still tick at this interval (s) so autonomous behaviours can wake their body. */
const SLEEP_TICK_INTERVAL = 0.25

const _cullingBounds = new THREE.Box3()
const _cullingSphere = new THREE.Sphere()

/**
 * World-space bounding-sphere radius of the mesh hierarchy: half-diagonal of its world AABB
 * (`Box3.getBoundingSphere`), which is the largest distance from the box centre to a corner.
 *
 * Culling measures the distance to the sphere *surface* and projects the sphere diameter, so it needs
 * this radius rather than the max AABB edge (`worldSize`): an elongated or rotated object's max edge
 * would either hide it too early or keep it too long, and a radius makes "the camera is inside the
 * object" exact (surface distance 0).
 *
 * Falls back to `worldSize / 2` for empty or non-finite boxes, so a degenerate mesh never reads as a
 * zero-radius point that culling would hide at any distance.
 *
 * Walks the AABB a second time (after `computeMeshWorldMaxExtent`) on purpose: that helper is shared
 * with other readers, and this only runs on load / scale / shape / model changes, never per frame.
 */
function computeMeshCullingRadius(root: THREE.Mesh, fallbackDiameter: number): number {
  const fallbackRadius = Number.isFinite(fallbackDiameter) && fallbackDiameter > 0 ? fallbackDiameter * 0.5 : 0
  root.updateMatrixWorld(true)
  _cullingBounds.setFromObject(root)
  if (_cullingBounds.isEmpty()) return fallbackRadius
  _cullingBounds.getBoundingSphere(_cullingSphere)
  const radius = _cullingSphere.radius
  if (!Number.isFinite(radius) || radius <= 0) return fallbackRadius
  return radius
}

function isZeroVec(v: readonly number[] | null | undefined): boolean {
  return !v || (v[0] === 0 && v[1] === 0 && v[2] === 0)
}

/** Output that would not change a resting body (no force / torque / turn / pose). */
function isInertOutput(o: TransformOutput): boolean {
  return isZeroVec(o.force) && isZeroVec(o.impulse) && isZeroVec(o.torque) && isZeroVec(o.addRotation as number[] | null | undefined) && !o.setPose && !o.characterMotion
}

// -------------------------------------------------------------------------------------------------
// Instanced batching (see `instanceBatches.ts` for the batch side; this is the registry-side policy)
// -------------------------------------------------------------------------------------------------

/**
 * Entities that must share one batch key before that key becomes an `InstancedMesh`.
 *
 * A batch of one is strictly worse than the entity's own mesh - same draw call, plus a 64-slot
 * instance buffer - so a key held by a single eligible entity stays a detail mesh. That is also what
 * makes "identical props batch, unique props do not" exact instead of best-effort: the census runs
 * over the whole eligible set every frame, so the decision never depends on iteration order.
 */
export const MIN_INSTANCES_PER_BATCH = 2

/**
 * Batch bounding spheres are recomputed every N frames (`{ force: true }`), so a batch that grew
 * while instances moved away can shrink again. In between, `assign` invalidates the bounds only when
 * an instance leaves the cached sphere, i.e. the sphere is only ever stale in the safe direction.
 */
export const BATCH_BOUNDS_REFRESH_FRAMES = 30

/**
 * Prefix `sharedAssets.registerUnsharedMaterial` gives a clone-on-write material. Such a material is
 * a *per-entity* appearance override: it must never leave its entity's own mesh, because the colour
 * it carries belongs to that entity alone. (Its key is already unique, so it could never reach
 * {@link MIN_INSTANCES_PER_BATCH}; the check states the intent instead of relying on that.)
 */
const UNIQUE_MATERIAL_KEY_PREFIX = 'mat-unique/'

/** Reused compose scratch for the per-item pose write (no `Matrix4` allocation per entity). */
const _instancePose = new THREE.Matrix4()
/** Reused flag bag for {@link instanceBatchKey} (no object literal per entity). */
const _instanceFlags: InstanceBatchFlags = { castShadow: false, receiveShadow: false, renderOrder: 0 }
/** Reused `{ force: true }` options object for the periodic bounds refresh. */
const _forceBoundsOptions = { force: true } as const

/** True when the batch slot already holds exactly this pose row (no upload needed). */
function poseRowMatches(batch: InstanceBatch, slot: number, elements: number[]): boolean {
  const offset = slot * 16
  const pose = batch.pose
  for (let i = 0; i < 16; i += 1) {
    if (pose[offset + i] !== elements[i]) return false
  }
  return true
}

export class RenderItemRegistry implements SimulationFramePort, SceneEditPort, EntityHandlePort {
  private items = new Map<string, RenderItem>()
  private attentionActors: RenderItem[] = []
  private attentionActorsDirty = true
  private readonly modelsWithoutAttention = new Set<string>()
  private readonly attentionPositions: AttentionActor[] = []
  private readonly attentionCameraPosition = new THREE.Vector3()
  private physicsWorld: PhysicsWorld | null = null
  private rawInputGetter: (() => RawInput | null) | null = null

  // -----------------------------------------------------------------------------------------------
  // Instanced batching state
  // -----------------------------------------------------------------------------------------------

  /**
   * One batch manager per registry (= per scene runtime). It owns every `InstancedMesh`, the
   * `instanceId -> entityId` pick map and the zero-scale cull writes; the registry only decides which
   * entity may join a batch and mirrors its pose into a slot.
   */
  private readonly _instanceBatches = createInstanceBatchManager()
  /**
   * Ids that must draw their own mesh right now: the selection and the camera target. Replaced
   * wholesale by {@link setInstancingExclusions} on every selection / target change.
   */
  private readonly _instancingExcluded = new Set<string>()
  /**
   * Ids that must draw alone until cleared (gizmo drag, paint target, one-off diagnostics). Kept apart
   * from {@link _instancingExcluded} so replacing the selection list cannot drop them.
   */
  private readonly _mustDrawAlone = new Set<string>()
  /** Batches this registry opened, in creation order: stats, bounds refresh, empty-batch pruning. */
  private readonly _batchList: InstanceBatch[] = []
  /** Per-frame census of batch-key frequency, reused between frames (`clear` keeps the capacity). */
  private readonly _instanceKeyCounts = new Map<string, number>()
  /** Frame counter behind the periodic forced bounds recompute ({@link BATCH_BOUNDS_REFRESH_FRAMES}). */
  private _batchBoundsFrame = 0

  /**
   * The batch manager of this runtime. Read-only for callers: picking (`resolvePick`), the frame-stats
   * overlay and tests read it; batching decisions stay with the registry.
   */
  get instanceBatches(): InstanceBatchManager {
    return this._instanceBatches
  }


  /** When set and `current` is non-null, only that entity receives keyboard input via InputTransformer. */
  private controlledEntityIdRef: { current: string | null } | null = null
  /** World-level transformer registry: maps IDs to configs, used to resolve entity.transformers string[]. */
  private worldTransformers: Record<string, TransformerDef> = {}
  private worldTransformerPipes: Record<string, TransformerPipe> = {}
  /** Entity ids that are distance-culled with `sleepCulled` — skip their game scripts. */
  private readonly _culledSleepingForScripts = new Set<string>()
  /** Previous frame's `sleepCulled` flag (for toggling off world sleep). */
  private readonly _distanceCullingSleepToggle: DistanceCullingSleepToggleState = {
    lastSleepCulled: undefined,
  }
  /** Reused buffer for addVectorToPosition to avoid allocation on hot path. */
  private _addVecBuf: Vec3 = [0, 0, 0]

  /** Read-only ids for {@link ScriptRunner} to skip per entity (distance culling + sleep). */
  get culledSleepingEntityIds(): ReadonlySet<string> {
    return this._culledSleepingForScripts
  }

  /** Reused `TransformInput` for executeTransformers (one entity per iteration; cleared each time). */
  /** Accumulated dt of sleeping chain entities between their low-rate ticks (see executeTransformers). */
  private readonly _sleepTickDt = new Map<string, number>()
  private _transformerFrameIndex = 0
  private readonly _tfPosition: Vec3 = [0, 0, 0]
  private readonly _tfRotation: Rotation = [0, 0, 0]
  private readonly _tfQuaternion: [number, number, number, number] = [0, 0, 0, 1]
  private readonly _tfVelocity: Vec3 = [0, 0, 0]
  private readonly _tfAngularVelocity: Vec3 = [0, 0, 0]
  private readonly _tfAccumulatedForce: Vec3 = [0, 0, 0]
  private readonly _tfAccumulatedTorque: Vec3 = [0, 0, 0]
  private readonly _tfActions: Record<string, number> = {}
  private readonly _tfEnvironment: EnvironmentState = {}
  private readonly _tfInput: TransformInput
  private readonly _grabPoint = new THREE.Vector3()
  private readonly _grabSocketWorld = new THREE.Vector3()
  private readonly _grabRootPosition = new THREE.Vector3()
  private readonly _grabRootRotation = new THREE.Quaternion()
  private readonly _grabRequests: {
    item: RenderItem
    grab: TransformInput['modelGrab']
    release: TransformInput['modelThrow']
  }[] = []
  private readonly _modelColliderPoint = new THREE.Vector3()
  private readonly _modelColliderOffset = new THREE.Vector3()
  private readonly _modelColliderRootPosition = new THREE.Vector3()
  private readonly _modelColliderRootRotation = new THREE.Quaternion()
  private readonly _modelColliderNodeRotation = new THREE.Quaternion()
  private readonly _modelColliderRotation = new THREE.Quaternion()
  private readonly _modelColliderEuler = new THREE.Euler()
  private readonly _modelColliderEulerRotation = new THREE.Quaternion()
  private readonly _visualPoseStates = new VisualPoseStateRegistry()
  /** Valid until the next `getEntityWorldPoseForTransformers` call (follow copies values immediately). */
  private readonly _leadPosePosition: Vec3 = [0, 0, 0]
  private readonly _leadPoseRotation: Rotation = [0, 0, 0]
  private readonly _leadPoseRef: EntityWorldPose
  private readonly _addRotationBuf: Rotation = [0, 0, 0]
  /** Reused for `getForwardVectorInto` / HUD (avoids per-call Vec3 allocation). */
  private readonly _forwardScratch = new THREE.Vector3()

  private constructor() {
    this._tfInput = {
      actions: this._tfActions,
      position: this._tfPosition,
      rotation: this._tfRotation,
      quaternion: this._tfQuaternion,
      velocity: this._tfVelocity,
      angularVelocity: this._tfAngularVelocity,
      accumulatedForce: this._tfAccumulatedForce,
      accumulatedTorque: this._tfAccumulatedTorque,
      environment: this._tfEnvironment,
      deltaTime: 0,
      entityId: '',
      target: undefined,
    }
    this._leadPoseRef = {
      position: this._leadPosePosition,
      rotation: this._leadPoseRotation,
    }
  }

  /**
   * World pose for another entity (e.g. follow transformer). Uses the same physics
   * cache as executeTransformers when present; otherwise render item pose.
   */
  private getEntityWorldPoseForTransformers(id: string): EntityWorldPose | null {
    const cached = this.physicsWorld?.getCachedTransform(id)
    if (cached) {
      this._leadPosePosition[0] = cached.position.x
      this._leadPosePosition[1] = cached.position.y
      this._leadPosePosition[2] = cached.position.z
      rapierQuaternionToEulerInto(cached.rotation, this._leadPoseRotation)
      return this._leadPoseRef
    }
    const item = this.items.get(id)
    if (!item) return null
    const p = item.getPosition()
    const r = item.getRotation()
    this._leadPosePosition[0] = p[0]
    this._leadPosePosition[1] = p[1]
    this._leadPosePosition[2] = p[2]
    this._leadPoseRotation[0] = r[0]
    this._leadPoseRotation[1] = r[1]
    this._leadPoseRotation[2] = r[2]
    return this._leadPoseRef
  }

  private readonly transformerChainRequests = new WeakMap<RenderItem, symbol>()
  private readonly materialRequests = new WeakMap<RenderItem, { doubleSided: Entity['doubleSided'] }>()
  private transformerInitialization: Promise<unknown>[] = []
  private transformerInitializationErrors: string[] = []

  async waitForTransformerInitialization(): Promise<void> {
    await Promise.all(this.transformerInitialization)
    if (this.transformerInitializationErrors.length > 0) {
      throw new Error(this.transformerInitializationErrors.join('; '))
    }
  }

  /**
   * Build registry from loaded entities and physics world. Call after
   * createPhysicsWorld so bodies exist. Bodies are resolved by entity id.
   */
  static create(
    loadedEntities: LoadedEntity[],
    physicsWorld: PhysicsWorld | null,
    rawInputGetter?: () => RawInput | null,
    controlledEntityIdRef?: { current: string | null } | null,
    worldTransformers?: Record<string, TransformerDef>,
    worldTransformerPipes?: Record<string, TransformerPipe>,
  ): RenderItemRegistry {
    const registry = new RenderItemRegistry()
    registry.physicsWorld = physicsWorld
    registry.rawInputGetter = rawInputGetter ?? null
    registry.controlledEntityIdRef = controlledEntityIdRef ?? null
    registry.worldTransformers = worldTransformers ?? {}
    registry.worldTransformerPipes = worldTransformerPipes ?? {}
    for (const { entity, mesh } of loadedEntities) {
      const body = physicsWorld?.getBody(entity.id) ?? null
      const item = new RenderItem(entity, mesh, body)
      registry.refreshCullingWorldSize(item)

      // Resolve asynchronously so create() can return the registry immediately.
      const configs = registry.resolveTransformerConfigs(entity)
      if (configs?.length) {
        registry.requestTransformerChain(item, configs, 'initialization')
      }
      registry.items.set(entity.id, item)
    }
    return registry
  }

  /**
   * Add a single entity at runtime (mesh already built). Creates physics body and transformer chain.
   */
  addLoadedEntity(
    entity: Entity,
    mesh: THREE.Mesh,
    scriptDefs?: Record<string, import('@/types/world').ScriptDef>,
  ): void {
    if (this.physicsWorld) {
      this.physicsWorld.addEntity(entity, mesh, scriptDefs)
    }
    const body = this.physicsWorld?.getBody(entity.id) ?? null
    mesh.visible = entity.visible !== false
    const item = new RenderItem(entity, mesh, body ?? null)
    this.refreshCullingWorldSize(item)

    const configs = this.resolveTransformerConfigs(entity)
    if (configs?.length) {
      this.requestTransformerChain(item, configs, 'add')
    }

    this.items.set(entity.id, item)
    if (typeof mesh.userData.modelId === 'string') this.modelsWithoutAttention.delete(mesh.userData.modelId)
    this.attentionActorsDirty = true
    this._tfEntityIdsDirty = true
  }

  /** Install a newly built chain only while its item and request are still current. */
  private requestTransformerChain(
    item: RenderItem,
    configs: TransformerConfig[],
    source: 'initialization' | 'add' | 'sync',
  ): void {
    const entity = item.entity
    const request = Symbol()
    this.transformerChainRequests.set(item, request)
    const initialization = createTransformerChain(
      configs,
      this.rawInputGetter ?? undefined,
      entity,
      (eid) => this.getEntityWorldPoseForTransformers(eid),
      this.controlledEntityIdRef ?? undefined,
    )
      .then(chain => {
        if (!chain || this.items.get(entity.id) !== item || this.transformerChainRequests.get(item) !== request) return
        item.transformerChain = chain
        this._tfEntityIdsDirty = true
        if (this.rawInputGetter) {
          const effective = this.heldInputKeys.has(entity.id)
            ? this.heldInputGetter(entity.id)
            : this.rawInputGetter
          for (const t of chain.getAll()) {
            if (t.type === 'input' && typeof t.setRawInputGetter === 'function') {
              t.setRawInputGetter(effective)
            }
          }
        }
      })
      .catch(error => {
        if (source === 'initialization') {
          this.transformerInitializationErrors.push(`Transformer ${entity.id}: ${error instanceof Error ? error.message : String(error)}`)
        }
        const message = source === 'sync' ? 'syncEntityTransformers failed' : 'Failed to create transformer chain'
        console.error(`[RenderItemRegistry] ${message} for ${entity.id}:`, error)
      })
    if (source === 'initialization') {
      this.transformerInitialization.push(initialization)
    }
  }

  /** Remove entity from registry and physics; optionally detach mesh from scene and dispose GPU resources. */
  removeEntity(id: string, scene?: THREE.Scene): void {
    const item = this.items.get(id)
    if (!item) return
    // Give the batch slot back first: the swap-with-last release moves another entity's row into this
    // slot and restores this mesh's `visible` flag, both of which need a live mesh and a live item.
    if (item.instanceBatch) this.releaseItem(item, 'caller')
    this._instanceBatches.unregisterEntity(id)
    if (scene) scene.remove(item.mesh)
    this.physicsWorld?.removeEntity(id)
    item.characterAnimation?.dispose()
    disposeMeshHierarchy(item.mesh)
    this.items.delete(id)
    this.attentionActorsDirty = true
    this._visualPoseStates.delete(id)
    this._culledSleepingForScripts.delete(id)
    this._tfEntityIdsDirty = true
  }

  /**
   * Resolve entity.transformers string[] → TransformerConfig[] via world.transformers registry.
   * Falls back gracefully: IDs missing from the registry are skipped with a warning.
   */
  private resolveTransformerConfigs(entity: Entity): TransformerConfig[] | null {
    const runtimeWorld = {
      transformers: this.worldTransformers,
      transformerPipes: this.worldTransformerPipes,
    } as import('@/types/world').RennWorld
    const merged = resolveEntityStageRuntime(runtimeWorld, entity).runtimeConfigs()
    if (merged) return merged

    if (!entity.transformers || entity.transformers.length === 0) return null
    const configs: TransformerConfig[] = []
    for (const id of entity.transformers) {
      const def = this.worldTransformers[id]
      if (def) {
        configs.push(def)
      } else {
        console.warn(`[RenderItemRegistry] Transformer ID "${id}" not found in world.transformers for entity "${entity.id}"`)
      }
    }
    return configs.length > 0 ? configs : null
  }

  /**
   * Replace the world-level transformer registry. Call when world.transformers is updated
   * (e.g. after Workspace edits). Does not rebuild chains; call syncEntityTransformers for that.
   */
  setWorldTransformers(worldTransformers: Record<string, TransformerDef>): void {
    this.worldTransformers = worldTransformers
  }

  setWorldTransformerPipes(worldTransformerPipes: Record<string, TransformerPipe>): void {
    this.worldTransformerPipes = worldTransformerPipes
  }

  /** Refresh world transformer registries before incremental sync (merged pipe params). */
  setWorldPipeRegistry(
    worldTransformers: Record<string, TransformerDef>,
    worldTransformerPipes: Record<string, TransformerPipe>,
  ): void {
    this.worldTransformers = worldTransformers
    this.worldTransformerPipes = worldTransformerPipes
  }

  /**
   * Set raw input getter (for InputTransformer).
   */
  setRawInputGetter(getter: () => RawInput | null): void {
    this.rawInputGetter = getter
    // Update all InputTransformers
    for (const item of this.items.values()) {
      if (!item.transformerChain) continue
      // An entity whose held keys must be released first reads its own view of the input.
      const effective = this.heldInputKeys.has(item.entity.id)
        ? this.heldInputGetter(item.entity.id)
        : getter
      const transformers = item.transformerChain.getAll()
      for (const transformer of transformers) {
        if (transformer.type === 'input' && typeof transformer.setRawInputGetter === 'function') {
          transformer.setRawInputGetter(effective)
        }
      }
    }
  }

  /** Raw keys that were down when {@link holdInputUntilRelease} ran, per entity. */
  private readonly heldInputKeys = new Map<string, Set<string>>()
  private readonly heldInputGetters = new Map<string, () => RawInput | null>()

  /**
   * Ignore the raw keys pressed right now for this entity until they are released again.
   * Control handover must not inherit held keys: a player who walks into the vehicle keeps
   * W/A/D down, and without the hold those walking keys arrive as full throttle and steering,
   * so the parked car pulls away and turns on its own the moment the transition ends.
   */
  holdInputUntilRelease(entityId: string): void {
    const item = this.items.get(entityId)
    if (!item?.transformerChain) return
    const raw = this.rawInputGetter?.() ?? null
    const held = new Set<string>()
    if (raw) {
      for (const [key, down] of Object.entries(raw.keys)) if (down) held.add(key)
      const touch = raw.touch
      if (touch && touch.drive !== 0) held.add('touchDrive')
      if (touch && touch.steer !== 0) held.add('touchSteer')
    }
    if (held.size === 0) {
      this.heldInputKeys.delete(entityId)
      return
    }
    this.heldInputKeys.set(entityId, held)
    const getter = this.heldInputGetter(entityId)
    for (const transformer of item.transformerChain.getAll()) {
      if (transformer.type === 'input' && typeof transformer.setRawInputGetter === 'function') {
        transformer.setRawInputGetter(getter)
      }
    }
  }

  private heldInputGetter(entityId: string): () => RawInput | null {
    const existing = this.heldInputGetters.get(entityId)
    if (existing) return existing
    const getter = () => this.maskHeldInput(entityId)
    this.heldInputGetters.set(entityId, getter)
    return getter
  }

  /** Raw input with the keys held at handover time neutralized until they are released. */
  private maskHeldInput(entityId: string): RawInput | null {
    const raw = this.rawInputGetter?.() ?? null
    const held = this.heldInputKeys.get(entityId)
    if (!raw || !held) return raw
    const keys = raw.keys as unknown as Record<string, boolean>
    for (const key of [...held]) {
      if (key === 'touchDrive' || key === 'touchSteer') continue
      if (!keys[key]) held.delete(key)
    }
    const touch = raw.touch
    if (touch) {
      if (held.has('touchDrive') && touch.drive === 0) held.delete('touchDrive')
      if (held.has('touchSteer') && touch.steer === 0) held.delete('touchSteer')
    } else {
      held.delete('touchDrive')
      held.delete('touchSteer')
    }
    if (held.size === 0) {
      this.heldInputKeys.delete(entityId)
      return raw
    }
    const maskedKeys = { ...raw.keys }
    const maskedRecord = maskedKeys as unknown as Record<string, boolean>
    for (const key of held) {
      if (key === 'touchDrive' || key === 'touchSteer') continue
      maskedRecord[key] = false
    }
    if (!touch || (!held.has('touchDrive') && !held.has('touchSteer'))) {
      return { ...raw, keys: maskedKeys }
    }
    return {
      ...raw,
      keys: maskedKeys,
      touch: {
        drive: held.has('touchDrive') ? 0 : touch.drive,
        steer: held.has('touchSteer') ? 0 : touch.steer,
      },
    }
  }

  /**
   * Update serialised transformers on the render item and sync `enabled` on the live chain
   * when chain length matches config order. Otherwise rebuilds the chain asynchronously.
   *
   * Phase 1 shim: still accepts TransformerConfig[] from UI components; maps them to IDs
   * in a copy of worldTransformers using `${id}__live${i}` keys. Workspace (Phase 3+) will replace this.
   */
  syncEntityTransformers(id: string, configs: TransformerConfig[] | undefined): void {
    const item = this.items.get(id)
    if (!item) return
    // Even an in-place update or removal supersedes earlier asynchronous builds.
    this.transformerChainRequests.delete(item)
    this.physicsWorld?.clearVehicleControl(id)
    // A disabled or removed chain cannot renew its grab, even if the owner is
    // locked or culled and never executes another transformer frame.
    if (!configs?.some(config => config.enabled !== false)) {
      this.physicsWorld?.updateGrab(id)
      // A replacement may be built asynchronously. Stop the old chain now so
      // it cannot recreate the grab before the replacement is installed.
      for (const transformer of item.transformerChain?.getInConfigOrder() ?? []) {
        transformer.enabled = false
      }
    }

    // Map configs into worldTransformers and build the ID array
    // Live ids live in their own namespace and in a copy of the registry: `worldTransformers` is the document's
    // registry object, and real stage ids are named `${entityId}_tf${n}`, so writing `${id}_tf${i}` here would
    // overwrite real stages with whatever merged config happens to sit at index i.
    let transformerIds: string[] | undefined
    if (configs && configs.length > 0) {
      const live = { ...this.worldTransformers }
      transformerIds = configs.map((cfg, i) => {
        const tfId = `${id}__live${i}`
        live[tfId] = cfg
        return tfId
      })
      this.worldTransformers = live
    }

    const nextEntity: Entity = { ...item.entity, transformers: transformerIds }
    item.entity = nextEntity
    if (item.mesh.userData.entity !== undefined) {
      item.mesh.userData.entity = nextEntity
    }

    if (!configs?.length) {
      item.transformerChain = null
      this._tfEntityIdsDirty = true
      return
    }

    const chain = item.transformerChain
    if (chain) {
      const order = chain.getInConfigOrder()
      if (order.length === configs.length) {
        let needsRebuild = false
        for (let i = 0; i < configs.length; i++) {
          const t = order[i]
          const c = configs[i]
          if (t.needsRebuild && t.needsRebuild(c)) {
            needsRebuild = true
            break
          }
          t.enabled = c.enabled ?? true
          if (c.params) {
            t.setParams(c.params)
          }
          configureTransformerScheduling(t, c)
        }
        if (!needsRebuild) return
      }
    }

    this.requestTransformerChain(item, configs, 'sync')
  }

  get(id: string): RenderItem | undefined {
    return this.items.get(id)
  }

  private applyModelGrab(item: RenderItem, request: TransformInput['modelGrab'], release: TransformInput['modelThrow']): void {
    const physics = this.physicsWorld
    if (!physics) return
    if (release && physics.getGrabbedEntityId(item.entity.id) === release.targetId) {
      physics.throwGrab(item.entity.id, release.targetId, release.velocity)
      return
    }
    if (!request) {
      if (physics.getGrabbedEntityId(item.entity.id)) physics.updateGrab(item.entity.id)
      return
    }
    const socket = item.mesh.getObjectByName(request.socketName)
    if (!socket) {
      physics.updateGrab(item.entity.id)
      return
    }
    socket.getWorldPosition(this._grabSocketWorld)
    item.mesh.getWorldPosition(this._grabRootPosition)
    item.mesh.getWorldQuaternion(this._grabRootRotation)
    stripVisualBase(this._grabRootRotation, item.mesh, this._grabRootRotation)
    // Physics anchors are in unscaled body coordinates (meters). Subtracting
    // the displayed root also cancels render interpolation while retaining all
    // authored model scale, offsets and rotations in the socket hierarchy.
    this._grabPoint.copy(this._grabSocketWorld).sub(this._grabRootPosition).applyQuaternion(this._grabRootRotation.invert())
    if (request.minForwardDistance !== undefined) {
      this._grabPoint.z = Math.min(this._grabPoint.z, -request.minForwardDistance)
    }
    // The nearest search excludes held bodies. Keep this owner's existing
    // target while the socket request remains active.
    const targetId = request.targetId ?? (request.nearest
      ? physics.getGrabbedEntityId(item.entity.id) ??
        physics.nearestFreeDynamicBodyId(item.entity.id, this._grabSocketWorld, request.reach)
      : undefined)
    if (!targetId) return
    physics.updateGrab(item.entity.id, {
      targetId,
      localPoint: this._grabPoint,
      reach: request.reach,
      preserveContact: request.preserveContact,
      allowKinematic: request.allowKinematic,
    })
  }

  /**
   * Sync primitive shape wireframe overlays from world entities (entity.model + flag).
   * Does not trigger full scene reload; safe to call after inspector edits.
   */
  syncAllShapeWireframeOverlays(entities: Entity[]): void {
    syncAllShapeWireframeOverlaysForItems(entities, (id) => this.items.get(id))
  }

  private readonly characterPreviews = new Set<string>()

  requestCharacterGetUp(id: string, preview = false): boolean {
    const started = this.items.get(id)?.characterAnimation?.requestGetUp() ?? false
    if (started && preview) this.characterPreviews.add(id)
    return started
  }

  /** Advance requested previews when Builder physics is paused or unavailable. */
  advanceCharacterPreviews(dt: number): void {
    for (const id of this.characterPreviews) {
      const item = this.items.get(id)
      if (!item?.characterAnimation) {
        this.characterPreviews.delete(id)
        continue
      }
      item.characterAnimation.advance(item.mesh.position, dt)
    }
  }

  getPosition(id: string): Vec3 | null {
    const item = this.items.get(id)
    if (!item) return null
    const cached = item.hasPhysicsBody() ? this.physicsWorld?.getCachedTransform(id) : undefined
    if (cached) {
      return [cached.position.x, cached.position.y, cached.position.z]
    }
    return item.getPosition()
  }

  /**
   * Authoritative position as THREE.Vector3. Writes into out if provided to avoid allocation.
   */
  getPositionAsVector3(id: string, out?: THREE.Vector3): THREE.Vector3 | null {
    const item = this.items.get(id)
    if (!item) return null
    const cached = item.hasPhysicsBody() ? this.physicsWorld?.getCachedTransform(id) : undefined
    const p = cached ? null : item.getPosition()
    const x = cached ? cached.position.x : p![0]
    const y = cached ? cached.position.y : p![1]
    const z = cached ? cached.position.z : p![2]
    if (out) {
      out.set(x, y, z)
      return out
    }
    return new THREE.Vector3(x, y, z)
  }

  /**
   * Visual position as THREE.Vector3 for render-facing consumers (e.g. CameraController).
   * Writes into out if provided to avoid allocation.
   */
  getVisualPositionAsVector3(id: string, out?: THREE.Vector3): THREE.Vector3 | null {
    const item = this.items.get(id)
    if (!item) return null
    const [x, y, z] = item.getPosition()
    if (out) {
      out.set(x, y, z)
      return out
    }
    return new THREE.Vector3(x, y, z)
  }

  setPosition(id: string, v: Vec3): void {
    this.setPositionXYZ(id, v[0], v[1], v[2])
  }

  /** Hot path: no `Vec3` allocation (e.g. scripts / game API). */
  setPositionXYZ(id: string, x: number, y: number, z: number): void {
    this.items.get(id)?.setPositionXYZ(x, y, z)
    this.physicsWorld?.syncBodyToCache(id)
  }

  /** Max edge of the entity's world AABB in metres (0 when unknown); see {@link RenderItem.worldSize}. */
  getWorldSize(id: string): number {
    const size = this.items.get(id)?.worldSize ?? 0
    return Number.isFinite(size) && size > 0 ? size : 0
  }

  getRotation(id: string): Rotation | null {
    const item = this.items.get(id)
    if (!item) return null
    const cached = item.hasPhysicsBody() ? this.physicsWorld?.getCachedTransform(id) : undefined
    if (cached) {
      this._leadPoseRotation[0] = 0
      this._leadPoseRotation[1] = 0
      this._leadPoseRotation[2] = 0
      rapierQuaternionToEulerInto(cached.rotation, this._leadPoseRotation)
      return [this._leadPoseRotation[0], this._leadPoseRotation[1], this._leadPoseRotation[2]]
    }
    return item.getRotation()
  }

  /**
   * Authoritative rotation as THREE.Quaternion. Physics-backed entities read from the cached Rapier pose.
   */
  getRotationAsQuaternion(id: string, out?: THREE.Quaternion): THREE.Quaternion | null {
    const item = this.items.get(id)
    if (!item) return null
    const cached = item.hasPhysicsBody() ? this.physicsWorld?.getCachedTransform(id) : undefined
    if (cached) {
      const target = out ?? new THREE.Quaternion()
      return target.set(cached.rotation.x, cached.rotation.y, cached.rotation.z, cached.rotation.w)
    }
    return stripVisualBase(item.mesh.quaternion, item.mesh, out ?? new THREE.Quaternion())
  }

  /**
   * Visual rotation as THREE.Quaternion for render-facing consumers (e.g. CameraController).
   * Compensates for visual base quaternion so the result reflects logical rotation.
   */
  getVisualRotationAsQuaternion(id: string, out?: THREE.Quaternion): THREE.Quaternion | null {
    const item = this.items.get(id)
    if (!item) return null
    return stripVisualBase(item.mesh.quaternion, item.mesh, out ?? new THREE.Quaternion())
  }

  setRotation(id: string, v: Rotation): void {
    this.setRotationEuler(id, v[0], v[1], v[2])
  }

  /** Hot path: no `Rotation` array allocation. */
  setRotationEuler(id: string, rx: number, ry: number, rz: number): void {
    this.items.get(id)?.setRotationEuler(rx, ry, rz)
    this.physicsWorld?.syncBodyToCache(id)
  }

  /** Set entity rotation to identity [0, 0, 0] (Euler radians). */
  resetRotation(id: string): void {
    this.setRotationEuler(id, 0, 0, 0)
  }

  getScale(id: string): Vec3 | null {
    const item = this.items.get(id)
    return item ? item.getScale() : null
  }

  /** Mesh + entity only; use during scale gizmo drag. */
  patchScale(id: string, v: Vec3): void {
    const item = this.items.get(id)
    if (!item) return
    if (item.entity.characterRef) {
      // TransformControls may already have changed the mesh during a drag.
      item.mesh.scale.fromArray(item.entity.scale ?? [1, 1, 1])
      return
    }
    item.patchScale(v)
    // Instance rows are refreshed by the next batch sync; the cached batch sphere also covers the
    // instance corners, which a scale change moves.
    this.invalidateInstanceBounds(item)
  }

  /** Rebuild collider after scale gizmo drag (or external scale apply). */
  commitScalePhysics(id: string): void {
    const item = this.items.get(id)
    if (!item) return
    if (this.physicsWorld) {
      this.physicsWorld.updateShape(id, item.entity, item.mesh)
    }
    this.refreshCullingWorldSize(item)
    this.invalidateInstanceBounds(item)
  }

  /**
   * Scale gizmo commit: bake mesh.scale into shape dimensions (primitives) or modelScale (model/trimesh wrappers).
   * Resets mesh.scale and entity.scale to [1,1,1] when baking applies and updates physics.
   * @returns true if bake was applied; false for plane (no dimension bake) — caller should use commitScalePhysics.
   */
  applyGizmoScaleBake(id: string): boolean {
    const item = this.items.get(id)
    if (!item) return false
    if (item.entity.characterRef) {
      item.mesh.scale.fromArray(item.entity.scale ?? [1, 1, 1])
      return true
    }
    const mesh = item.mesh
    if (!(mesh instanceof THREE.Mesh)) return false

    const meshScale: Vec3 = [mesh.scale.x, mesh.scale.y, mesh.scale.z]

    if (isModelBackedMesh(mesh)) {
      const nextEntity = bakeMeshScaleIntoModelScaleEntity(item.entity, meshScale)
      mesh.scale.set(1, 1, 1)
      item.entity = nextEntity
      if (mesh.userData.entity !== undefined) {
        mesh.userData.entity = nextEntity
      }
      this.setModelTransform(id, { modelScale: nextEntity.modelScale ?? [1, 1, 1] })
      return true
    }

    const baked = bakeScaleIntoPrimitiveShape(item.entity, meshScale)
    if (!baked) {
      return false
    }

    mesh.scale.set(1, 1, 1)
    this.updateShape(id, baked)
    return true
  }

  /** Apply scale to mesh/entity and rebuild physics collider (inspector / pose sync). */
  setScale(id: string, v: Vec3): void {
    this.patchScale(id, v)
    this.commitScalePhysics(id)
  }

  /**
   * Apply model transform (position/rotation/scale/double-sided) to the mesh's model scene and, for trimesh, rebuild collider when position, rotation or scale changed.
   * Used for incremental updates so changing these fields does not trigger a full world reload.
   */
  setModelTransform(
    id: string,
    patch: { modelPosition?: Vec3; modelRotation?: Rotation; modelScale?: Vec3; doubleSided?: boolean }
  ): void {
    const item = this.items.get(id)
    if (!item) return
    const pending = this.materialRequests.get(item)
    if (pending && 'doubleSided' in patch) pending.doubleSided = patch.doubleSided || undefined
    applyModelTransformSync(id, item, patch, this.physicsWorld)
    this.refreshCullingWorldSize(item)
    // A model wrapper draws through children (never batchable), but a double-sided edit on a shared
    // material can still change which material the mesh ends up with.
    item.instanceDirty = true
    this.invalidateInstanceBounds(item)
  }

  /** Sync registry entity snapshot and GLTF material sides (no material allocation). */
  patchEntityAppearance(id: string, entity: Entity): void {
    const item = this.items.get(id)
    if (!item) return
    const pending = this.materialRequests.get(item)
    if (pending) pending.doubleSided = entity.doubleSided
    patchEntityAppearanceSync(item, entity)
    this.refreshCullingWorldSize(item)
    item.instanceDirty = true
    // Hiding an entity while it is batched has to leave the batch now, otherwise the batch keeps
    // drawing it and the write above (own `mesh.visible = false`) is overwritten on the next release.
    if (entity.visible === false && item.instanceBatch) this.releaseItem(item, 'caller')
  }

  /** Add a vector to the entity position. Uses internal buffer to avoid allocation. When resetVelocity is true, zeroes linear velocity so the move persists (e.g. under gravity). */
  addVectorToPosition(id: string, x: number, y: number, z: number, resetVelocity?: boolean): void {
    const pos = this.getPosition(id)
    if (!pos) return
    this._addVecBuf[0] = pos[0] + x
    this._addVecBuf[1] = pos[1] + y
    this._addVecBuf[2] = pos[2] + z
    this.setPosition(id, this._addVecBuf)
    if (resetVelocity && this.physicsWorld) {
      this.physicsWorld.setLinearVelocity(id, 0, 0, 0)
    }
  }

  /**
   * Set mesh color (RGB 0–1). Sync; only updates material.color on existing materials.
   *
   * A batched entity is promoted first: the colour belongs to that entity, so it needs its own
   * (clone-on-write) material instead of the batch material the other instances draw with.
   */
  setColor(id: string, r: number, g: number, b: number): void {
    const item = this.items.get(id)
    if (!item) return
    this.promoteForAppearanceWrite(item, 'colorOverride')
    setMeshColor(item.mesh, r, g, b)
  }

  /** Restore the material colors stashed by the first setColor (transformer output `color: null`). */
  resetColor(id: string): void {
    const item = this.items.get(id)
    if (!item) return
    this.promoteForAppearanceWrite(item, 'colorOverride')
    resetMeshColor(item.mesh)
  }

  /** Get mesh color (RGB 0–1). Returns first material color found, or null if none. */
  getColor(id: string): [number, number, number] | null {
    const item = this.items.get(id)
    if (!item) return null
    return getMeshColor(item.mesh)
  }

  /**
   * World-space up direction for the entity (Y-up convention). Useful for detecting orientation
   * (e.g. upside down: getUpVector(id).y < -0.5). Compensates for visual base quaternion.
   */
  getUpVector(id: string): Vec3 | null {
    const q = this.getRotationAsQuaternion(id)
    if (!q) return null
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q)
    return [up.x, up.y, up.z]
  }

  /**
   * World-space forward (−Z in local space) into `out`. Returns false if pose is unavailable.
   */
  getForwardVectorInto(id: string, out: Vec3): boolean {
    const q = this.getRotationAsQuaternion(id)
    if (!q) return false
    this._forwardScratch.set(0, 0, -1).applyQuaternion(q)
    out[0] = this._forwardScratch.x
    out[1] = this._forwardScratch.y
    out[2] = this._forwardScratch.z
    return true
  }

  /**
   * World-space forward direction for the entity (Three.js: -Z). Compensates for visual base quaternion.
   */
  getForwardVector(id: string): Vec3 | null {
    const q = this.getRotationAsQuaternion(id)
    if (!q) return null
    this._forwardScratch.set(0, 0, -1).applyQuaternion(q)
    return [this._forwardScratch.x, this._forwardScratch.y, this._forwardScratch.z]
  }

  /** First `car2` transformer's wheel angle (−1…1), or null if none. */
  getCar2WheelAngle(id: string): number | null {
    const chain = this.items.get(id)?.transformerChain
    if (!chain) return null
    for (const t of chain.getAll()) {
      if (t.type !== 'car2') continue
      const w = (t as { wheelAngle?: unknown }).wheelAngle
      if (typeof w === 'number' && Number.isFinite(w)) return w
    }
    return null
  }

  /**
   * Apply incremental physics property changes to an entity's body/collider directly.
   * Only the properties present in the patch are updated; others are left unchanged.
   */
  updatePhysics(id: string, patch: Partial<Pick<Entity, 'mass' | 'restitution' | 'friction' | 'linearDamping' | 'angularDamping' | 'bodyType' | 'colliderEnabled' | 'vehicleSuspension' | 'vehicleSuspensionSettings' | 'characterController' | 'kinematicVehicleController' | 'collisionGroups' | 'colliderSensor'>>): void {
    if (!this.physicsWorld) return
    const item = this.items.get(id)
    if (!item) return
    const pw = this.physicsWorld
    const previous = item.entity
    item.entity = { ...item.entity, ...patch }
    if (patch.linearDamping !== undefined) pw.setLinearDamping(id, patch.linearDamping)
    if (patch.angularDamping !== undefined) pw.setAngularDamping(id, patch.angularDamping)
    if (patch.restitution !== undefined) pw.setRestitution(id, patch.restitution)
    if (patch.friction !== undefined) pw.setFriction(id, patch.friction)
    if (patch.mass !== undefined) {
      const entity = item.entity
      pw.setMass(id, patch.mass, entity.shape, entity.scale)
    }
    if (previous.colliderEnabled !== item.entity.colliderEnabled || previous.colliderSensor !== item.entity.colliderSensor ||
      JSON.stringify(previous.collisionGroups) !== JSON.stringify(item.entity.collisionGroups) ||
      previous.bodyType !== item.entity.bodyType || !!previous.characterController !== !!item.entity.characterController ||
      !!previous.kinematicVehicleController !== !!item.entity.kinematicVehicleController ||
      previous.vehicleSuspension !== item.entity.vehicleSuspension) {
      pw.updateShape(id, item.entity, item.mesh)
    }
    if (patch.bodyType !== undefined && previous.bodyType !== item.entity.bodyType) {
      const entity = item.entity
      pw.setBodyType(id, patch.bodyType, entity.linearDamping, entity.angularDamping)
      pw.syncBodyToCache(id)
    }
    if (previous.colliderEnabled !== item.entity.colliderEnabled || previous.vehicleSuspension !== item.entity.vehicleSuspension || previous.bodyType !== item.entity.bodyType ||
      JSON.stringify(previous.vehicleSuspensionSettings) !== JSON.stringify(item.entity.vehicleSuspensionSettings)) {
      pw.configureVehicle(id, item.entity)
    }
    if (previous.colliderEnabled !== item.entity.colliderEnabled || previous.bodyType !== item.entity.bodyType ||
      JSON.stringify(previous.characterController) !== JSON.stringify(item.entity.characterController) ||
      JSON.stringify(previous.kinematicVehicleController) !== JSON.stringify(item.entity.kinematicVehicleController)) {
      pw.configureCharacter(id, item.entity)
    }
    if (!!previous.characterController !== !!item.entity.characterController) {
      item.configureCharacterAnimation(!!item.entity.characterController)
      this.attentionActorsDirty = true
    }
  }

  /**
   * Hot-swap the mesh geometry and rebuild the physics collider for a primitive shape change.
   * Returns true if the update was applied, false if the shape is trimesh (caller must fall back
   * to a full scene rebuild for trimesh shapes).
   */
  updateShape(id: string, newEntity: Entity): boolean {
    const item = this.items.get(id)
    if (!item) return false
    const applied = updateEntityShapeSync(id, item, newEntity, this.physicsWorld)
    if (applied) {
      this.refreshCullingWorldSize(item)
      // New geometry object (and possibly a new shadow flag): the batch key changes, so the next sync
      // moves the entity into the batch of the new key (or back to its own mesh).
      item.instanceDirty = true
    }
    return applied
  }

  /**
   * Replace the material on an entity's mesh with one created from the new MaterialRef,
   * or restore original model materials when newEntity.material is undefined (model/trimesh only).
   * For model-based meshes all child meshes are updated too.
   * Old material(s) are disposed when applying override. Async because texture loading may be required.
   *
   * A batched entity is promoted before the swap: it must hold its own material reference, and the
   * batch material (shared by its instances) must not be released by this entity's swap.
   */
  async updateMaterial(id: string, newEntity: Entity, assetResolver?: DisposableAssetResolver): Promise<void> {
    const item = this.items.get(id)
    if (!item) return
    const request = { doubleSided: newEntity.doubleSided }
    this.materialRequests.set(item, request)
    const isCurrent = () => this.items.get(id) === item && this.materialRequests.get(item) === request
    try {
      await updateEntityMaterialSync(item, newEntity.material, assetResolver, {
        isCurrent,
        doubleSided: () => request.doubleSided,
        beforeCommit: () => this.promoteForAppearanceWrite(item, 'materialOverride'),
      })
    } finally {
      if (this.materialRequests.get(item) === request) this.materialRequests.delete(item)
    }
  }

  /**
   * Refresh the cached culling bounds after load, scale, shape or model change: the world AABB's max
   * edge ({@link RenderItem.worldSize}) and its bounding-sphere radius
   * ({@link RenderItem.cullingRadius}, half-diagonal of the same box).
   */
  private refreshCullingWorldSize(item: RenderItem): void {
    item.worldSize = computeMeshWorldMaxExtent(item.mesh, item.entity)
    item.cullingRadius = computeMeshCullingRadius(item.mesh, item.worldSize)
  }

  /**
   * Per-frame culling driven by real camera descriptors (main view, plus the rear-view mirror when it
   * renders). The frame loop builds the descriptors once per frame and passes the CSS viewport height
   * and main-camera FOV in `view`, so pixel sizes are measured at the resolution the user sees.
   *
   * `stats` is filled in place (counters only, no allocation); pass the frame's `RenderStats` bundle.
   */
  applyScreenSpaceCulling(
    cameras: readonly CullingCamera[],
    settings: ResolvedDistanceCullingSettings,
    view: CullingViewContext,
    stats?: RenderStats,
    mobilePerformance = false,
  ): void {
    applyDistanceCullingPass(
      this.items.values(),
      cameras,
      settings,
      view,
      this.physicsWorld,
      this._culledSleepingForScripts,
      this._distanceCullingSleepToggle,
      stats,
      // Batched items are hidden by writing a zero-scale instance row; their own mesh stays hidden by
      // the batch manager, so the pass must not fight that write.
      this._instanceBatches,
      mobilePerformance,
    )
  }

  /**
   * View-less adapter kept for {@link SimulationFramePort} (the port only carries a camera position,
   * and it is not ours to extend). Culling then assumes the reference view (1080 CSS px, 55 deg
   * vertical FOV) and the engine pixel default because it cannot tell an authored legacy ratio from
   * the default constant.
   *
   * The scene frame loop calls {@link applyScreenSpaceCulling} with the real camera descriptors
   * instead; this path stays correct for the hard cap and for the `sleepCulled` bookkeeping.
   */
  applyDistanceCulling(camPos: THREE.Vector3, settings: DistanceCullingSettings): void {
    applyDistanceCullingPass(
      this.items.values(),
      camPos,
      settings,
      this.physicsWorld,
      this._culledSleepingForScripts,
      this._distanceCullingSleepToggle,
      undefined,
      this._instanceBatches,
    )
  }

  /**
   * Distance half of the directional-shadow caster rule, once per frame: read the shadow settings from
   * the scene a single time, then switch `castShadow` off for casters outside the shadow distance
   * (see {@link syncShadowCastersForPass}). The size rule and the "planes never cast" rule keep coming
   * from the load / shape-change path, so this pass only ever *multiplies* them.
   */
  syncShadowCasters(scene: THREE.Scene, camera: THREE.Camera): void {
    syncShadowCastersForPass(this.items.values(), scene, camera, this._batchList)
  }

  /** Restore visibility and physics; call when culling is disabled. */
  clearDistanceCulling(): void {
    clearDistanceCullingPass(
      this.items.values(),
      this.physicsWorld,
      this._culledSleepingForScripts,
      this._distanceCullingSleepToggle,
      this._instanceBatches,
    )
  }

  // -----------------------------------------------------------------------------------------------
  // Instanced batching
  // -----------------------------------------------------------------------------------------------

  /** True while the entity is drawn through a batch instead of its own mesh. */
  isInstanced(id: string): boolean {
    return this.items.get(id)?.instanceBatch != null
  }

  /**
   * Replace the set of entities that must draw their own mesh this frame: the current selection and
   * the camera target. Called by `SceneView` when either changes.
   *
   * Promotion happens here, not on the next sync, so the entity that was just selected has its own
   * mesh (and therefore its gizmo and material) back in the same tick. `promote` is idempotent, and
   * the next {@link syncInstanceBatches} cannot silently re-batch the id while it stays in this list.
   */
  setInstancingExclusions(ids: readonly string[]): void {
    this._instancingExcluded.clear()
    for (const id of ids) {
      if (typeof id === 'string' && id.length > 0) this._instancingExcluded.add(id)
    }
    for (const id of this._instancingExcluded) {
      const item = this.items.get(id)
      if (item?.instanceBatch) this.releaseItem(item, 'selection')
    }
  }

  /**
   * Keep one entity on its own mesh until cleared (gizmo drag, paint target, diagnostics). Independent
   * of {@link setInstancingExclusions} so a selection change cannot clear it by accident.
   */
  setMustDrawAlone(id: string, value: boolean): void {
    if (typeof id !== 'string' || id.length === 0) return
    if (!value) {
      this._mustDrawAlone.delete(id)
      return
    }
    this._mustDrawAlone.add(id)
    const item = this.items.get(id)
    if (item?.instanceBatch) this.releaseItem(item, 'gizmo')
  }

  /** Entity id behind a `raycaster` hit on a batch mesh, or `null` (culled, released, not a batch). */
  resolveInstancePick(
    object: THREE.Object3D | null | undefined,
    instanceId: number | null | undefined,
  ): string | null {
    return this._instanceBatches.resolvePick(object, instanceId)
  }

  /**
   * One instancing pass. Call once per frame after the pose sync and the culling pass, before render.
   *
   * Attention, in order:
   * 1. **Eligibility census.** Refresh the cached batch key of items whose drawn state changed, then
   *    count how many eligible entities hold each key. A key needs {@link MIN_INSTANCES_PER_BATCH}
   *    holders to become a batch; everything below that stays a detail mesh.
   * 2. **Join / leave.** Each eligible item gets a slot in the batch of its key and its pose written
   *    from `position`/`quaternion`/`scale` - not `matrixWorld`, because the scene graph traversal for
   *    this frame has not run yet. Everything else is handed back to its own mesh.
   * 3. **Bounds and stats.** Empty batches are disposed, the rest get their bounding sphere refreshed
   *    (forced every {@link BATCH_BOUNDS_REFRESH_FRAMES} frames), and the instanced/detail split is
   *    written into `stats`.
   *
   * Allocation-free per entity: the key string is cached, the pose goes through one module-level
   * `Matrix4`, and a slot is only written when its row actually changed.
   */
  syncInstanceBatches(stats?: RenderStats, mobilePerformance = false): void {
    const counts = this._instanceKeyCounts
    counts.clear()
    const excluded = this._instancingExcluded
    const alone = this._mustDrawAlone

    // 1. Eligibility + key census.
    for (const item of this.items.values()) {
      if (item.instanceDirty) this.refreshInstanceEligibility(item)
      const key = item.instanceKey
      const eligible =
        key !== null && !excluded.has(item.entity.id) && !alone.has(item.entity.id)
      item.instanceEligible = eligible
      if (!eligible) continue
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }

    // 2. Join / leave the batch of the item's key.
    let detailMeshes = 0
    for (const item of this.items.values()) {
      if (item.instanceEligible && (counts.get(item.instanceKey as string) ?? 0) >= MIN_INSTANCES_PER_BATCH) {
        this.batchItem(item)
        continue
      }
      if (item.instanceBatch) this.releaseItem(item, 'caller')
      // Visibly drawn as its own mesh: the authored `visible` flag and this frame's cull decision.
      if (item.entity.visible !== false && !item.renderCulled) detailMeshes += 1
    }

    // 3. Bounds, empty-batch pruning and the frame-stats split.
    this._batchBoundsFrame += 1
    const boundsOptions =
      this._batchBoundsFrame % BATCH_BOUNDS_REFRESH_FRAMES === 0 ? _forceBoundsOptions : undefined
    let batchesDrawn = 0
    let instancesDrawn = 0
    let live = 0
    for (let i = 0; i < this._batchList.length; i += 1) {
      const batch = this._batchList[i] as InstanceBatch
      if (batch.count === 0) {
        this._instanceBatches.disposeBatch(batch)
        continue
      }
      this._instanceBatches.setMobileCompaction(batch, mobilePerformance)
      this._instanceBatches.updateBatchBounds(batch, boundsOptions)
      batchesDrawn += 1
      instancesDrawn += batch.activeInstances
      this._batchList[live] = batch
      live += 1
    }
    this._batchList.length = live

    if (stats) {
      stats.instancedEntities = instancesDrawn
      stats.instancedBatches = batchesDrawn
      stats.detailMeshes = detailMeshes
    }
  }

  /**
   * Batch eligibility, in one place. An entity may be drawn by an `InstancedMesh` only when **all** of
   * these hold; anything else keeps its own mesh and renders exactly as before:
   *
   * 1. a single `THREE.Mesh` (not an `InstancedMesh` / `BatchedMesh` / skinned mesh),
   * 2. no children (a model or trimesh wrapper draws through its child hierarchy),
   * 3. geometry without morph targets,
   * 4. a single material, without a video texture (a live element cannot be instanced),
   * 5. no per-entity appearance override: the material must still be the *shared* cache instance, not a
   *    clone-on-write copy (`mat-unique/...`) that carries one entity's colour,
   * 6. geometry **and** material owned by the shared-asset cache - that is what makes two entities
   *    collide on one key at all,
   * 7. `entity.visible !== false`,
   * 8. not selected, not the camera target, not required to draw alone (checked per frame by
   *    {@link syncInstanceBatches}, because those change without any mesh write).
   *
   * A uniform `mesh.scale` is applied through the instance matrix, so scale is *not* an exclusion.
   */
  private refreshInstanceEligibility(item: RenderItem): void {
    item.instanceDirty = false
    item.instanceKey = this.computeInstanceKey(item)
  }

  private computeInstanceKey(item: RenderItem): string | null {
    const mesh = item.mesh
    if (item.entity.visible === false) return null
    if (!(mesh instanceof THREE.Mesh)) return null
    const instanced = mesh as THREE.Mesh & { isInstancedMesh?: boolean; isBatchedMesh?: boolean; isSkinnedMesh?: boolean }
    if (instanced.isInstancedMesh === true) return null
    if (instanced.isBatchedMesh === true) return null
    if (instanced.isSkinnedMesh === true) return null
    if (mesh.children.length > 0) return null
    if (mesh.userData.usesModel === true || mesh.userData.isTrimeshSource === true) return null
    // `Mesh` fills `morphTargetInfluences` from the geometry's morph attributes in its constructor, so
    // this is the allocation-free equivalent of "the geometry has morph targets".
    if (mesh.morphTargetInfluences !== undefined) return null

    const geometry = mesh.geometry
    const material = Array.isArray(mesh.material) ? null : mesh.material
    if (!geometry || !material) return null
    if (geometryCacheKey(geometry) === undefined) return null
    const materialKey = materialCacheKey(material)
    if (materialKey === undefined || materialKey.startsWith(UNIQUE_MATERIAL_KEY_PREFIX)) return null
    const map = (material as THREE.Material & { map?: THREE.Texture | null }).map
    if (map instanceof THREE.VideoTexture) return null
    if ((map as { isVideoTexture?: boolean } | null | undefined)?.isVideoTexture === true) return null

    // The *size* verdict, not the live flag: the per-frame shadow caster pass writes `mesh.castShadow`
    // from the distance rule, and a key that followed that would re-batch every entity each time the
    // camera crossed the caster band - and split one group into "near casters" and "far casters".
    // What belongs in the key is "does this entity cast when it is in range", which is stable.
    _instanceFlags.castShadow = item.shadowCastsBySize
    _instanceFlags.receiveShadow = mesh.receiveShadow
    _instanceFlags.renderOrder = mesh.renderOrder
    return instanceBatchKey(geometry, material, _instanceFlags)
  }

  /** Put one eligible item into the batch of its key (or into a second batch when that one is full). */
  private batchItem(item: RenderItem): void {
    const mesh = item.mesh
    const key = item.instanceKey
    if (key === null) return
    let batch = item.instanceBatch
    if (batch === null || batch.disposed || batch.key !== key || batch.isFull) {
      batch = this.openBatch(item, key)
    }
    // A batch is a scene root, like the entity meshes it replaces, so frustum culling and picking see
    // it in `scene.children`. Reparent only when the entity meshes moved (load, after a scene swap).
    const parent = mesh.parent
    if (parent && batch.parent !== parent) {
      batch.parent = parent
      if (batch.mesh.parent !== parent) parent.add(batch.mesh)
    }

    _instancePose.compose(mesh.position, mesh.quaternion, mesh.scale)
    const slot = this._instanceBatches.slotOf(batch, item.entity.id)
    if (slot === ASSIGN_REJECTED || !poseRowMatches(batch, slot, _instancePose.elements)) {
      const assigned = this._instanceBatches.assign(batch, item.entity.id, _instancePose, {
        mesh,
        visible: !item.renderCulled,
      })
      if (assigned === ASSIGN_REJECTED) {
        // Refused (capacity, non-finite pose): keep the entity's own mesh rather than lose it.
        item.instanceBatch = null
        this.applyOwnMeshVisibility(item)
        return
      }
      item.instanceBatch = batch
      return
    }
    item.instanceBatch = batch
  }

  private openBatch(item: RenderItem, key: string): InstanceBatch {
    const mesh = item.mesh
    // Same fields `computeInstanceKey` folded into `key` (see the note there about `castShadow`).
    _instanceFlags.castShadow = item.shadowCastsBySize
    _instanceFlags.receiveShadow = mesh.receiveShadow
    _instanceFlags.renderOrder = mesh.renderOrder
    const holders = this._instanceKeyCounts.get(key) ?? MIN_INSTANCES_PER_BATCH
    const batch = this._instanceBatches.acquireBatch(
      { geometry: mesh.geometry, material: mesh.material, flags: _instanceFlags },
      { parent: mesh.parent ?? null, initialCapacity: holders },
    )
    if (!this._batchList.includes(batch)) this._batchList.push(batch)
    return batch
  }

  /**
   * Take an entity out of its batch (swap-with-last, so no slot is wasted) and give it its own mesh
   * back. The mesh transform is untouched: this only changes *how* the entity is submitted.
   */
  private releaseItem(item: RenderItem, reason: PromotionReason): void {
    const batch = item.instanceBatch
    item.instanceBatch = null
    item.instanceEligible = false
    if (batch) this._instanceBatches.promote(item.entity.id, reason)
    this.applyOwnMeshVisibility(item)
  }

  /** Authoritative `mesh.visible` for an entity that draws its own mesh (authored flag + culling). */
  private applyOwnMeshVisibility(item: RenderItem): void {
    item.mesh.visible = item.entity.visible !== false && !item.renderCulled
  }

  /** A per-entity appearance write needs the entity's own material: promote, then let the caller write. */
  private promoteForAppearanceWrite(item: RenderItem, reason: PromotionReason): void {
    if (item.instanceBatch) this.releaseItem(item, reason)
    item.instanceDirty = true
  }

  /** Drop the cached whole-batch bounds (scale changes move instance corners, not just centres). */
  private invalidateInstanceBounds(item: RenderItem): void {
    if (item.instanceBatch) this._instanceBatches.invalidateBatchBounds(item.instanceBatch)
  }

  /**
   * Execute transformers for all entities before physics step.
   * This generates forces that are then applied to physics bodies.
   */
  private _tfEntityIds: string[] = []
  private _tfEntityIdsDirty = true

  /** Mark the transformer entity set as needing resync (call on add/remove). */
  markTransformerSetDirty(): void {
    this._tfEntityIdsDirty = true
  }

  /** True when the chain includes an enabled preset that opts into wake-on-keyboard-for-sleeping body. */
  private chainWantsWakeOnKeyboardInput(chain: TransformerChain): boolean {
    for (const t of chain.getAll()) {
      if (t.enabled && t.wantsWakeOnAnyInput) {
        return true
      }
    }
    return false
  }

  /** Clock used when the caller does not supply a display-frame index. */
  getGameTesterNextTransformerFrameIndex(): number {
    return this._transformerFrameIndex
  }

  restoreGameTesterNextTransformerFrameIndex(index: number): void {
    if (!Number.isSafeInteger(index) || index < 0) throw new Error('Invalid transformer frame index')
    this._transformerFrameIndex = index
  }

  executeTransformers(dt: number, wind?: Vec3, frameIndex?: number): void {
    if (!this.physicsWorld) return
    clearCoordinateEntries()
    this.physicsWorld.resetAllForces()
    this._grabRequests.length = 0

    if (this._tfEntityIdsDirty) {
      this._tfEntityIds.length = 0
      for (const item of this.items.values()) {
        if (item.transformerChain && item.hasPhysicsBody()) {
          this._tfEntityIds.push(item.entity.id)
        }
      }
      this.physicsWorld.setTouchingCacheEntityIds(this._tfEntityIds)
      this._tfEntityIdsDirty = false
    }

    const input = this._tfInput
    input.frameIndex = frameIndex ?? this._transformerFrameIndex++
    const env = this._tfEnvironment
    const controlledId = this.controlledEntityIdRef?.current ?? null
    if (controlledId) {
      const ctrlItem = this.items.get(controlledId)
      if (ctrlItem?.transformerChain && ctrlItem.hasPhysicsBody()) {
        if (ctrlItem.distanceCullingPhysicsFrozen) {
          this.physicsWorld.enableBodyFromCulling(controlledId)
          ctrlItem.distanceCullingPhysicsFrozen = false
        }
        this.physicsWorld.wakeDynamicAndRefreshTransformCache(controlledId)
      }
    }

    const traceTargetId = getTransformerTraceTargetEntityId()
    const profiling = isTransformerProfilerEnabled()
    const rawKeyboardHeld = hasTrackedKeyboardActivity(this.rawInputGetter?.() ?? null)

    for (const entityId of this._tfEntityIds) {
      const item = this.items.get(entityId)
      if (!item?.transformerChain) continue
      if (!item.hasPhysicsBody()) continue

      let cached = this.physicsWorld.getCachedTransform(item.entity.id)
      if (!cached) continue
      const isControlled = controlledId !== null && item.entity.id === controlledId
      if (item.vehicleTransitionLocked) continue
      // Keep the controlled character at its starting pose until the get-up
      // clip finishes. Other entities and the physics world continue normally.
      if (isControlled && item.characterAnimation?.isGetUpLocked) continue
      const isTraceTarget =
        (traceTargetId !== null && item.entity.id === traceTargetId) ||
        isAgentObservationTraceEntity(item.entity.id)
      // Sleeping dynamics run their chain only at a low rate (SLEEP_TICK_INTERVAL, with the accumulated dt) to save work —
      // unless controlled (always woken above), the Builder transformer trace target (UI needs publishTransformerLiveTrace),
      // or a wake-on-input transformer (e.g. car2) with held keys. The low-rate tick matters for autonomous chains (an AI
      // driver that stopped and fell asleep): skipping them entirely meant the chain could never decide to move again,
      // so the body slept forever (until a collision or a world rebuild woke it). A tick whose output is inert keeps the
      // body asleep; any force / torque / pose wakes it (PhysicsWorld.applyForce wakes, zero vectors do not).
      let stepDt = dt
      let sleepTick = false
      if (!isControlled && cached.isSleeping && !isTraceTarget) {
        if (rawKeyboardHeld && this.chainWantsWakeOnKeyboardInput(item.transformerChain)) {
          this.physicsWorld.wakeDynamicAndRefreshTransformCache(item.entity.id)
          const refreshed = this.physicsWorld.getCachedTransform(item.entity.id)
          if (!refreshed || refreshed.isSleeping) continue
          cached = refreshed
        } else {
          const acc = (this._sleepTickDt.get(item.entity.id) ?? 0) + dt
          if (acc < SLEEP_TICK_INTERVAL) {
            this._sleepTickDt.set(item.entity.id, acc)
            continue
          }
          this._sleepTickDt.set(item.entity.id, 0)
          stepDt = acc
          sleepTick = true
        }
      }
      if (!isControlled && item.distanceCulled) continue

      clearActionRecord(this._tfActions)
      // Frame-scheduled stages republish held blackboard values.
      // Start opted-in chains with a fresh blackboard for this entity.
      if (item.transformerChain.getAll().some(t => t.enabled && transformerUsesFrameScheduling(t))) {
        ;(input as unknown as { av: Record<string, unknown> }).av = {}
      }
      input.target = undefined
      input.modelLookAt = undefined
      input.modelFrozen = false
      input.modelGrab = undefined
      input.modelThrow = undefined
      input.modelReach = undefined
      input.modelJoint = undefined
      input.modelJoints = undefined
      input.grabbedEntityId = this.physicsWorld.getGrabbedEntityId(item.entity.id)
      input.entityId = item.entity.id
      input.isControlled = isControlled
      input.controlledEntityId = controlledId
      input.forceTransformerUpdate = isControlled ||
        (rawKeyboardHeld && this.chainWantsWakeOnKeyboardInput(item.transformerChain))
      input.deltaTime = stepDt
      this._tfAccumulatedForce[0] = 0
      this._tfAccumulatedForce[1] = 0
      this._tfAccumulatedForce[2] = 0
      this._tfAccumulatedTorque[0] = 0
      this._tfAccumulatedTorque[1] = 0
      this._tfAccumulatedTorque[2] = 0

      this._tfPosition[0] = cached.position.x
      this._tfPosition[1] = cached.position.y
      this._tfPosition[2] = cached.position.z
      rapierQuaternionToEulerInto(cached.rotation, this._tfRotation)
      this._tfQuaternion[0] = cached.rotation.x
      this._tfQuaternion[1] = cached.rotation.y
      this._tfQuaternion[2] = cached.rotation.z
      this._tfQuaternion[3] = cached.rotation.w

      this._tfVelocity[0] = cached.linvel.x
      this._tfVelocity[1] = cached.linvel.y
      this._tfVelocity[2] = cached.linvel.z
      this._tfAngularVelocity[0] = cached.angvel.x
      this._tfAngularVelocity[1] = cached.angvel.y
      this._tfAngularVelocity[2] = cached.angvel.z

      env.wind = wind ?? undefined
      env.vehicleSuspension = item.entity.vehicleSuspension === true && item.entity.bodyType === 'dynamic'
      env.isGrounded = item.entity.vehicleSuspension === true && this.physicsWorld.isVehicleGrounded(item.entity.id)
      const cachedTouch = this.physicsWorld.getCachedTouching(item.entity.id)
      if (cachedTouch) {
        env.isTouchingObject = cachedTouch.touching
        env.isTouchingSide = cachedTouch.touchingSide === true
        if (cachedTouch.supportVelocity) {
          env.supportVelocity = cachedTouch.supportVelocity
        } else {
          env.supportVelocity = undefined
        }
      } else {
        const touching = this.physicsWorld.isEntityTouchingAny(item.entity.id) ?? false
        env.isTouchingObject = touching
        env.isTouchingSide = undefined
        if (touching) {
          const support = this.physicsWorld.getAverageSupportVelocity(item.entity.id)
          env.supportVelocity = support ?? undefined
        } else {
          env.supportVelocity = undefined
        }
      }
      // Legacy Car2 uses body contacts instead of suspension rays. A wall
      // alone cannot supply traction, even though it is an object contact.
      if (!env.vehicleSuspension && item.transformerChain.getAll().some(t => t.enabled && t.type === 'car2')) {
        env.isGrounded = cachedTouch?.supported === true
        env.supportVelocity = cachedTouch?.groundVelocity
      }

      // Execute transformer chain
      let traceSteps: TransformerTraceStep[] | undefined
      if (isTraceTarget) {
        traceSteps = []
      }
      let output: TransformOutput
      setTransformerRuntimeEntityLookup((id) => this.items.get(id)?.entity)
      setTransformerRuntimeLivePositionLookup((id) => this.getPosition(id))
      const raycastEntityId = item.entity.id
      setTransformerRuntimeRaycast((origin, dir, maxDist) =>
        this.physicsWorld!.raycast(
          origin[0],
          origin[1],
          origin[2],
          dir[0],
          dir[1],
          dir[2],
          maxDist,
          raycastEntityId,
        ),
      )
      if (isTransformerSnapshotArmed(item.entity.id)) {
        const pw = this.physicsWorld!
        const sid = item.entity.id
        setTransformerSnapshotPhysicsProbe(() => ({
          linvel: pw.getLinearVelocity(sid),
          contacts: pw.getContactSummary(sid),
        }))
      }
      const chainT0 = profilerNow()
      input.chainMs = getSmoothedChainMs(item.entity.id)
      try {
        output = item.transformerChain.execute(input, stepDt, traceSteps)
        item.modelMotion?.setLookAt(input.modelLookAt)
        item.modelMotion?.setReach(input.modelReach)
        item.modelMotion?.setJoints(input.modelJoint, input.modelJoints)
        item.modelMotion?.setFrozen(Boolean(input.modelFrozen))
        if (input.modelGrab || input.modelThrow || input.grabbedEntityId) {
          this._grabRequests.push({ item, grab: input.modelGrab, release: input.modelThrow })
        }
      } finally {
        const chainDt = profilerNow() - chainT0
        noteChainMs(item.entity.id, chainDt)
        if (profiling) recordChainTiming(item.entity.id, chainDt)
        setTransformerSnapshotPhysicsProbe(null)
        setTransformerRuntimeEntityLookup(null)
        setTransformerRuntimeLivePositionLookup(null)
        setTransformerRuntimeRaycast(null)
      }
      if (traceSteps) {
        publishTransformerLiveTrace(item.entity.id, traceSteps)
      }

      // The socket joint owns the held body's motion until release. Continue
      // evaluating its chain so visual output and transformer state can update.
      if (!this.physicsWorld.isGrabbed(item.entity.id)) {
        if (output.characterMotion) this.physicsWorld.setCharacterMotion(item.entity.id, output.characterMotion)
        if (output.vehicleControl) this.physicsWorld.setVehicleControl(item.entity.id, output.vehicleControl)
        else if (item.entity.vehicleSuspension) this.physicsWorld.clearVehicleControl(item.entity.id)
        if (sleepTick && isInertOutput(output)) continue

        // Apply forces to physics body (hasPhysicsBody() is guaranteed by loop guard)
        if (output.force) {
          this.physicsWorld.applyForceFromTransformer(item.entity.id, output.force)
        }
        if (output.impulse) {
          this.physicsWorld.applyImpulseFromTransformer(item.entity.id, output.impulse)
        }
        if (output.torque) {
          this.physicsWorld.applyTorqueFromTransformer(item.entity.id, output.torque)
        }
        // A suspended vehicle can steer only through supported wheels.
        // Keep its physical angular velocity intact while it is airborne.
        if (output.addRotation != null && (!env.vehicleSuspension || env.isGrounded === true)) {
          this._addRotationBuf[0] = this._tfRotation[0] + output.addRotation[0]
          this._addRotationBuf[1] = this._tfRotation[1] + output.addRotation[1]
          this._addRotationBuf[2] = this._tfRotation[2] + output.addRotation[2]
          this.physicsWorld.applyRotationFromTransformer(item.entity.id, this._addRotationBuf)
        }
        if (output.setPose) {
          const p = output.setPose.position
          const r = output.setPose.rotation
          if (cached.isKinematic) {
            this.physicsWorld.setNextKinematicPose(item.entity.id, p[0], p[1], p[2], r)
          } else {
            this.physicsWorld.setPosition(item.entity.id, p[0], p[1], p[2])
            this.physicsWorld.setRotation(item.entity.id, r)
            this.physicsWorld.setLinearVelocity(item.entity.id, 0, 0, 0)
            this.physicsWorld.setAngularVelocity(item.entity.id, 0, 0, 0)
          }
        }
      }
      if (output.color) {
        this.setColor(item.entity.id, output.color[0], output.color[1], output.color[2])
      } else if (output.color === null) {
        this.resetColor(item.entity.id)
      }
    }
    // Resolve interactions after all chains. The released body's authored launch
    // velocity cannot otherwise be overwritten by a later drive transformer.
    for (const { item, grab, release } of this._grabRequests) this.applyModelGrab(item, grab, release)
  }

  /** Rebuild the small actor list only when registry membership or rig settings change. */
  private ensureAttentionActors(): void {
    if (!this.attentionActorsDirty) return
    this.attentionActorsDirty = false
    this.attentionActors = []
    for (const item of this.items.values()) {
      // Tagged animated rigs can participate even without a character controller.
      if (!item.characterAnimation && !item.entity.characterController) {
        const modelId = item.mesh.userData.modelId as string | undefined
        if (!modelId || !this.modelsWithoutAttention.has(modelId)) {
          item.characterAnimation = CharacterAnimation.create(item.mesh, true)
          if (modelId && !item.characterAnimation) this.modelsWithoutAttention.add(modelId)
        }
        if (item.characterAnimation) item.modelMotion = null
      }
      if (item.entity.characterController || item.characterAnimation?.hasAttention) this.attentionActors.push(item)
    }
  }

  /** Refresh target context after the camera update. Animation time advances only in physics sync. */
  updateCharacterAttention(camera: THREE.Camera): void {
    this.ensureAttentionActors()
    if (!this.attentionActors.some((item) => item.characterAnimation?.hasAttention)) return
    camera.getWorldPosition(this.attentionCameraPosition)
    this.attentionPositions.length = 0
    for (const item of this.attentionActors) {
      if (item.entity.visible === false || !item.mesh.visible || item.renderCulled) continue
      const position = item.characterAnimation?.focusPosition(new THREE.Vector3()) ??
        item.mesh.getWorldPosition(new THREE.Vector3())
      if (!item.characterAnimation?.hasAttention) {
        const shape = item.entity.shape
        const height = shape && 'height' in shape ? shape.height : 1.8
        position.y += height * 0.35
      }
      this.attentionPositions.push({ id: item.entity.id, position })
    }
    for (const item of this.attentionActors) {
      if (item.entity.visible === false || !item.mesh.visible || item.renderCulled) continue
      const selfId = item.entity.id
      item.characterAnimation?.setAttentionContext(this.attentionPositions, this.attentionCameraPosition, selfId,
        (from, to, targetId) => {
          if (!this.physicsWorld) return true
          const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z
          const hit = this.physicsWorld.raycast(from.x, from.y, from.z, dx, dy, dz, Math.hypot(dx, dy, dz), selfId)
          return !hit.hit || hit.entityId === targetId
        })
    }
  }

  /** Copy cached physics poses, advance animation once per step, then sync model colliders. */
  syncFromPhysics(dt = 1 / 60): void {
    if (!this.physicsWorld) return
    this.ensureAttentionActors()
    
    for (const id of this.physicsWorld.getMovingBodyIds()) {
      const item = this.items.get(id)
      if (!item?.hasPhysicsBody()) continue
      if (item.distanceCullingPhysicsFrozen) continue

      // Use cached transforms instead of direct body access to avoid WASM aliasing
      const cached = this.physicsWorld.getCachedTransform(item.entity.id)
      if (!cached) continue

      const state = this._visualPoseStates.syncFromCached(item.entity.id, cached)
      item.mesh.position.copy(state.currentPosition)
      item.mesh.quaternion.copy(state.currentRotation)
      applyVisualBase(item.mesh.quaternion, item.mesh)
      if ((item.entity.bodyType ?? 'static') !== 'static') item.modelMotion?.advance(state.currentPosition, dt)
      if (item.characterAnimation?.usesFootPlant) {
        item.characterAnimation.advance(state.currentPosition, dt, point => this.physicsWorld?.sampleGround(point, id) ?? null,
          this.physicsWorld.getCharacterMotionState(id))
      } else {
        item.characterAnimation?.advance(state.currentPosition, dt)
      }
      this.syncModelColliders(item)
    }
    for (const item of this.attentionActors) {
      if ((item.entity.bodyType ?? 'static') === 'static') item.characterAnimation?.advance(item.mesh.position, dt)
    }
  }

  /**
   * Re-anchor extra body colliders to their model nodes after the pose for this frame is known.
   * The collider then resolves contacts in the next physics step, so a swinging arm is confined
   * instead of passing through geometry.
   */
  private syncModelColliders(item: RenderItem): void {
    const specs = item.entity.modelColliders
    const physics = this.physicsWorld
    if (!specs?.length || !physics) return
    const mesh = item.mesh
    mesh.updateWorldMatrix(true, true)
    mesh.getWorldPosition(this._modelColliderRootPosition)
    mesh.getWorldQuaternion(this._modelColliderRootRotation)
    stripVisualBase(this._modelColliderRootRotation, mesh, this._modelColliderRootRotation)
    this._modelColliderRootRotation.invert()
    for (const [index, spec] of specs.entries()) {
      const node = mesh.getObjectByName(spec.nodeName)
      if (!node) continue
      node.getWorldPosition(this._modelColliderPoint)
      node.getWorldQuaternion(this._modelColliderNodeRotation)
      this._modelColliderRotation.copy(this._modelColliderNodeRotation)
      if (spec.rotation) {
        this._modelColliderEuler.set(spec.rotation[0], spec.rotation[1], spec.rotation[2])
        this._modelColliderRotation.multiply(this._modelColliderEulerRotation.setFromEuler(this._modelColliderEuler))
      }
      if (spec.offset) {
        this._modelColliderOffset.set(spec.offset[0], spec.offset[1], spec.offset[2])
          .applyQuaternion(this._modelColliderNodeRotation)
        this._modelColliderPoint.add(this._modelColliderOffset)
      }
      this._modelColliderPoint.sub(this._modelColliderRootPosition).applyQuaternion(this._modelColliderRootRotation)
      this._modelColliderRotation.premultiply(this._modelColliderRootRotation)
      physics.setModelColliderPose(item.entity.id, index, this._modelColliderPoint, this._modelColliderRotation)
    }
  }

  /**
   * Apply display-only interpolation after authoritative physics sync.
   * Scripts/transformers continue to read cached physics state through authoritative getters.
   */
  applyInterpolatedVisualPoses(alpha: number): void {
    if (!this.physicsWorld) return

    for (const id of this.physicsWorld.getMovingBodyIds()) {
      const item = this.items.get(id)
      if (!item?.hasPhysicsBody()) continue
      if (item.distanceCullingPhysicsFrozen) continue
      const state = this._visualPoseStates.get(item.entity.id)
      if (!state?.initialized) continue

      interpolateVisualPose(
        state.visualPosition,
        state.visualRotation,
        state.previousPosition,
        state.currentPosition,
        state.previousRotation,
        state.currentRotation,
        alpha,
      )
      item.mesh.position.copy(state.visualPosition)
      item.mesh.quaternion.copy(state.visualRotation)
      applyVisualBase(item.mesh.quaternion, item.mesh)
      if (item.characterAnimation?.usesFootPlant) {
        item.characterAnimation.refreshFootPlant()
      }
    }
  }

  /**
   * Get all current poses (position and rotation) for all entities.
   * Used to preserve poses across scene reloads.
   */
  getAllPoses(): Map<string, { position: Vec3; rotation: Rotation; scale: Vec3 }> {
    const poses = new Map<string, { position: Vec3; rotation: Rotation; scale: Vec3 }>()
    for (const [id, item] of this.items) {
      poses.set(id, {
        position: this.getPosition(id) ?? item.getPosition(),
        rotation: this.getRotation(id) ?? item.getRotation(),
        scale: item.getScale(),
      })
    }
    return poses
  }

  /**
   * Clear all items and dispose resources.
   * Note: This does NOT dispose the physics world - caller should dispose it separately
   * to avoid double-free issues.
   */
  clear(): void {
    // Batches first, and before the shared-asset release below: `disposeAll` restores every batched
    // mesh's `visible` flag and frees only the batch `InstancedMesh` buffers (geometry and material
    // belong to the shared cache, which `disposeMeshHierarchy` releases afterwards).
    this._instanceBatches.disposeAll()
    this._batchList.length = 0
    this._instanceKeyCounts.clear()
    this._instancingExcluded.clear()
    this._mustDrawAlone.clear()
    for (const item of this.items.values()) {
      item.instanceBatch = null
      item.characterAnimation?.dispose()
      disposeMeshHierarchy(item.mesh)
    }
    this.items.clear()
    this.characterPreviews.clear()
    this._visualPoseStates.clear()
    this.physicsWorld = null
  }
}
