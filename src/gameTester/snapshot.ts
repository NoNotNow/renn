import type { GameTesterTransformerState } from './runtime/transformerState'
import type { RawInput } from '@/types/transformer'
import type { AvatarFocusSnapshot, CameraMode, RennWorld, Vec3 } from '@/types/world'
import type { CharacterControllerMotionSnapshot } from '@/physics/characterMovement'
import { isSocketGrabSnapshot, type SocketGrabSnapshot } from '@/physics/socketGrabSnapshot'

export const GAME_TESTER_SNAPSHOT_VERSION = 1
export type SnapshotQuaternion = [number, number, number, number]

export function isSnapshotSocketGrabs(value: unknown, entityIds: ReadonlySet<string>): value is SocketGrabSnapshot[] {
  if (!Array.isArray(value)) return false
  const owners = new Set<string>()
  const targets = new Set<string>()
  for (const grab of value) {
    if (!isSocketGrabSnapshot(grab) || !entityIds.has(grab.ownerId) || !entityIds.has(grab.targetId) ||
      owners.has(grab.ownerId) || targets.has(grab.targetId)) return false
    owners.add(grab.ownerId)
    targets.add(grab.targetId)
  }
  return true
}
export interface SnapshotCharacterGetUp {
  phase: 'waiting' | 'playing' | 'done'
  time: number
  weight: number
}

export function isSnapshotCharacterGetUp(value: unknown): value is SnapshotCharacterGetUp {
  if (!value || typeof value !== 'object') return false
  const state = value as Partial<SnapshotCharacterGetUp>
  return (state.phase === 'waiting' || state.phase === 'playing' || state.phase === 'done') &&
    typeof state.time === 'number' && Number.isFinite(state.time) && state.time >= 0 &&
    typeof state.weight === 'number' && Number.isFinite(state.weight) && state.weight >= 0 && state.weight <= 1
}

export function isSnapshotCharacterControllerMotion(value: unknown): value is CharacterControllerMotionSnapshot {
  if (!value || typeof value !== 'object') return false
  const state = value as Partial<CharacterControllerMotionSnapshot>
  return Array.isArray(state.velocity) && state.velocity.length === 3 && state.velocity.every(Number.isFinite) &&
    (state.angularVelocity === undefined || (Array.isArray(state.angularVelocity) && state.angularVelocity.length === 3 && state.angularVelocity.every(Number.isFinite))) &&
    typeof state.grounded === 'boolean' && typeof state.jumpHeld === 'boolean' &&
    (state.pendingJumpTime === undefined || (Number.isFinite(state.pendingJumpTime) && state.pendingJumpTime >= 0))
}
export interface GameTesterCameraSnapshot {
  /** World-space position and orientation. */
  position: Vec3
  quaternion: SnapshotQuaternion
  up: Vec3
  fov: number
  aspect: number
  focus: AvatarFocusSnapshot | null
  /** Smoothed world-space follow pivot at capture time. Older saves omit it. */
  smoothedFollowTarget?: Vec3
  /** Euler angles in degrees, using the listed Three.js intrinsic rotation order. */
  angles?: { degrees: Vec3; order: 'XYZ' | 'YZX' | 'ZXY' | 'XZY' | 'YXZ' | 'ZYX'; space: 'world' }
  projection?: { type: 'perspective'; near: number; far: number; zoom: number }
  mode?: CameraMode | null
  targetId?: string | null
  viewport?: { width: number; height: number; pixelRatio: number }
}
export interface SnapshotEntity {
  id: string
  position: Vec3
  quaternion: SnapshotQuaternion
  scale: Vec3
  linearVelocity: Vec3 | null
  angularVelocity: Vec3 | null
  sleeping?: boolean
  vehicleTransitionLocked?: boolean
  colliderSensor?: boolean
  characterGetUp?: SnapshotCharacterGetUp
  characterControllerMotion?: CharacterControllerMotionSnapshot
}
export interface SnapshotScripts {
  timers: { entityId: string; scriptId: string; elapsed: number }[]
  contexts?: { entityId: string; scriptId: string; values: Record<string, unknown> }[]
  unsupported?: string[]
  vehicleAnimations?: { explorerId: string; vehicleId: string; clip: import('@/runtime/characterAnimation').VehicleClip; progress: number }[]
  score: number
  damage: number
}
export interface GameTesterSnapshot {
  version: typeof GAME_TESTER_SNAPSHOT_VERSION
  worldId: string | null
  worldHash: string
  buildId: string | null
  capturedAt: string
  simulation: {
    input?: RawInput
    dt?: number
    tick: number
    time: number
    /** Next transformer scheduling frame. Older snapshots omit this clock. */
    nextTransformerFrameIndex?: number
    entities: SnapshotEntity[]
    /** Absent in older snapshots and when no socket is holding an entity. */
    grabs?: SocketGrabSnapshot[]
    activeAvatarId: string | null
    scripts: SnapshotScripts | null
    transformers?: GameTesterTransformerState[]
  }
  camera: GameTesterCameraSnapshot | null
  diagnostics: {
    unsupported: string[]
    /** Present on privacy-processed report captures; distinguish removed runtime values from warning text normalization. */
    reportPrivacy?: { runtimeStateRedacted: boolean }
  }
}
export interface GameTesterSavePayload {
  world: RennWorld
  assets: Map<string, Blob>
  snapshot: GameTesterSnapshot
}
export interface GameTesterRestoreResult {
  ok: boolean
  /** The scene could not apply the snapshot and must be reloaded before play resumes. */
  fatal?: true
  warnings: string[]
}

/** Canonical JSON representation, independent of object key insertion order. */
export function gameTesterCanonicalWorldJson(world: RennWorld): string {
  return JSON.stringify(world, (_key, value: unknown) => {
    if (!value || Array.isArray(value) || typeof value !== 'object') return value
    const object = value as Record<string, unknown>
    return Object.fromEntries(Object.keys(object).sort().map(key => [key, object[key]]))
  })
}

/** Stable document fingerprint independent of object key insertion order. */
export function gameTesterWorldHash(world: RennWorld): string {
  const canonical = gameTesterCanonicalWorldJson(world)
  let hash = 2166136261
  for (let i = 0; i < canonical.length; i++) hash = Math.imul(hash ^ canonical.charCodeAt(i), 16777619)
  return `fnv1a32:${(hash >>> 0).toString(16).padStart(8, '0')}`
}
