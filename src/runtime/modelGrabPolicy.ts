import * as THREE from 'three'
import type { PhysicsWorld } from '@/physics/rapierPhysics'
import type { TransformInput } from '@/types/transformer'
import type { RenderItem } from './renderItem'
import { stripVisualBase } from '@/utils/visualBaseQuaternion'

type ModelGrabPhysics = Pick<PhysicsWorld,
  'getGrabbedEntityId' | 'throwGrab' | 'updateGrab' | 'nearestFreeDynamicBodyId'>
type ModelGrabOwner = Pick<RenderItem, 'entity' | 'mesh'>

/** Applies deferred model grab requests using reusable per-registry scratch. */
export class ModelGrabPolicy {
  private readonly localPoint = new THREE.Vector3()
  private readonly socketWorld = new THREE.Vector3()
  private readonly rootPosition = new THREE.Vector3()
  private readonly rootRotation = new THREE.Quaternion()

  apply(physics: ModelGrabPhysics | null, item: ModelGrabOwner, request: TransformInput['modelGrab'], release: TransformInput['modelThrow']): void {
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
    socket.getWorldPosition(this.socketWorld)
    item.mesh.getWorldPosition(this.rootPosition)
    item.mesh.getWorldQuaternion(this.rootRotation)
    stripVisualBase(this.rootRotation, item.mesh, this.rootRotation)
    // Physics anchors are in unscaled body coordinates (meters). Subtracting
    // the displayed root also cancels render interpolation while retaining all
    // authored model scale, offsets and rotations in the socket hierarchy.
    this.localPoint.copy(this.socketWorld).sub(this.rootPosition).applyQuaternion(this.rootRotation.invert())
    if (request.minForwardDistance !== undefined) {
      this.localPoint.z = Math.min(this.localPoint.z, -request.minForwardDistance)
    }
    // The nearest search excludes held bodies. Keep this owner's existing
    // target while the socket request remains active.
    const targetId = request.targetId ?? (request.nearest
      ? physics.getGrabbedEntityId(item.entity.id) ??
        physics.nearestFreeDynamicBodyId(item.entity.id, this.socketWorld, request.reach)
      : undefined)
    if (!targetId) return
    physics.updateGrab(item.entity.id, {
      targetId,
      localPoint: this.localPoint,
      reach: request.reach,
      preserveContact: request.preserveContact,
      allowKinematic: request.allowKinematic,
    })
  }
}
