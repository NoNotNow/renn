import { sanitizeGameTesterReportSnapshot } from './reports/privacy'
import type { GameTesterMoment } from './runtime/captureFrame'
import { gameTesterWorldHash, type GameTesterSavePayload, type GameTesterSnapshot } from './snapshot'
import type { RennWorld } from '@/types/world'
import { collectReferencedAssetIds } from '@/utils/collectReferencedAssetIds'

export function ensureGameTesterSnapshotWorldId(snapshot: GameTesterSnapshot): void {
  if (!snapshot.worldId) snapshot.worldId = `document:${snapshot.worldHash}`
}

/**
 * Freeze the source document when a scene moment arrives. Reports get a privacy-filtered
 * snapshot, while local saves retain the original one. Both retain the scene's world identity
 * even if its hash differs from the cloned document's hash.
 */
export function prepareGameTesterDocumentCapture(
  world: RennWorld,
  assets: Map<string, Blob>,
  moment: GameTesterMoment,
  kind: 'save' | 'report',
) {
  ensureGameTesterSnapshotWorldId(moment.snapshot)
  const snapshot = kind === 'report' ? sanitizeGameTesterReportSnapshot(moment.snapshot) : moment.snapshot
  const capturedWorld = structuredClone(world)
  snapshot.worldHash = gameTesterWorldHash(capturedWorld)
  if (kind === 'report' && !moment.screenshot) {
    snapshot.diagnostics.unsupported.push('The game canvas screenshot was unavailable.')
  }
  const referenced = collectReferencedAssetIds(capturedWorld)

  return {
    snapshot,
    // Resolve the asset map when packaging finishes, after the save preview or report diagnostics.
    finish: (): GameTesterSavePayload => ({
      world: capturedWorld,
      assets: new Map([...assets].filter(([id]) => referenced.has(id))),
      snapshot,
    }),
  }
}
