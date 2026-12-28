import { openDB, type DBSchema } from 'idb'
import type { RennWorld } from '@/types/world'
import { gameTesterWorldHash, type GameTesterSnapshot } from '../snapshot'
import type { GameTesterReport, GameTesterReportCapture, GameTesterReportCaptureInput, GameTesterReportCaptureView, GameTesterReportFields, GameTesterReportPatch } from './types'

type AssetReference = { id: string; hash: string; type: string }

type StoredCapture = Omit<GameTesterReportCapture, 'payload'> & {
  snapshot: GameTesterSnapshot
  worldKey: string
  assetRefs: AssetReference[]
  assetHashes: string[]
}

interface ReportDatabase extends DBSchema {
  reports: { key: string; value: GameTesterReport }
  captures: { key: string; value: StoredCapture; indexes: { byWorld: string; byAsset: string } }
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
  const { type, description, title, expected, actual, steps, priority, frequency, tags } = fields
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

export function createGameTesterReportStore(databaseName = 'renn-game-tester-reports') {
  const getDb = () => openDB<ReportDatabase>(databaseName, 1, {
    upgrade(db) {
      db.createObjectStore('reports', { keyPath: 'id' })
      const captures = db.createObjectStore('captures', { keyPath: 'id' })
      captures.createIndex('byWorld', 'worldKey')
      captures.createIndex('byAsset', 'assetHashes', { multiEntry: true })
      db.createObjectStore('worlds')
      db.createObjectStore('assets')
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
        captures.push({ id, tick, capturedAt, screenshot, diagnostics, camera: snapshot.camera })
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
    const tx = db.transaction(['reports', 'captures', 'worlds', 'assets'], 'readwrite')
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
      await reports.delete(reportId)
      for (const key of worldKeys) {
        if (await captures.index('byWorld').count(key) === 0) await tx.objectStore('worlds').delete(key)
      }
      for (const hash of assetHashes) {
        if (await captures.index('byAsset').count(hash) === 0) await tx.objectStore('assets').delete(hash)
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

  return { createDraft, addCapture, list, update, loadEditor, load, remove, importReport }
}

export const gameTesterReportStore = createGameTesterReportStore()
