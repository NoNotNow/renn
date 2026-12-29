import { isGameTesterCameraSnapshot } from '../cameraSnapshotValidation'
import { getGameTesterSnapshotCoreError, isSnapshotEntityCharacterStates } from '../snapshotValidation'
import type { GameTesterSnapshot } from '../snapshot'

export interface CaptureSnapshotMetadata {
  tick: number
  capturedAt: string
  worldHash: string
}

export type CaptureSnapshotError = 'object' | 'snapshot' | 'entity' | 'socketGrabs' | 'camera'

/** Validate a captured snapshot against its manifest entry and the verified world fingerprint. */
export function validateCaptureSnapshot(
  value: unknown, capture: CaptureSnapshotMetadata, actualWorldHash: string,
): { snapshot: GameTesterSnapshot; error?: never } | { snapshot?: never; error: CaptureSnapshotError } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'object' }
  const snapshot = value as Record<string, unknown>
  const coreError = getGameTesterSnapshotCoreError(snapshot)
  if (coreError === 'snapshot' || !Array.isArray((snapshot.simulation as Record<string, unknown> | undefined)?.entities) ||
    snapshot.worldHash !== capture.worldHash || snapshot.worldHash !== actualWorldHash ||
    snapshot.capturedAt !== capture.capturedAt ||
    (snapshot.worldId !== null && typeof snapshot.worldId !== 'string') ||
    (snapshot.buildId !== null && typeof snapshot.buildId !== 'string')) return { error: 'snapshot' }
  const simulation = snapshot.simulation as Record<string, unknown>
  const entities = simulation.entities as unknown[]
  if (simulation.tick !== capture.tick) return { error: 'snapshot' }
  if (!isSnapshotEntityCharacterStates(entities) || entities.some(entity =>
    !entity || typeof entity !== 'object' || typeof (entity as Record<string, unknown>).id !== 'string' ||
    ((entity as Record<string, unknown>).id as string).length > 1024)) return { error: 'entity' }
  if (coreError === 'socketGrabs') return { error: 'socketGrabs' }
  if (snapshot.camera !== null && !isGameTesterCameraSnapshot(snapshot.camera)) return { error: 'camera' }
  return { snapshot: snapshot as unknown as GameTesterSnapshot }
}
