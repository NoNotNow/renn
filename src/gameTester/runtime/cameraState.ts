import { Euler, Quaternion, Vector3, type PerspectiveCamera } from 'three'
import type { AvatarFocusSnapshot, Vec3 } from '@/types/world'
import type { GameTesterCameraSnapshot } from '../snapshot'
import { isGameTesterCameraSnapshot } from '../cameraSnapshotValidation'

export type GameTesterViewport = NonNullable<GameTesterCameraSnapshot['viewport']>

export function captureGameTesterCamera(
  camera: PerspectiveCamera, focus: AvatarFocusSnapshot | null, viewport?: GameTesterViewport, smoothedFollowTarget?: Vec3,
): GameTesterCameraSnapshot {
  const position = camera.getWorldPosition(new Vector3())
  const quaternion = camera.getWorldQuaternion(new Quaternion())
  const angles = new Euler().setFromQuaternion(quaternion, camera.rotation.order)
  const degrees = 180 / Math.PI
  return {
    position: position.toArray(), quaternion: quaternion.toArray(), up: camera.up.toArray(),
    fov: camera.fov, aspect: camera.aspect, focus,
    angles: { degrees: [angles.x * degrees, angles.y * degrees, angles.z * degrees], order: angles.order, space: 'world' },
    projection: { type: 'perspective', near: camera.near, far: camera.far, zoom: camera.zoom },
    mode: focus?.mode ?? null, targetId: focus?.target || null,
    ...(viewport ? { viewport: { ...viewport } } : {}),
    ...(smoothedFollowTarget ? { smoothedFollowTarget: [...smoothedFollowTarget] } : {}),
  }
}

/** Restore a world-space view. Reject malformed imported cameras before touching the scene. */
export function applyGameTesterCamera(camera: PerspectiveCamera, saved: GameTesterCameraSnapshot): boolean {
  if (!isGameTesterCameraSnapshot(saved)) return false
  const projection = saved.projection
  const position = new Vector3(...saved.position)
  const rotation = new Quaternion(...saved.quaternion).normalize()
  if (camera.parent) {
    camera.parent.worldToLocal(position)
    rotation.premultiply(camera.parent.getWorldQuaternion(new Quaternion()).invert())
  }
  camera.position.copy(position)
  camera.quaternion.copy(rotation)
  camera.up.fromArray(saved.up)
  camera.fov = saved.fov
  camera.aspect = saved.aspect
  if (projection) { camera.near = projection.near; camera.far = projection.far; camera.zoom = projection.zoom }
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld(true)
  return true
}
