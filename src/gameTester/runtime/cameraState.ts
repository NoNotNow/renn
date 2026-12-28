import { Euler, Quaternion, Vector3, type PerspectiveCamera } from 'three'
import type { AvatarFocusSnapshot } from '@/types/world'
import type { GameTesterCameraSnapshot } from '../snapshot'

export type GameTesterViewport = NonNullable<GameTesterCameraSnapshot['viewport']>

export function captureGameTesterCamera(
  camera: PerspectiveCamera, focus: AvatarFocusSnapshot | null, viewport?: GameTesterViewport,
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
  }
}

/** Restore a world-space view. Reject malformed imported cameras before touching the scene. */
export function applyGameTesterCamera(camera: PerspectiveCamera, saved: GameTesterCameraSnapshot): boolean {
  if (![...saved.position, ...saved.quaternion, ...saved.up, saved.fov, saved.aspect].every(Number.isFinite) ||
    saved.fov <= 0 || saved.fov >= 180 || saved.aspect <= 0 || Math.hypot(...saved.quaternion) < 1e-8 ||
    Math.hypot(...saved.up) < 1e-8) return false
  const projection = saved.projection
  if (projection && (projection.type !== 'perspective' || !Number.isFinite(projection.near) ||
    !Number.isFinite(projection.far) || !Number.isFinite(projection.zoom) ||
    projection.near <= 0 || projection.far <= projection.near || projection.zoom <= 0)) return false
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
