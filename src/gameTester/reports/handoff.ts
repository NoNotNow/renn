import { resolveBrowserDevToken } from '@/agent/logicVerificationBrowserAttachClient'
import { exportGameTesterReport, inspectGameTesterZip, readGameTesterZipEntry, readGameTesterReportArchive, type ReadGameTesterReportArchive } from './archive'

const BUNDLE_FORMAT = 'renn.game-tester-report-bundle'
const MAX_BUNDLE_REPORTS = 32
const MAX_BUNDLE_BYTES = 1024 ** 3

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
    const response = await fetch('/__renn-agent/dev/game-tester-report', {
      method: 'POST', headers: { 'Content-Type': 'application/zip', 'X-Renn-Mcp-Dev-Token': resolveBrowserDevToken() }, body: blob,
    })
    if (!response.ok) return null
    const result = await response.json() as { path?: unknown }
    return typeof result.path === 'string' && /^(?:\/|[a-zA-Z]:[\\/])/.test(result.path) ? result.path : null
  } catch { return null }
}

export function gameTesterAgentPrompt(path?: string): string {
  return path
    ? `Bitte prüfe den Spieltester-Bericht in „${path}“. Nutze load_game_tester_report, um Welt, Spielstand und Kamera zu laden. Lies zuerst README.md und beachte die Hinweise zur Wiederholung.`
    : 'Bitte prüfe den beigefügten Spieltester-Bericht. Lies README.md und nutze load_game_tester_report mit dem entpackten lokalen Berichtsordner, um Welt, Spielstand und Kamera zu laden.'
}

export async function copyGameTesterText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}
