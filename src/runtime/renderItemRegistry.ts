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
  applyModelTransformSync,
  disposeMeshHierarchy,
  getMeshColor,
  patchEntityAppearanceSync,
  resetMeshColor,
  setMeshColor,
  syncAllShapeWireframeOverlaysForItems,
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
  return isZeroVec(o.force) && isZeroVec(o.impulse) && isZeroVec(o.torque) && isZeroVec(o.addRotation as number[] | null | undefined) && !o.setPose
}

export class RenderItemRegistry implements SimulationFramePort, SceneEditPort, EntityHandlePort {
  private items = new Map<string, RenderItem>()
  private physicsWorld: PhysicsWorld | null = null
  private rawInputGetter: (() => RawInput | null) | null = null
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
  private readonly _tfVelocity: Vec3 = [0, 0, 0]
  private readonly _tfAngularVelocity: Vec3 = [0, 0, 0]
  private readonly _tfAccumulatedForce: Vec3 = [0, 0, 0]
  private readonly _tfAccumulatedTorque: Vec3 = [0, 0, 0]
  private readonly _tfActions: Record<string, number> = {}
  private readonly _tfEnvironment: EnvironmentState = {}
  private readonly _tfInput: TransformInput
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

      // Create transformer chain if entity has transformers.
      // Creation may be async (custom transformers); initialize asynchronously
      // so callers receive a registry immediately (tests expect sync create()).
      const configs = registry.resolveTransformerConfigs(entity)
      if (configs && configs.length > 0) {
        createTransformerChain(
          configs,
          rawInputGetter ?? undefined,
          entity,
          (eid) => registry.getEntityWorldPoseForTransformers(eid),
          registry.controlledEntityIdRef ?? undefined,
        )
          .then(chain => {
            if (chain) {
              item.transformerChain = chain
              registry._tfEntityIdsDirty = true
            }
          })
          .catch(error => {
            console.error(`[RenderItemRegistry] Failed to create transformer chain for ${entity.id}:`, error)
          })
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
    if (configs && configs.length > 0) {
      createTransformerChain(
        configs,
        this.rawInputGetter ?? undefined,
        entity,
        (eid) => this.getEntityWorldPoseForTransformers(eid),
        this.controlledEntityIdRef ?? undefined,
      )
        .then((chain) => {
          if (chain) {
            item.transformerChain = chain
            this._tfEntityIdsDirty = true
          }
        })
        .catch((error) => {
          console.error(`[RenderItemRegistry] Failed to create transformer chain for ${entity.id}:`, error)
        })
    }

    this.items.set(entity.id, item)
    this._tfEntityIdsDirty = true
  }

  /** Remove entity from registry and physics; optionally detach mesh from scene and dispose GPU resources. */
  removeEntity(id: string, scene?: THREE.Scene): void {
    const item = this.items.get(id)
    if (!item) return
    if (scene) scene.remove(item.mesh)
    this.physicsWorld?.removeEntity(id)
    disposeMeshHierarchy(item.mesh)
    this.items.delete(id)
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
      if (item.transformerChain) {
        const transformers = item.transformerChain.getAll()
        for (const transformer of transformers) {
          if (transformer.type === 'input' && typeof transformer.setRawInputGetter === 'function') {
            transformer.setRawInputGetter(getter)
          }
        }
      }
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
    this.physicsWorld?.clearVehicleControl(id)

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

    createTransformerChain(
      configs,
      this.rawInputGetter ?? undefined,
      nextEntity,
      (eid) => this.getEntityWorldPoseForTransformers(eid),
      this.controlledEntityIdRef ?? undefined,
    )
      .then((newChain) => {
        if (!newChain) return
        item.transformerChain = newChain
        this._tfEntityIdsDirty = true
        if (this.rawInputGetter) {
          for (const t of newChain.getAll()) {
            if (t.type === 'input' && typeof t.setRawInputGetter === 'function' && this.rawInputGetter) {
              t.setRawInputGetter(this.rawInputGetter)
            }
          }
        }
      })
      .catch((error) => {
        console.error(`[RenderItemRegistry] syncEntityTransformers failed for ${id}:`, error)
      })
  }

  get(id: string): RenderItem | undefined {
    return this.items.get(id)
  }

  /**
   * Sync primitive shape wireframe overlays from world entities (entity.model + flag).
   * Does not trigger full scene reload; safe to call after inspector edits.
   */
  syncAllShapeWireframeOverlays(entities: Entity[]): void {
    syncAllShapeWireframeOverlaysForItems(entities, (id) => this.items.get(id))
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
    this.items.get(id)?.patchScale(v)
  }

  /** Rebuild collider after scale gizmo drag (or external scale apply). */
  commitScalePhysics(id: string): void {
    const item = this.items.get(id)
    if (!item) return
    if (this.physicsWorld) {
      this.physicsWorld.updateShape(id, item.entity, item.mesh)
    }
    this.refreshCullingWorldSize(item)
  }

  /**
   * Scale gizmo commit: bake mesh.scale into shape dimensions (primitives) or modelScale (model/trimesh wrappers).
   * Resets mesh.scale and entity.scale to [1,1,1] when baking applies and updates physics.
   * @returns true if bake was applied; false for plane (no dimension bake) — caller should use commitScalePhysics.
   */
  applyGizmoScaleBake(id: string): boolean {
    const item = this.items.get(id)
    if (!item) return false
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
    applyModelTransformSync(id, item, patch, this.physicsWorld)
    this.refreshCullingWorldSize(item)
  }

  /** Sync registry entity snapshot and GLTF material sides (no material allocation). */
  patchEntityAppearance(id: string, entity: Entity): void {
    const item = this.items.get(id)
    if (!item) return
    patchEntityAppearanceSync(item, entity)
    this.refreshCullingWorldSize(item)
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

  /** Set mesh color (RGB 0–1). Sync; only updates material.color on existing materials. */
  setColor(id: string, r: number, g: number, b: number): void {
    const item = this.items.get(id)
    if (!item) return
    setMeshColor(item.mesh, r, g, b)
  }

  /** Restore the material colors stashed by the first setColor (transformer output `color: null`). */
  resetColor(id: string): void {
    const item = this.items.get(id)
    if (!item) return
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
  updatePhysics(id: string, patch: Partial<Pick<Entity, 'mass' | 'restitution' | 'friction' | 'linearDamping' | 'angularDamping' | 'bodyType' | 'colliderEnabled' | 'vehicleSuspension' | 'vehicleSuspensionSettings'>>): void {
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
    if (previous.colliderEnabled !== item.entity.colliderEnabled) {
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
    }
    return applied
  }

  /**
   * Replace the material on an entity's mesh with one created from the new MaterialRef,
   * or restore original model materials when newEntity.material is undefined (model/trimesh only).
   * For model-based meshes all child meshes are updated too.
   * Old material(s) are disposed when applying override. Async because texture loading may be required.
   */
  async updateMaterial(id: string, newEntity: Entity, assetResolver?: DisposableAssetResolver): Promise<void> {
    const item = this.items.get(id)
    if (!item) return
    await updateEntityMaterialSync(item, newEntity, assetResolver)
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
    )
  }

  /** Restore visibility and physics; call when culling is disabled. */
  clearDistanceCulling(): void {
    clearDistanceCullingPass(
      this.items.values(),
      this.physicsWorld,
      this._culledSleepingForScripts,
      this._distanceCullingSleepToggle,
    )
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

  executeTransformers(dt: number, wind?: Vec3, frameIndex?: number): void {
    if (!this.physicsWorld) return
    clearCoordinateEntries()
    this.physicsWorld.resetAllForces()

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

    for (const item of this.items.values()) {
      if (!item.transformerChain) continue
      if (!item.hasPhysicsBody()) continue

      let cached = this.physicsWorld.getCachedTransform(item.entity.id)
      if (!cached) continue
      const isControlled = controlledId !== null && item.entity.id === controlledId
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
      input.entityId = item.entity.id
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
      if (output.addRotation != null) {
        this._addRotationBuf[0] = this._tfRotation[0] + output.addRotation[0]
        this._addRotationBuf[1] = this._tfRotation[1] + output.addRotation[1]
        this._addRotationBuf[2] = this._tfRotation[2] + output.addRotation[2]
        this.physicsWorld.setRotation(item.entity.id, this._addRotationBuf)
        this.physicsWorld.setAngularVelocity(item.entity.id, 0, 0, 0)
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
      if (output.color) {
        this.setColor(item.entity.id, output.color[0], output.color[1], output.color[2])
      } else if (output.color === null) {
        this.resetColor(item.entity.id)
      }
    }
  }

  /**
   * Copy body translation/rotation to mesh for all items that have a body.
   * Call once per frame after physics.step().
   * Uses cached transforms to avoid WASM aliasing errors.
   */
  syncFromPhysics(): void {
    if (!this.physicsWorld) return
    
    for (const item of this.items.values()) {
      if (!item.hasPhysicsBody()) continue
      if (item.distanceCullingPhysicsFrozen) continue

      // Use cached transforms instead of direct body access to avoid WASM aliasing
      const cached = this.physicsWorld.getCachedTransform(item.entity.id)
      if (!cached) continue

      const state = this._visualPoseStates.syncFromCached(item.entity.id, cached)
      item.mesh.position.copy(state.currentPosition)
      item.mesh.quaternion.copy(state.currentRotation)
      applyVisualBase(item.mesh.quaternion, item.mesh)
    }
  }

  /**
   * Apply display-only interpolation after authoritative physics sync.
   * Scripts/transformers continue to read cached physics state through authoritative getters.
   */
  applyInterpolatedVisualPoses(alpha: number): void {
    if (!this.physicsWorld) return

    for (const item of this.items.values()) {
      if (!item.hasPhysicsBody()) continue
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
    for (const item of this.items.values()) {
      disposeMeshHierarchy(item.mesh)
    }
    this.items.clear()
    this._visualPoseStates.clear()
    this.physicsWorld = null
  }
}
