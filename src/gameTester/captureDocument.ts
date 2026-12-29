import { sanitizeGameTesterReportSnapshot } from './reports/privacy'
import type { GameTesterMoment } from './runtime/captureFrame'
import { gameTesterWorldHash, type GameTesterSavePayload, type GameTesterSnapshot } from './snapshot'
import type { RennWorld } from '@/types/world'
import { collectReferencedAssetIds } from '@/utils/collectReferencedAssetIds'

export function ensureGameTesterSnapshotWorldId(snapshot: GameTesterSnapshot): void {
  if (!snapshot.worldId) snapshot.worldId = `document:${snapshot.worldHash}`
}

/**
 * Copy the source document and its referenced assets in the same frame as the snapshot.
 * Blobs are immutable, so retaining their references is sufficient.
 */
export function captureGameTesterDocument(world: RennWorld, assets: Map<string, Blob>) {
  const capturedWorld = structuredClone(world)
  const referenced = collectReferencedAssetIds(capturedWorld)
  return {
    world: capturedWorld,
    assets: new Map([...assets].filter(([id]) => referenced.has(id))),
  }
}

/** Prepare a captured frame for a local save or a privacy-filtered report. */
export function prepareGameTesterDocumentCapture(
  moment: GameTesterMoment,
  kind: 'save' | 'report',
) {
  if (gameTesterWorldHash(moment.document.world) !== moment.snapshot.worldHash) {
    throw new Error('The captured world does not match the game snapshot. Please capture again.')
  }
  ensureGameTesterSnapshotWorldId(moment.snapshot)
  const snapshot = kind === 'report' ? sanitizeGameTesterReportSnapshot(moment.snapshot) : moment.snapshot
  if (kind === 'report' && !moment.screenshot) {
    snapshot.diagnostics.unsupported.push('The game canvas screenshot was unavailable.')
  }

  return {
    snapshot,
    finish: (): GameTesterSavePayload => ({
      ...moment.document,
      snapshot,
    }),
  }
}
