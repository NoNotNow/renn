import { GAME_TESTER_SNAPSHOT_VERSION, isSnapshotCharacterControllerMotion, isSnapshotCharacterGetUp, isSnapshotSocketGrabs, type SnapshotEntity } from './snapshot'
import type { RawKeyboardState, RawWheelState } from '@/types/transformer'

/** The pose and flags applied to a live entity. Character state is validated separately. */
export type SnapshotEntityPose = Omit<SnapshotEntity, 'characterGetUp' | 'characterControllerMotion'>

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function finiteTuple(value: unknown, length: number): value is number[] {
  return Array.isArray(value) && value.length === length && Array.from(value).every(Number.isFinite)
}

function arrayOf(value: unknown, check: (entry: unknown) => boolean): boolean {
  return Array.isArray(value) && Array.from(value).every(check)
}

const keyboardFields: Record<keyof RawKeyboardState, true> = {
  w: true, a: true, s: true, d: true, space: true, shift: true,
  arrowUp: true, arrowDown: true, arrowLeft: true, arrowRight: true,
}
const wheelFields: Record<keyof RawWheelState, true> = {
  deltaX: true, deltaY: true, pinchDelta: true, mouseWheelDelta: true,
}

function rawInput(value: unknown): boolean {
  if (value === undefined) return true
  if (!record(value) || !record(value.keys) || !record(value.wheel)) return false
  const { keys, wheel, touch } = value
  return Object.keys(keyboardFields).every(key => typeof keys[key] === 'boolean') &&
    Object.keys(wheelFields).every(key => Number.isFinite(wheel[key])) &&
    (value.lookYaw === undefined || Number.isFinite(value.lookYaw)) &&
    (touch === undefined || (record(touch) && Number.isFinite(touch.steer) && Number.isFinite(touch.drive)))
}

function scriptState(value: unknown): boolean {
  if (value === null) return true
  if (!record(value) || !Number.isFinite(value.score) || !Number.isFinite(value.damage)) return false
  const scriptId = (entry: Record<string, unknown>) => typeof entry.entityId === 'string' && typeof entry.scriptId === 'string'
  return arrayOf(value.timers, entry => record(entry) && scriptId(entry) &&
      typeof entry.elapsed === 'number' && Number.isFinite(entry.elapsed) && entry.elapsed >= 0) &&
    (value.contexts === undefined || arrayOf(value.contexts, entry => record(entry) && scriptId(entry) && record(entry.values))) &&
    (value.unsupported === undefined || arrayOf(value.unsupported, entry => typeof entry === 'string')) &&
    (value.vehicleAnimations === undefined || arrayOf(value.vehicleAnimations, entry => record(entry) &&
      typeof entry.explorerId === 'string' && typeof entry.vehicleId === 'string' &&
      (entry.clip === 'EnterVehicle' || entry.clip === 'SeatedDrive' || entry.clip === 'ExitVehicle') &&
      Number.isFinite(entry.progress)))
}

function transformerStates(value: unknown): boolean {
  return arrayOf(value, entry => record(entry) && typeof entry.entityId === 'string' &&
    Number.isSafeInteger(entry.stackIndex) && (entry.stackIndex as number) >= 0 &&
    typeof entry.type === 'string' && typeof entry.enabled === 'boolean' &&
    (entry.custom === null || record(entry.custom)))
}

export function isSnapshotEntityPoses(value: unknown): value is SnapshotEntityPose[] {
  if (!Array.isArray(value)) return false
  const ids = new Set<string>()
  for (const entity of value) {
    if (!record(entity) || typeof entity.id !== 'string' || !entity.id || ids.has(entity.id) ||
      !finiteTuple(entity.position, 3) || !finiteTuple(entity.quaternion, 4) || !finiteTuple(entity.scale, 3) ||
      (entity.linearVelocity !== null && !finiteTuple(entity.linearVelocity, 3)) ||
      (entity.angularVelocity !== null && !finiteTuple(entity.angularVelocity, 3)) ||
      ['sleeping', 'vehicleTransitionLocked', 'colliderSensor'].some(key => entity[key] !== undefined && typeof entity[key] !== 'boolean')) return false
    // Three.js and the physics engine both normalize rotations using squared length.
    const squaredLength = entity.quaternion.reduce((sum, component) => sum + component * component, 0)
    if (!Number.isFinite(squaredLength) || squaredLength < 1e-16) return false
    ids.add(entity.id)
  }
  return true
}

/** Archive import and retest require complete character state. Live restore reports it per entity. */
export function isSnapshotEntityCharacterStates(value: unknown): boolean {
  return arrayOf(value, entity => record(entity) &&
    (entity.characterGetUp === undefined || isSnapshotCharacterGetUp(entity.characterGetUp)) &&
    (entity.characterControllerMotion === undefined || isSnapshotCharacterControllerMotion(entity.characterControllerMotion)))
}

/** Identify restore failures that need a specific warning before any state is applied. */
export function getGameTesterSnapshotCoreError(value: unknown): 'snapshot' | 'socketGrabs' | null {
  if (!record(value) || value.version !== GAME_TESTER_SNAPSHOT_VERSION || !record(value.simulation) ||
    !record(value.diagnostics)) return 'snapshot'
  const simulation = value.simulation
  const valid = Number.isSafeInteger(simulation.tick) && (simulation.tick as number) >= 0 &&
    typeof simulation.time === 'number' && Number.isFinite(simulation.time) && simulation.time >= 0 &&
    (simulation.dt === undefined || (typeof simulation.dt === 'number' && Number.isFinite(simulation.dt) && simulation.dt > 0)) &&
    (simulation.nextTransformerFrameIndex === undefined ||
      (Number.isSafeInteger(simulation.nextTransformerFrameIndex) && (simulation.nextTransformerFrameIndex as number) >= 0)) &&
    (simulation.activeAvatarId === null || typeof simulation.activeAvatarId === 'string') &&
    rawInput(simulation.input) &&
    scriptState(simulation.scripts) &&
    (simulation.transformers === undefined || transformerStates(simulation.transformers)) &&
    Array.isArray(value.diagnostics.unsupported) &&
    Array.from(value.diagnostics.unsupported).every(warning => typeof warning === 'string')
  if (!valid || !isSnapshotEntityPoses(simulation.entities)) return 'snapshot'
  if (simulation.grabs !== undefined &&
    !isSnapshotSocketGrabs(simulation.grabs, new Set(simulation.entities.map(entity => entity.id)))) return 'socketGrabs'
  return null
}

/** Validate the shared restore envelope. Camera and optional character state have their own checks. */
export function isGameTesterSnapshotCore(value: unknown): boolean {
  return getGameTesterSnapshotCoreError(value) === null
}
