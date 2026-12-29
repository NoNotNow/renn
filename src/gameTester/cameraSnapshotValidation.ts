import type { GameTesterCameraSnapshot } from './snapshot'

const cameraModes = new Set(['firstPerson', 'thirdPerson', 'follow', 'tracking', 'fluid'])
const cameraControls = new Set(['free', 'follow', 'top', 'front', 'right'])
const rotationOrders = new Set(['XYZ', 'YZX', 'ZXY', 'XZY', 'YXZ', 'ZYX'])

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function tuple(value: unknown, length: number): value is number[] {
  return Array.isArray(value) && value.length === length && Array.from(value).every(finite)
}

function direction(value: unknown, length: number): boolean {
  if (!tuple(value, length)) return false
  // Three.js normalizes with the squared length, so reject values that would
  // overflow even when Math.hypot itself can represent the magnitude.
  const squaredLength = value.reduce((sum, component) => sum + component * component, 0)
  return Number.isFinite(squaredLength) && squaredLength >= 1e-16
}

/** Validate saved camera data before importing or applying any part of it. */
export function isGameTesterCameraSnapshot(value: unknown): value is GameTesterCameraSnapshot {
  if (!record(value) || !tuple(value.position, 3) || !direction(value.quaternion, 4) || !direction(value.up, 3) ||
    !finite(value.fov) || value.fov <= 0 || value.fov >= 180 || !finite(value.aspect) || value.aspect <= 0) return false
  if (value.smoothedFollowTarget !== undefined && !tuple(value.smoothedFollowTarget, 3)) return false

  const projection = value.projection
  if (projection !== undefined && (!record(projection) || projection.type !== 'perspective' ||
    !finite(projection.near) || projection.near <= 0 || !finite(projection.far) || projection.far <= projection.near ||
    !finite(projection.zoom) || projection.zoom <= 0)) return false

  const focus = value.focus
  if (focus !== undefined && focus !== null && (!record(focus) ||
    typeof focus.control !== 'string' || !cameraControls.has(focus.control) ||
    typeof focus.mode !== 'string' || !cameraModes.has(focus.mode) || typeof focus.target !== 'string' ||
    !finite(focus.orbitYaw) || !finite(focus.orbitPitch) || !finite(focus.orbitDistance) ||
    (focus.distance !== undefined && !finite(focus.distance)) || (focus.height !== undefined && !finite(focus.height)) ||
    (focus.targetVerticalAngle !== undefined && !finite(focus.targetVerticalAngle)))) return false

  const angles = value.angles
  if (angles !== undefined && (!record(angles) || !tuple(angles.degrees, 3) ||
    typeof angles.order !== 'string' || !rotationOrders.has(angles.order) || angles.space !== 'world')) return false
  if (value.mode !== undefined && value.mode !== null && (typeof value.mode !== 'string' || !cameraModes.has(value.mode))) return false
  if (value.targetId !== undefined && value.targetId !== null && typeof value.targetId !== 'string') return false
  const viewport = value.viewport
  if (viewport !== undefined && (!record(viewport) || !finite(viewport.width) || viewport.width < 0 ||
    !finite(viewport.height) || viewport.height < 0 || !finite(viewport.pixelRatio) || viewport.pixelRatio <= 0)) return false
  return true
}
