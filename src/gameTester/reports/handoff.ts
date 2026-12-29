import { resolveBrowserDevToken } from '@/agent/logicVerificationBrowserAttachClient'
import { exportGameTesterReport, inspectGameTesterZip, readGameTesterZipEntry, readGameTesterReportArchive, type GameTesterReportArchiveOptions, type ReadGameTesterReportArchive } from './archive'
import { gameTesterReportStore } from './store'
import type { GameTesterReport } from './types'

const BUNDLE_FORMAT = 'renn.game-tester-report-bundle'
const MAX_BUNDLE_REPORTS = 32
const MAX_BUNDLE_BYTES = 1024 ** 3
const GAME_TESTER_REPORT_ENDPOINT = '/__renn-agent/dev/game-tester-report'

function bytesOf(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

/**
 * Multiple reports are packaged as independently importable archives. Reports carry no asset bytes
 * unless `includeAssets` asks for them, so a batch stays small and fast.
 */
export async function exportGameTesterReports(
  ids: string[], options: GameTesterReportArchiveOptions = {},
): Promise<{ blob: Blob; filename: string }> {
  if (!ids.length || ids.length > MAX_BUNDLE_REPORTS) throw new Error('Wähle höchstens 32 Berichte aus.')
  if (ids.length === 1) return exportGameTesterReport(ids[0]!, options)
  const { default: Zip } = await import('jszip')
  const zip = new Zip()
  const entries: string[] = []
  let total = 0
  for (const [index, id] of ids.entries()) {
    const { blob } = await exportGameTesterReport(id, options)
    total += blob.size
    // The shared ZIP reader limits individual entries to 512 MiB.
    if (blob.size > 512 * 1024 ** 2 || total > MAX_BUNDLE_BYTES - 1024 * 1024) throw new Error('Die Auswahl ist zu groß. Speichere die Berichte einzeln.')
    const path = `reports/${String(index + 1).padStart(3, '0')}.zip`
    entries.push(path)
    zip.file(path, await bytesOf(blob), { createFolders: false, compression: 'STORE' })
  }
  zip.file('bundle.json', JSON.stringify({ format: BUNDLE_FORMAT, version: 1, entries }), { createFolders: false })
  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' })
  return { blob, filename: 'spieltester-berichte.zip' }
}

export async function readGameTesterReports(file: Blob): Promise<ReadGameTesterReportArchive[]> {
  if (!file.size || file.size > MAX_BUNDLE_BYTES) throw new Error('Die ZIP-Datei ist leer oder zu groß.')
  const bytes = new Uint8Array(await bytesOf(file))
  const entries = inspectGameTesterZip(bytes)
  if (!entries.has('bundle.json')) return [await readGameTesterReportArchive(file)]
  const manifestSize = entries.get('bundle.json')!
  if (manifestSize > 16384) throw new Error('Die ZIP-Datei ist ungültig.')
  const { default: Zip } = await import('jszip')
  const zip = await Zip.loadAsync(bytes)
  const manifestBytes = await readGameTesterZipEntry(zip, 'bundle.json', manifestSize)
  let manifest: { format?: unknown; version?: unknown; entries?: unknown }
  try { manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) } catch { throw new Error('Die ZIP-Datei ist ungültig.') }
  if (!manifest || manifest.format !== BUNDLE_FORMAT || manifest.version !== 1 || !Array.isArray(manifest.entries) ||
    !manifest.entries.length || manifest.entries.length > MAX_BUNDLE_REPORTS || entries.size !== manifest.entries.length + 1 ||
    manifest.entries.some((path: unknown, index: number) => path !== `reports/${String(index + 1).padStart(3, '0')}.zip` || !entries.has(path as string))) {
    throw new Error('Die ZIP-Datei enthält keine gültige Berichtsauswahl.')
  }
  const reports: ReadGameTesterReportArchive[] = []
  for (const path of manifest.entries as string[]) {
    const data = await readGameTesterZipEntry(zip, path, entries.get(path)!)
    reports.push(await readGameTesterReportArchive(new Blob([new Uint8Array(data)], { type: 'application/zip' })))
  }
  return reports
}

export function downloadGameTesterArchive(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** The browser may only write through the local development service. */
export async function handoffGameTesterReport(blob: Blob): Promise<string | null> {
  if (!import.meta.env.DEV) return null
  try {
    const response = await postGameTesterReport(blob)
    if (!response.ok) return null
    return (await readGameTesterReportWriteResult(response)).path
  } catch { return null }
}

export interface GameTesterReportSyncEntry {
  id: string
  path: string
  unchanged: boolean
}

export interface GameTesterReportSyncFailure {
  id: string
  error: string
}

/** One report of the running batch, named so the panel can show real progress. */
export interface GameTesterReportSyncStep {
  id: string
  /** 1-based position within the batch. */
  index: number
  total: number
}

export interface GameTesterReportSyncOptions {
  /** Embed asset bytes. Off by default: the world source stays the place to take them from. */
  includeAssets?: boolean
  /** Ignore the remembered fingerprints and send every report again. */
  force?: boolean
  /** Stop after the current report; the report already in flight still finishes. */
  signal?: AbortSignal
  exportTimeoutMs?: number
  requestTimeoutMs?: number
  /** Called before the archive of a report is built. */
  onPrepare?: (step: GameTesterReportSyncStep) => void
  /** Called before a built archive is sent to the local service. */
  onSend?: (step: GameTesterReportSyncStep) => void
  /** Called after each report, whether it succeeded, was skipped or failed. */
  onProgress?: (done: number, total: number) => void
}

export interface GameTesterReportSyncSummary {
  /** Reports written into the project folder with new content. */
  synced: number
  /** Reports whose content an earlier sync already wrote, including the skipped ones. */
  unchanged: number
  /** Reports left out because nothing changed since their last successful sync. */
  skipped: number
  /** Reports the service refused or could not be reached for, with the German reason. */
  failed: GameTesterReportSyncFailure[]
  /** Absolute folder paths of every report this run actually wrote or re-used. */
  paths: string[]
  entries: GameTesterReportSyncEntry[]
  /** True when the caller stopped the batch after the current report. */
  cancelled: boolean
  includeAssets: boolean
}

const SYNC_UNAVAILABLE = 'Die lokale Übergabe ist nicht verfügbar. Berichte lassen sich als ZIP speichern.'
/** A report of a large world must never freeze the panel: each step ends in a clear error. */
export const GAME_TESTER_REPORT_EXPORT_TIMEOUT_MS = 120_000
export const GAME_TESTER_REPORT_REQUEST_TIMEOUT_MS = 60_000
const SYNC_FINGERPRINTS_KEY = 'rennGameTesterReportSync'
const MAX_FINGERPRINT_LENGTH = 4096

async function postGameTesterReport(blob: Blob, signal?: AbortSignal): Promise<Response> {
  try {
    return await fetch(GAME_TESTER_REPORT_ENDPOINT, {
      method: 'POST', headers: { 'Content-Type': 'application/zip', 'X-Renn-Mcp-Dev-Token': resolveBrowserDevToken() },
      body: blob, signal,
    })
  } catch { throw new Error(SYNC_UNAVAILABLE) }
}

async function readGameTesterReportWriteResult(response: Response): Promise<{ path: string; unchanged: boolean }> {
  const result = await response.json() as { path?: unknown; unchanged?: unknown }
  if (typeof result.path !== 'string' || !/^(?:\/|[a-zA-Z]:[\\/])/.test(result.path)) {
    throw new Error('Der lokale Dienst hat keinen Ordnerpfad geliefert.')
  }
  return { path: result.path, unchanged: result.unchanged === true }
}

/** Fingerprint of the report state and archive mode a sync wrote. */
export function gameTesterReportSyncFingerprint(
  report: Pick<GameTesterReport, 'id' | 'updatedAt' | 'captureIds' | 'worldHash'>,
  includeAssets = false,
): string {
  return [report.id, report.updatedAt, String(report.captureIds.length), report.worldHash, includeAssets ? 'with-assets' : 'metadata-only'].join('|')
}

function syncStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/** Remembered fingerprints per report id. Storage may be blocked; then nothing is skipped. */
export function readGameTesterReportSyncFingerprints(): Record<string, string> {
  const storage = syncStorage()
  if (!storage) return {}
  try {
    const raw = storage.getItem(SYNC_FINGERPRINTS_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const fingerprints: Record<string, string> = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string' && value.length <= MAX_FINGERPRINT_LENGTH) fingerprints[id] = value
    }
    return fingerprints
  } catch { return {} }
}

function writeGameTesterReportSyncFingerprints(fingerprints: Record<string, string>): void {
  const storage = syncStorage()
  if (!storage) return
  try { storage.setItem(SYNC_FINGERPRINTS_KEY, JSON.stringify(fingerprints)) } catch { /* Storage may be full or blocked. */ }
}

/** Forget fingerprints so the next sync sends these reports again ("Erneut senden"). */
export function forgetGameTesterReportSync(reportIds?: string[]): void {
  const fingerprints = readGameTesterReportSyncFingerprints()
  if (!reportIds) { writeGameTesterReportSyncFingerprints({}); return }
  for (const id of reportIds) delete fingerprints[id]
  writeGameTesterReportSyncFingerprints(fingerprints)
}

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    work.then(value => { clearTimeout(timer); resolve(value) }, error => { clearTimeout(timer); reject(error) })
  })
}

function seconds(ms: number): number {
  return Math.max(1, Math.round(ms / 1000))
}

/**
 * Mirror reports into the project folder one by one so an agent can fix them in bulk and repeatedly.
 * Unchanged reports are skipped from the client side, every step has a timeout and the caller can
 * stop the batch; a failure is reported per report instead of aborting the whole batch.
 */
export async function syncGameTesterReports(
  ids: string[], options: GameTesterReportSyncOptions = {},
): Promise<GameTesterReportSyncSummary> {
  const includeAssets = options.includeAssets === true
  const exportTimeoutMs = options.exportTimeoutMs ?? GAME_TESTER_REPORT_EXPORT_TIMEOUT_MS
  const requestTimeoutMs = options.requestTimeoutMs ?? GAME_TESTER_REPORT_REQUEST_TIMEOUT_MS
  const summary: GameTesterReportSyncSummary = {
    synced: 0, unchanged: 0, skipped: 0, failed: [], paths: [], entries: [], cancelled: false, includeAssets,
  }
  if (!ids.length) throw new Error('Wähle mindestens einen Bericht aus.')
  if (!import.meta.env.DEV) throw new Error(SYNC_UNAVAILABLE)
  const fingerprints = readGameTesterReportSyncFingerprints()
  const known = new Map((await gameTesterReportStore.list()).map(report => [report.id, report]))
  for (const [index, id] of ids.entries()) {
    if (options.signal?.aborted) { summary.cancelled = true; break }
    const step: GameTesterReportSyncStep = { id, index: index + 1, total: ids.length }
    const report = known.get(id)
    const fingerprint = report ? gameTesterReportSyncFingerprint(report, includeAssets) : null
    if (!options.force && fingerprint && fingerprints[id] === fingerprint) {
      summary.skipped += 1
      summary.unchanged += 1
      options.onProgress?.(index + 1, ids.length)
      continue
    }
    try {
      options.onPrepare?.(step)
      const archive = await withTimeout(exportGameTesterReports([id], { includeAssets }), exportTimeoutMs,
        `Die Vorbereitung hat zu lange gedauert (${seconds(exportTimeoutMs)} s). Versuche es erneut.`)
      options.onSend?.(step)
      const controller = new AbortController()
      const request = (async () => {
        const response = await postGameTesterReport(archive.blob, controller.signal)
        if (!response.ok) {
          let reason = ''
          try {
            const body = await response.json() as { error?: unknown }
            if (typeof body.error === 'string') reason = body.error
          } catch { /* The service may answer without a JSON body. */ }
          throw new Error(reason || SYNC_UNAVAILABLE)
        }
        return readGameTesterReportWriteResult(response)
      })()
      let result: { path: string; unchanged: boolean }
      try {
        result = await withTimeout(request, requestTimeoutMs,
          `Das Senden hat zu lange gedauert (${seconds(requestTimeoutMs)} s). Versuche es erneut.`)
      } catch (error) {
        // Free the connection even if the response headers arrived before the body stalled.
        controller.abort()
        throw error
      }
      const { path, unchanged } = result
      summary.entries.push({ id, path, unchanged })
      summary.paths.push(path)
      if (unchanged) summary.unchanged += 1
      else summary.synced += 1
      if (fingerprint) {
        fingerprints[id] = fingerprint
        writeGameTesterReportSyncFingerprints(fingerprints)
      }
    } catch (error) {
      summary.failed.push({ id, error: error instanceof Error && error.message ? error.message : SYNC_UNAVAILABLE })
    } finally {
      options.onProgress?.(index + 1, ids.length)
    }
  }
  return summary
}

/** One `result.json` an agent left in a report folder. */
export interface GameTesterAgentResult {
  reportId: string
  status: 'readyForRetest' | 'resolved'
  note: string
  commit: string
  updatedAt: string
  folder: string
}

const RESULT_STATUSES = new Set(['readyForRetest', 'resolved'])
const MAX_RESULT_NOTE_LENGTH = 2000
const MAX_RESULT_COMMIT_LENGTH = 80

function agentResult(value: unknown): GameTesterAgentResult | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const entry = value as Record<string, unknown>
  if (typeof entry.reportId !== 'string' || !entry.reportId || typeof entry.status !== 'string' || !RESULT_STATUSES.has(entry.status)) return null
  if ((entry.note !== undefined && (typeof entry.note !== 'string' || entry.note.length > MAX_RESULT_NOTE_LENGTH)) ||
    (entry.commit !== undefined && (typeof entry.commit !== 'string' || entry.commit.length > MAX_RESULT_COMMIT_LENGTH)) ||
    (entry.updatedAt !== undefined && (typeof entry.updatedAt !== 'string' || !Number.isFinite(Date.parse(entry.updatedAt)))) ||
    typeof entry.folder !== 'string' || !entry.folder) return null
  return {
    reportId: entry.reportId, status: entry.status as GameTesterAgentResult['status'],
    note: typeof entry.note === 'string' ? entry.note.trim() : '', commit: typeof entry.commit === 'string' ? entry.commit.trim() : '',
    updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : '', folder: entry.folder,
  }
}

/** Read back the `result.json` files of the project folder. */
export async function readGameTesterReportResults(): Promise<GameTesterAgentResult[]> {
  if (!import.meta.env.DEV) throw new Error(SYNC_UNAVAILABLE)
  let response: Response
  try {
    response = await fetch(GAME_TESTER_REPORT_ENDPOINT, { method: 'GET', headers: { 'X-Renn-Mcp-Dev-Token': resolveBrowserDevToken() } })
  } catch { throw new Error(SYNC_UNAVAILABLE) }
  if (!response.ok) throw new Error(SYNC_UNAVAILABLE)
  let body: unknown
  try { body = await response.json() } catch { throw new Error('Der lokale Dienst hat keine gültige Antwort geliefert.') }
  const list = Array.isArray(body) ? body : (body as { results?: unknown } | null)?.results
  if (!Array.isArray(list)) throw new Error('Der lokale Dienst hat keine gültige Antwort geliefert.')
  return list.map(agentResult).filter((entry): entry is GameTesterAgentResult => entry !== null)
}

export function gameTesterAgentPrompt(path?: string): string {
  return path
    ? `Bitte prüfe den Spieltester-Bericht in „${path}“. Nutze load_game_tester_report, um Welt, Spielstand und Kamera zu laden. Lies zuerst README.md und beachte die Hinweise zur Wiederholung.`
    : 'Bitte prüfe den beigefügten Spieltester-Bericht. Lies README.md und nutze load_game_tester_report mit dem entpackten lokalen Berichtsordner, um Welt, Spielstand und Kamera zu laden.'
}

export async function copyGameTesterText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}
