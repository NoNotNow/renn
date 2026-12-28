import { resolveBrowserDevToken } from '@/agent/logicVerificationBrowserAttachClient'
import { exportGameTesterReport, inspectGameTesterZip, readGameTesterZipEntry, readGameTesterReportArchive, type ReadGameTesterReportArchive } from './archive'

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

/** Multiple reports are packaged as independently importable, self-contained archives. */
export async function exportGameTesterReports(ids: string[]): Promise<{ blob: Blob; filename: string }> {
  if (!ids.length || ids.length > MAX_BUNDLE_REPORTS) throw new Error('Wähle höchstens 32 Berichte aus.')
  if (ids.length === 1) return exportGameTesterReport(ids[0]!)
  const { default: Zip } = await import('jszip')
  const zip = new Zip()
  const entries: string[] = []
  let total = 0
  for (const [index, id] of ids.entries()) {
    const { blob } = await exportGameTesterReport(id)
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
    const response = await fetch(GAME_TESTER_REPORT_ENDPOINT, {
      method: 'POST', headers: { 'Content-Type': 'application/zip', 'X-Renn-Mcp-Dev-Token': resolveBrowserDevToken() }, body: blob,
    })
    if (!response.ok) return null
    const result = await response.json() as { path?: unknown }
    return typeof result.path === 'string' && /^(?:\/|[a-zA-Z]:[\\/])/.test(result.path) ? result.path : null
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

export interface GameTesterReportSyncSummary {
  /** Reports written into the project folder with new content. */
  synced: number
  /** Reports whose folder already held exactly this report. */
  unchanged: number
  /** Reports the service refused or could not be reached for, with the German reason. */
  failed: GameTesterReportSyncFailure[]
  /** Absolute folder paths of every successful sync. */
  paths: string[]
  entries: GameTesterReportSyncEntry[]
}

const SYNC_UNAVAILABLE = 'Die lokale Übergabe ist nicht verfügbar. Berichte lassen sich als ZIP speichern.'

function isAbsolutePath(value: unknown): value is string {
  return typeof value === 'string' && /^(?:\/|[a-zA-Z]:[\\/])/.test(value)
}

/**
 * Mirror reports into the project folder one by one so an agent can fix them in bulk and repeatedly.
 * A failure is reported per report instead of aborting the whole batch.
 */
export async function syncGameTesterReports(
  ids: string[], onProgress?: (done: number, total: number) => void,
): Promise<GameTesterReportSyncSummary> {
  const summary: GameTesterReportSyncSummary = { synced: 0, unchanged: 0, failed: [], paths: [], entries: [] }
  if (!ids.length) throw new Error('Wähle mindestens einen Bericht aus.')
  if (!import.meta.env.DEV) throw new Error(SYNC_UNAVAILABLE)
  for (const [index, id] of ids.entries()) {
    try {
      const { blob } = await exportGameTesterReports([id])
      let response: Response
      try {
        response = await fetch(GAME_TESTER_REPORT_ENDPOINT, {
          method: 'POST', headers: { 'Content-Type': 'application/zip', 'X-Renn-Mcp-Dev-Token': resolveBrowserDevToken() }, body: blob,
        })
      } catch { throw new Error(SYNC_UNAVAILABLE) }
      if (!response.ok) {
        let reason = ''
        try {
          const body = await response.json() as { error?: unknown }
          if (typeof body.error === 'string') reason = body.error
        } catch { /* The service may answer without a JSON body. */ }
        throw new Error(reason || SYNC_UNAVAILABLE)
      }
      const result = await response.json() as { path?: unknown; unchanged?: unknown }
      if (!isAbsolutePath(result.path)) throw new Error('Der lokale Dienst hat keinen Ordnerpfad geliefert.')
      const unchanged = result.unchanged === true
      summary.entries.push({ id, path: result.path, unchanged })
      summary.paths.push(result.path)
      if (unchanged) summary.unchanged += 1
      else summary.synced += 1
    } catch (error) {
      summary.failed.push({ id, error: error instanceof Error && error.message ? error.message : SYNC_UNAVAILABLE })
    } finally {
      onProgress?.(index + 1, ids.length)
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
