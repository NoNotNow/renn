import { openDB, type DBSchema } from 'idb'
import type { RennWorld } from '@/types/world'
import { gameTesterWorldHash, type GameTesterSnapshot } from '../snapshot'
import type { GameTesterReport, GameTesterReportCapture, GameTesterReportCaptureInput, GameTesterReportCaptureView, GameTesterReportFields, GameTesterReportPatch, GameTesterReportRetest, GameTesterReportRetestView, GameTesterRetestOutcome, GameTesterSnapshotIdentity } from './types'

type AssetReference = { id: string; hash: string; type: string }

type StoredCapture = Omit<GameTesterReportCapture, 'payload'> & {
  snapshot: GameTesterSnapshot
  worldKey: string
  assetRefs: AssetReference[]
  assetHashes: string[]
}
type StoredRetest = StoredCapture & Pick<GameTesterReportRetest, 'originalCaptureId' | 'outcome' | 'note' | 'createdAt' | 'buildId' | 'worldHash'>

interface ReportDatabase extends DBSchema {
  reports: { key: string; value: GameTesterReport }
  captures: { key: string; value: StoredCapture; indexes: { byWorld: string; byAsset: string } }
  retests: { key: string; value: StoredRetest; indexes: { byReport: string; byWorld: string; byAsset: string } }
  worlds: { key: string; value: RennWorld }
  assets: { key: string; value: Blob }
}

async function sha256(bytes: BufferSource): Promise<string> {
  if (!crypto.subtle) throw new Error('Report storage requires a secure browser context (HTTPS or localhost).')
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function blobBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

// A Blob is immutable. Repeated captures of the same play session reuse the digest without
// retaining removed assets or eagerly loading every large binary into memory simultaneously.
const hashesByBlob = new WeakMap<Blob, Promise<string>>()

function assetHash(blob: Blob): Promise<string> {
  const cached = hashesByBlob.get(blob)
  if (cached) return cached
  const hash = blobBytes(blob).then(sha256).catch((error) => { hashesByBlob.delete(blob); throw error })
  hashesByBlob.set(blob, hash)
  return hash
}

function cleanFields(fields: Partial<GameTesterReportFields>): Partial<GameTesterReportFields> {
  // Copy only editable properties so a caller cannot mutate capture references, identity, status,
  // or dates by accidentally passing a full report returned by the store.
  const { type, description, title, expected, actual, steps, priority, frequency, tags, agentNote, agentResultAt } = fields
  return {
    ...(type !== undefined ? { type } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(expected !== undefined ? { expected } : {}),
    ...(actual !== undefined ? { actual } : {}),
    ...(steps !== undefined ? { steps } : {}),
    ...(priority !== undefined ? { priority } : {}),
    ...(frequency !== undefined ? { frequency } : {}),
    ...(tags !== undefined ? { tags: [...tags] } : {}),
    // Agent answers are ordinary report metadata; older records simply do not have them.
    ...(agentNote !== undefined ? { agentNote } : {}),
    ...(agentResultAt !== undefined ? { agentResultAt } : {}),
  }
}

async function prepareCapture(reportId: string, input: GameTesterReportCaptureInput) {
  const { payload, screenshot, diagnostics, hud } = input
  // Copy mutable values synchronously before awaiting hashes. The screenshot and assets are
  // immutable blobs, so retaining their references is sufficient.
  const world = structuredClone(payload.world)
  const snapshot = structuredClone(payload.snapshot)
  const metadata = structuredClone({ diagnostics, hud })
  const assetEntries = [...payload.assets]
  if (snapshot.worldHash !== gameTesterWorldHash(world)) throw new Error('Capture world does not match the snapshot.')
  const worldKey = await sha256(new TextEncoder().encode(JSON.stringify(world)))
  const assetRefs: AssetReference[] = []
  const uniqueAssets = new Map<string, Blob>()
  for (const [id, blob] of assetEntries) {
    const hash = await assetHash(blob)
    assetRefs.push({ id, hash, type: blob.type })
    uniqueAssets.set(hash, blob)
  }
  const capture: StoredCapture = {
    id: crypto.randomUUID(), reportId, capturedAt: snapshot.capturedAt, tick: snapshot.simulation.tick,
    snapshot, screenshot, ...metadata, worldKey, assetRefs, assetHashes: [...uniqueAssets.keys()],
  }
  return { capture, world, uniqueAssets }
}

function snapshotIdentity(snapshot: GameTesterSnapshot): GameTesterSnapshotIdentity {
  return {
    version: snapshot.version, worldId: snapshot.worldId, worldHash: snapshot.worldHash, buildId: snapshot.buildId,
    privacyRedacted: snapshot.diagnostics.unsupported.some(warning => warning.startsWith('Report privacy filtering removed')),
    hasUnsupported: snapshot.diagnostics.unsupported.length > 0 || (snapshot.simulation.scripts?.unsupported?.length ?? 0) > 0,
  }
}

async function hydratePayload(
  entry: StoredCapture, readWorld: (key: string) => Promise<RennWorld | undefined>, readAsset: (key: string) => Promise<Blob | undefined>,
) {
  const world = await readWorld(entry.worldKey)
  if (!world) throw new Error('Report world data is missing.')
  const assets = new Map<string, Blob>()
  for (const { id, hash, type } of entry.assetRefs) {
    const blob = await readAsset(hash)
    if (!blob) throw new Error('Report asset data is missing.')
    const typed = blob.type === type ? blob : blob.slice(0, blob.size, type)
    hashesByBlob.set(typed, Promise.resolve(hash))
    assets.set(id, typed)
  }
  return { world: structuredClone(world), assets, snapshot: entry.snapshot }
}

export function createGameTesterReportStore(databaseName = 'renn-game-tester-reports') {
  const getDb = () => openDB<ReportDatabase>(databaseName, 2, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore('reports', { keyPath: 'id' })
        const captures = db.createObjectStore('captures', { keyPath: 'id' })
        captures.createIndex('byWorld', 'worldKey')
        captures.createIndex('byAsset', 'assetHashes', { multiEntry: true })
        db.createObjectStore('worlds')
        db.createObjectStore('assets')
      }
      if (oldVersion < 2) {
        const retests = db.createObjectStore('retests', { keyPath: 'id' })
        retests.createIndex('byReport', 'reportId')
        retests.createIndex('byWorld', 'worldKey')
        retests.createIndex('byAsset', 'assetHashes', { multiEntry: true })
      }
    },
  })

  async function persistCapture(reportId: string, input: GameTesterReportCaptureInput, fields?: Partial<GameTesterReportFields>): Promise<GameTesterReport> {
    const draftFields = fields && cleanFields(fields)
    const { capture, world, uniqueAssets } = await prepareCapture(reportId, input)
    const db = await getDb()
    const tx = db.transaction(['reports', 'captures', 'worlds', 'assets'], 'readwrite')
    void tx.done.catch(() => {})
    try {
      const reports = tx.objectStore('reports')
      const worlds = tx.objectStore('worlds')
      const assets = tx.objectStore('assets')
      const previous = await reports.get(reportId)
      if (!draftFields && !previous) throw new Error('This report is no longer available.')
      if (draftFields && previous) throw new Error('A report with this ID already exists.')
      const updatedAt = new Date().toISOString()
      const report: GameTesterReport = previous
        ? { ...previous, updatedAt, captureIds: [...previous.captureIds, capture.id] }
        : {
          type: 'bug', description: '', ...draftFields, id: reportId, status: 'draft',
          createdAt: updatedAt, updatedAt, worldId: capture.snapshot.worldId,
          worldHash: capture.snapshot.worldHash, buildId: capture.snapshot.buildId, captureIds: [capture.id],
        }
      if (await worlds.getKey(capture.worldKey) === undefined) await worlds.put(world, capture.worldKey)
      for (const [hash, blob] of uniqueAssets) {
        if (await assets.getKey(hash) === undefined) await assets.put(blob, hash)
      }
      await Promise.all([reports.put(report), tx.objectStore('captures').add(capture), tx.done])
      return report
    } catch (error) {
      try { tx.abort() } catch { /* IndexedDB may already have aborted. */ }
      await tx.done.catch(() => {})
      throw error
    } finally { db.close() }
  }

  function createDraft(capture: GameTesterReportCaptureInput, fields: Partial<GameTesterReportFields> = {}): Promise<GameTesterReport> {
    return persistCapture(crypto.randomUUID(), capture, fields)
  }

  function addCapture(reportId: string, capture: GameTesterReportCaptureInput): Promise<GameTesterReport> {
    return persistCapture(reportId, capture)
  }

  async function addRetest(
    reportId: string, originalCaptureId: string, input: GameTesterReportCaptureInput,
    outcome: GameTesterRetestOutcome, note: string, metadata?: { createdAt?: string },
  ): Promise<GameTesterReportRetest> {
    if (!['fixed', 'stillPresent', 'notReproducible'].includes(outcome)) throw new Error('Invalid retest outcome.')
    if (typeof note !== 'string' || !note.trim()) throw new Error('A retest note is required.')
    if (metadata?.createdAt !== undefined && (!Number.isFinite(Date.parse(metadata.createdAt)) ||
      new Date(metadata.createdAt).toISOString() !== metadata.createdAt)) throw new Error('Invalid retest creation date.')
    const cleanNote = note.trim()
    const { capture, world, uniqueAssets } = await prepareCapture(reportId, input)
    const updatedAt = new Date().toISOString()
    const createdAt = metadata?.createdAt ?? updatedAt
    const retest: StoredRetest = { ...capture, originalCaptureId, outcome, note: cleanNote, createdAt,
      buildId: capture.snapshot.buildId, worldHash: capture.snapshot.worldHash }
    const db = await getDb()
    const tx = db.transaction(['reports', 'captures', 'retests', 'worlds', 'assets'], 'readwrite')
    void tx.done.catch(() => {})
    try {
      const report = await tx.objectStore('reports').get(reportId)
      const original = await tx.objectStore('captures').get(originalCaptureId)
      if (!report || !report.captureIds.includes(originalCaptureId) || original?.reportId !== reportId) {
        throw new Error('The original report capture is no longer available.')
      }
      const worlds = tx.objectStore('worlds')
      const assets = tx.objectStore('assets')
      if (await worlds.getKey(capture.worldKey) === undefined) await worlds.put(world, capture.worldKey)
      for (const [hash, blob] of uniqueAssets) if (await assets.getKey(hash) === undefined) await assets.put(blob, hash)
      await tx.objectStore('retests').add(retest)
      await tx.objectStore('reports').put({ ...report, updatedAt })
      await tx.done
      const { snapshot, worldKey: _worldKey, assetRefs, assetHashes: _assetHashes, ...metadata } = retest
      const assetsById = new Map(assetRefs.map(({ id, hash, type }) => {
        const blob = uniqueAssets.get(hash)!
        return [id, blob.type === type ? blob : blob.slice(0, blob.size, type)] as const
      }))
      return { ...metadata, payload: { world, assets: assetsById, snapshot } }
    } catch (error) {
      try { tx.abort() } catch { /* IndexedDB may already have aborted. */ }
      await tx.done.catch(() => {})
      throw error
    } finally { db.close() }
  }

  async function listRetests(reportId: string): Promise<GameTesterReportRetestView[]> {
    const db = await getDb()
    const tx = db.transaction(['reports', 'retests'], 'readonly')
    void tx.done.catch(() => {})
    try {
      if (!await tx.objectStore('reports').get(reportId)) return []
      const stored = await tx.objectStore('retests').index('byReport').getAll(reportId)
      const results: GameTesterReportRetestView[] = []
      for (const entry of stored) {
        const { snapshot, worldKey: _worldKey, assetRefs: _assetRefs, assetHashes: _assetHashes, ...metadata } = entry
        results.push({ ...metadata, snapshotIdentity: snapshotIdentity(snapshot) })
      }
      await tx.done
      return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    } finally { db.close() }
  }

  async function loadCapture(reportId: string, captureId: string): Promise<GameTesterReportCapture> {
    const db = await getDb()
    const tx = db.transaction(['reports', 'captures', 'worlds', 'assets'], 'readonly')
    void tx.done.catch(() => {})
    try {
      const report = await tx.objectStore('reports').get(reportId)
      const entry = await tx.objectStore('captures').get(captureId)
      if (!report?.captureIds.includes(captureId) || entry?.reportId !== reportId) throw new Error('The original report capture is no longer available.')
      const payload = await hydratePayload(entry, key => tx.objectStore('worlds').get(key), key => tx.objectStore('assets').get(key))
      const { snapshot: _snapshot, worldKey: _worldKey, assetRefs: _assetRefs, assetHashes: _assetHashes, ...metadata } = entry
      await tx.done
      return { ...metadata, payload }
    } finally { db.close() }
  }

  async function loadRetest(reportId: string, retestId: string): Promise<GameTesterReportRetest> {
    const db = await getDb()
    const tx = db.transaction(['reports', 'retests', 'worlds', 'assets'], 'readonly')
    void tx.done.catch(() => {})
    try {
      const report = await tx.objectStore('reports').get(reportId)
      const entry = await tx.objectStore('retests').get(retestId)
      if (!report || entry?.reportId !== reportId) throw new Error('The retest is no longer available.')
      const payload = await hydratePayload(entry, key => tx.objectStore('worlds').get(key), key => tx.objectStore('assets').get(key))
      const { snapshot: _snapshot, worldKey: _worldKey, assetRefs: _assetRefs, assetHashes: _assetHashes, ...metadata } = entry
      await tx.done
      return { ...metadata, payload }
    } finally { db.close() }
  }

  async function loadRetests(reportId: string): Promise<GameTesterReportRetest[]> {
    const views = await listRetests(reportId)
    return Promise.all(views.map(view => loadRetest(reportId, view.id)))
  }

  async function list(): Promise<GameTesterReport[]> {
    const db = await getDb()
    try {
      return (await db.getAll('reports')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    } finally { db.close() }
  }

  async function update(reportId: string, patch: GameTesterReportPatch): Promise<GameTesterReport> {
    const fields = cleanFields(patch)
    const status = patch.status
    const db = await getDb()
    const tx = db.transaction('reports', 'readwrite')
    void tx.done.catch(() => {})
    try {
      const existing = await tx.store.get(reportId)
      if (!existing) throw new Error('This report is no longer available.')
      const report = { ...existing, ...fields, status: status ?? existing.status, updatedAt: new Date().toISOString() }
      await Promise.all([tx.store.put(report), tx.done])
      return report
    } finally { db.close() }
  }

  async function loadEditor(reportId: string): Promise<{ report: GameTesterReport; captures: GameTesterReportCaptureView[] }> {
    const db = await getDb()
    const tx = db.transaction(['reports', 'captures'], 'readonly')
    void tx.done.catch(() => {})
    try {
      const report = await tx.objectStore('reports').get(reportId)
      if (!report) throw new Error('This report is no longer available.')
      const captures: GameTesterReportCaptureView[] = []
      for (const captureId of report.captureIds) {
        const stored = await tx.objectStore('captures').get(captureId)
        if (!stored || stored.reportId !== reportId) throw new Error(`Report capture data is missing (${captureId}).`)
        const { id, tick, capturedAt, screenshot, diagnostics, snapshot } = stored
        captures.push({ id, tick, capturedAt, screenshot, diagnostics, camera: snapshot.camera, snapshotIdentity: snapshotIdentity(snapshot) })
      }
      await tx.done
      return { report, captures }
    } finally { db.close() }
  }

  async function load(reportId: string): Promise<{ report: GameTesterReport; captures: GameTesterReportCapture[] }> {
    const db = await getDb()
    const tx = db.transaction(['reports', 'captures', 'worlds', 'assets'], 'readonly')
    void tx.done.catch(() => {})
    try {
      const report = await tx.objectStore('reports').get(reportId)
      if (!report) throw new Error('This report is no longer available.')
      const captures: GameTesterReportCapture[] = []
      const knownAssets = new Map<string, Blob>()
      const knownWorlds = new Map<string, RennWorld>()
      for (const captureId of report.captureIds) {
        const stored = await tx.objectStore('captures').get(captureId)
        if (!stored || stored.reportId !== reportId) throw new Error(`Report capture data is missing (${captureId}).`)
        const { snapshot, worldKey, assetRefs, assetHashes, ...metadata } = stored
        let world = knownWorlds.get(worldKey)
        if (!world) {
          world = await tx.objectStore('worlds').get(worldKey)
          if (!world) throw new Error(`Report world data is missing (${captureId}).`)
          knownWorlds.set(worldKey, world)
        }
        for (const hash of assetHashes) {
          if (knownAssets.has(hash)) continue
          const blob = await tx.objectStore('assets').get(hash)
          if (!(blob instanceof Blob)) throw new Error(`Report asset data is missing (${hash}).`)
          knownAssets.set(hash, blob)
        }
        const assets = new Map<string, Blob>()
        for (const { id, hash, type } of assetRefs) {
          const bytes = knownAssets.get(hash)
          if (!bytes) throw new Error(`Report asset data is missing (${id}).`)
          const blob = bytes.type === type ? bytes : bytes.slice(0, bytes.size, type)
          hashesByBlob.set(blob, Promise.resolve(hash))
          assets.set(id, blob)
        }
        captures.push({ ...metadata, payload: { world: structuredClone(world), assets, snapshot } })
      }
      await tx.done
      return { report, captures }
    } finally { db.close() }
  }

  async function remove(reportId: string): Promise<void> {
    const db = await getDb()
    const tx = db.transaction(['reports', 'captures', 'retests', 'worlds', 'assets'], 'readwrite')
    void tx.done.catch(() => {})
    try {
      const reports = tx.objectStore('reports')
      const captures = tx.objectStore('captures')
      const report = await reports.get(reportId)
      if (!report) return
      const worldKeys = new Set<string>()
      const assetHashes = new Set<string>()
      for (const id of report.captureIds) {
        const capture = await captures.get(id)
        if (!capture) continue
        worldKeys.add(capture.worldKey)
        capture.assetHashes.forEach((hash) => assetHashes.add(hash))
        await captures.delete(id)
      }
      const retests = tx.objectStore('retests')
      const reportRetests = await retests.index('byReport').getAll(reportId)
      for (const retest of reportRetests) {
        worldKeys.add(retest.worldKey)
        retest.assetHashes.forEach(hash => assetHashes.add(hash))
        await retests.delete(retest.id)
      }
      await reports.delete(reportId)
      for (const key of worldKeys) {
        if (await captures.index('byWorld').count(key) === 0 && await retests.index('byWorld').count(key) === 0) await tx.objectStore('worlds').delete(key)
      }
      for (const hash of assetHashes) {
        if (await captures.index('byAsset').count(hash) === 0 && await retests.index('byAsset').count(hash) === 0) await tx.objectStore('assets').delete(hash)
      }
      await tx.done
    } catch (error) {
      try { tx.abort() } catch { /* IndexedDB may already have aborted. */ }
      await tx.done.catch(() => {})
      throw error
    } finally { db.close() }
  }

  /** Import as a new local report, preserving capture contents and the original dates. */
  async function importReport(source: GameTesterReport, captures: GameTesterReportCaptureInput[]): Promise<GameTesterReport> {
    if (!captures.length) throw new Error('The report contains no captures.')
    let imported: GameTesterReport | null = null
    try {
      imported = await createDraft(captures[0], source)
      for (const capture of captures.slice(1)) imported = await addCapture(imported.id, capture)
      const db = await getDb()
      try {
        const tx = db.transaction('reports', 'readwrite')
        const report = { ...imported, status: source.status, createdAt: source.createdAt, updatedAt: source.updatedAt }
        await Promise.all([tx.store.put(report), tx.done])
        return report
      } finally { db.close() }
    } catch (error) {
      if (imported) await remove(imported.id).catch(() => undefined)
      throw error
    }
  }

  return { createDraft, addCapture, addRetest, listRetests, loadRetest, loadRetests, loadCapture, list, update, loadEditor, load, remove, importReport }
}

export const gameTesterReportStore = createGameTesterReportStore()
