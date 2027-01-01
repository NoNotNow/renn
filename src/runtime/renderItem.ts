import * as THREE from 'three'
import type RAPIER from '@dimforge/rapier3d-compat'
import type { Entity, Vec3, Rotation } from '@/types/world'
import { DEFAULT_POSITION, DEFAULT_ROTATION } from '@/types/world'
import { quaternionToEuler, eulerToRapierQuaternion } from '@/utils/rotationUtils'
import { applyVisualBase, stripVisualBase } from '@/utils/visualBaseQuaternion'
import type { TransformerChain } from '@/transformers/transformer'
import { ModelMotion } from './modelMotion'
import { CharacterAnimation } from './characterAnimation'
import type { InstanceBatch } from './instanceBatches'

const _scratchReadQuat = new THREE.Quaternion()

/**
 * Runtime representation of an entity: holds references to the serialised entity,
 * the Three.js mesh, and the physics body (when present). Pose is read from
 * body (via mesh after sync) or from entity; no owned copy of pose.
 */
export class RenderItem {
  /** Scripted vehicle transitions temporarily own this entity's controls. */
  vehicleTransitionLocked = false
  modelMotion: ModelMotion | null
  characterAnimation: CharacterAnimation | null
  transformerChain: TransformerChain | null = null
  entity: Entity
  /**
   * Max edge of world-space AABB of the mesh hierarchy. Cached in `RenderItemRegistry` until scale,
   * shape, or model transform changes. Semantics unchanged: readers outside culling (rear-view
   * mirror placement, HUD) use it as "how big is this object in metres".
   */
  worldSize = 0
  /**
   * World-space bounding-sphere radius (half-diagonal of the same world AABB), cached by the same
   * `RenderItemRegistry.refreshCullingWorldSize` call as {@link worldSize}.
   *
   * Culling needs the radius, not the max edge: it measures the distance to the sphere *surface*
   * (so an object that surrounds the camera reads as distance 0) and projects the sphere diameter.
   * The max edge would over- or under-estimate a diagonal/elongated object, so it is only a
   * fallback (`cullingRadius <= 0` → `worldSize / 2`).
   */
  cullingRadius = 0
  /** True when the entity is hidden by distance culling this frame. */
  distanceCulled = false
  /** Additional visual-only culling in mobile performance mode. Never suspends simulation. */
  mobileRenderCulled = false

  get renderCulled(): boolean {
    return this.distanceCulled || this.mobileRenderCulled
  }
  /** True when this entity's physics body was disabled for distance-culling sleep. */
  distanceCullingPhysicsFrozen = false

  // -----------------------------------------------------------------------------------------------
  // Instancing state (owned by `RenderItemRegistry`; read, never written, from elsewhere)
  // -----------------------------------------------------------------------------------------------

  /**
   * Batch currently drawing this entity, or `null` while it draws {@link mesh} itself.
   *
   * Non-null means the entity's pose lives in `batch.pose` for its slot and `mesh.visible` is held
   * `false` by the batch manager. The registry keeps the pose in sync and hands the mesh back when
   * the entity stops being batchable.
   */
  instanceBatch: InstanceBatch | null = null
  /**
   * Cached batch key for the entity's current drawn state (geometry + material + shadow flags), or
   * `null` when it must keep its own mesh. Recomputed only while {@link instanceDirty} is set, so the
   * per-frame pass never builds a key string.
   */
  instanceKey: string | null = null
  /** Set when a change (shape, material, appearance, scale, ...) may have changed {@link instanceKey}. */
  instanceDirty = true
  /**
   * Registry decision for the current frame: {@link instanceKey} is a real key and nothing excludes
   * this entity (selection, camera target, must-draw-alone). Valid only inside one sync pass.
   */
  instanceEligible = false

  // -----------------------------------------------------------------------------------------------
  // Shadow caster state
  // -----------------------------------------------------------------------------------------------

  /**
   * `castShadow` as decided by the *size* half of the caster rule (`MIN_WORLD_EXTENT_FOR_SHADOW_CAST`,
   * applied by `updateMeshCastShadowFromWorldAabb` when the entity was loaded or its shape changed).
   *
   * The per-frame caster pass combines this with the *distance* half and writes the result back to
   * `mesh.castShadow`. Keeping the size verdict apart is what lets a mesh start casting again when the
   * camera comes back into range: once the distance rule has written `false`, `mesh.castShadow` no
   * longer says why it is false.
   */
  shadowCastsBySize = false
  /** Last distance verdict applied to the character's child meshes. */
  characterShadowInRange: boolean | null = null

  constructor(
    entity: Entity,
    readonly mesh: THREE.Mesh,
    readonly body: RAPIER.RigidBody | null
  ) {
    this.entity = entity
    const motion = mesh.userData.hasModelMotion === true ? new ModelMotion(mesh) : null
    this.characterAnimation = entity.characterController ? CharacterAnimation.create(mesh) : null
    this.modelMotion = !this.characterAnimation && motion?.enabled ? motion : null
    // `loadWorld` already ran the size rule on the loaded mesh, so its flag is the size verdict.
    this.shadowCastsBySize = mesh.castShadow
  }

  configureCharacterAnimation(enabled: boolean): void {
    this.characterAnimation?.dispose()
    this.characterAnimation = enabled ? CharacterAnimation.create(this.mesh) : null
    const motion = this.mesh.userData.hasModelMotion === true ? new ModelMotion(this.mesh) : null
    this.modelMotion = !this.characterAnimation && motion?.enabled ? motion : null
  }

  /** Returns position from mesh (physics-driven) or entity (static). No copy from body in getter. */
  getPosition(): Vec3 {
    if (this.body) {
      return [this.mesh.position.x, this.mesh.position.y, this.mesh.position.z]
    }
    return this.entity.position ?? DEFAULT_POSITION
  }

  /** Writes position to body + mesh. Updates `entity.position` in place (same object as `userData.entity` when set). */
  setPosition(v: Vec3): void {
    this.setPositionXYZ(v[0], v[1], v[2])
  }

  /** Same as {@link setPosition} but avoids allocating a temporary `Vec3` (e.g. game API). */
  setPositionXYZ(x: number, y: number, z: number): void {
    this.mesh.position.set(x, y, z)
    if (this.body) {
      this.body.setTranslation({ x, y, z }, true)
    }
    if (!this.entity.position) {
      this.entity.position = [x, y, z]
    } else {
      this.entity.position[0] = x
      this.entity.position[1] = y
      this.entity.position[2] = z
    }
  }

  /** Returns rotation from mesh (physics-driven) or entity (static).
   *  Compensates for visual base quaternion (e.g. plane layout rotation)
   *  so the returned value reflects the entity's logical rotation. */
  getRotation(): Rotation {
    if (this.body) {
      const q = stripVisualBase(this.mesh.quaternion, this.mesh, _scratchReadQuat)
      return quaternionToEuler(q)
    }
    return this.entity.rotation ?? DEFAULT_ROTATION
  }

  /** Writes rotation to body + mesh. Re-applies visual base quaternion. Updates `entity.rotation` in place. */
  setRotation(v: Rotation): void {
    this.setRotationEuler(v[0], v[1], v[2])
  }

  /** Same as {@link setRotation} without a temporary `Rotation` array. */
  setRotationEuler(rx: number, ry: number, rz: number): void {
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'))
    applyVisualBase(quat, this.mesh)
    this.mesh.quaternion.copy(quat)
    if (this.body) {
      const rapierQuat = eulerToRapierQuaternion([rx, ry, rz])
      this.body.setRotation(rapierQuat, true)
    }
    if (!this.entity.rotation) {
      this.entity.rotation = [rx, ry, rz]
    } else {
      this.entity.rotation[0] = rx
      this.entity.rotation[1] = ry
      this.entity.rotation[2] = rz
    }
  }

  /** Mesh scale (entity scale); used by collider and gizmo scale mode. */
  getScale(): Vec3 {
    return [this.mesh.scale.x, this.mesh.scale.y, this.mesh.scale.z]
  }

  /**
   * Updates mesh scale and serialised entity only (no physics).
   * Used while dragging the scale gizmo; caller commits physics separately.
   */
  patchScale(v: Vec3): void {
    const [sx, sy, sz] = v
    this.mesh.scale.set(sx, sy, sz)
    this.entity = { ...this.entity, scale: v }
    if (this.mesh.userData.entity !== undefined) {
      this.mesh.userData.entity = this.entity
    }
  }

  /** Whether pose is driven by physics (body) or from entity. */
  hasPhysicsBody(): boolean {
    return this.body != null
  }
}
