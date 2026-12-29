// Asset IDs refer to a global store, even across project saves and persistence instances.
// Retain the last issued revision so an older project snapshot cannot overwrite an edit
// that was already persisted while the project save was preparing its document.
let revision = 0
type WriteResult = { ok: true } | { ok: false; error: unknown }
export interface AssetWrite {
  revision: number
  completion: Promise<WriteResult>
  complete: (result: WriteResult) => void
  replacement?: AssetWrite
}
const latestById = new Map<string, AssetWrite>()

export function captureAssetWriteRevision(): number {
  return revision
}

export function reserveAssetWrite(id: string, snapshotRevision?: number): AssetWrite | null {
  const previous = latestById.get(id)
  if (snapshotRevision !== undefined && (previous?.revision ?? 0) > snapshotRevision) return null
  let complete!: AssetWrite['complete']
  const completion = new Promise<WriteResult>(resolve => { complete = resolve })
  const next = { revision: ++revision, completion, complete }
  if (previous) {
    previous.replacement = next
    // Wake waiters so they can follow the replacement even if the old blob is still reading.
    previous.complete({ ok: true })
  }
  latestById.set(id, next)
  return next
}

export function isCurrentAssetWrite(id: string, write: AssetWrite): boolean {
  return latestById.get(id) === write
}

export function finishAssetWrite(_id: string, write: AssetWrite, result: WriteResult): void {
  write.complete(result)
}

/** Wait for the newer write that replaced a stale snapshot or in-flight write. */
export async function waitForReplacementAssetWrite(id: string, write: AssetWrite | null): Promise<void> {
  let replacement = write ? write.replacement : latestById.get(id)
  while (replacement) {
    const result = await replacement.completion
    if (replacement.replacement) {
      replacement = replacement.replacement
      continue
    }
    if (!result.ok) throw result.error
    return
  }
}
