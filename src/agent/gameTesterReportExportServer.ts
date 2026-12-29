/**
 * Local development handoff for game tester reports. All paths originate under one project root.
 * Reports live in `<cwd>/test-results/game-tester-reports` (or `RENN_GAME_TESTER_REPORT_DIR`) so an
 * agent can read them repeatedly, fix them in bulk and record a `result.json` per report.
 */
import { inspectZipDirectory } from '../gameTester/reports/zipDirectory'
import {
  GAME_TESTER_REPORT_ASSET_MANIFEST as GAME_TESTER_ASSET_LISTING_FILE,
  GAME_TESTER_REPORT_ASSET_MANIFEST_FORMAT as GAME_TESTER_ASSET_LISTING_FORMAT,
  GameTesterArchiveStructureError, validateGameTesterArchiveStructure, validateGameTesterAssetListing,
  type GameTesterReportArchiveManifest as Manifest,
} from '../gameTester/reports/archiveStructure'
import { createHash } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolveMcpDevToken, verifyMcpDevToken } from './logicVerificationMcpAuth'
import type { GameTesterSnapshot } from '@/gameTester/snapshot'
import { gameTesterWorldHash } from '../gameTester/snapshot'
import { validateCaptureSnapshot } from '../gameTester/reports/captureSnapshotValidation'
import { validateGameTesterReportMetadata, validateGameTesterReportDiagnostics, matchesGameTesterReportRoot } from '../gameTester/reports/reportPayloadValidation'
import { validateWorldDocument } from '../schema/validate'
import type { RennWorld } from '@/types/world'

export const GAME_TESTER_REPORT_ENDPOINT = '/__renn-agent/dev/game-tester-report'
export const MAX_REPORT_ZIP_BYTES = 128 * 1024 * 1024
const MAX_TOTAL_BYTES = 256 * 1024 * 1024
const MAX_FILES = 4096
/** Bound for the manifest and report JSON of one exported folder while building the index. */
const MAX_INDEX_JSON_BYTES = 4 * 1024 * 1024
/** Bound for a `result.json` written by an agent. */
const MAX_RESULT_JSON_BYTES = 64 * 1024
export const MAX_RESULT_NOTE_LENGTH = 2000
export const MAX_RESULT_COMMIT_LENGTH = 80
export const GAME_TESTER_RESULT_FILE = 'result.json'
export { GAME_TESTER_ASSET_LISTING_FILE, GAME_TESTER_ASSET_LISTING_FORMAT }
export const GAME_TESTER_REPORT_INDEX_FILE = 'index.md'
export const GAME_TESTER_REPORT_WORKFLOW_FILE = 'WORKFLOW.md'
const MAX_FOLDER_DEPTH = 8
const MAX_FOLDER_SLUG_LENGTH = 100

export type GameTesterResultStatus = 'readyForRetest' | 'resolved'
const RESULT_STATUSES: readonly GameTesterResultStatus[] = ['readyForRetest', 'resolved']

/** Outcome of one report sync. `unchanged` means the folder already held this exact report. */
export interface GameTesterReportWriteResult {
  path: string
  reportId: string
  unchanged: boolean
}

/** One `result.json` written by an agent inside a report folder. */
export interface GameTesterResultEntry {
  reportId: string
  status: GameTesterResultStatus
  note: string
  commit: string
  updatedAt: string
  folder: string
}

interface ReportIndexRow {
  folder: string
  reportId: string
  title: string
  status: string
  worldId: string
  capturedAt: string
  hasResult: boolean
}

/**
 * Reports belong to the project so they survive a temp cleanup and can be fixed repeatedly.
 * The environment override exists for tests and for a second checkout.
 */
export function gameTesterReportRoot(): string {
  const override = process.env.RENN_GAME_TESTER_REPORT_DIR?.trim()
  if (override) return path.resolve(override)
  return path.join(process.cwd(), 'test-results', 'game-tester-reports')
}

function safePath(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 240 && name.length > 0 &&
    name.split('/').every(part => /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(part) && part !== '.' && part !== '..')
}
function sha256(data: Buffer): string { return createHash('sha256').update(data).digest('hex') }

/** A folder name is a sanitised report id plus a short digest, so it is stable and unique. */
export function gameTesterReportFolderName(reportId: string): string {
  const slug = reportId.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[._-]+/, '').replace(/[-._]+$/, '').slice(0, MAX_FOLDER_SLUG_LENGTH)
  return `${slug || 'bericht'}-${sha256(Buffer.from(reportId, 'utf8')).slice(0, 12)}`
}

/** Only names this exporter produces may be read back; staging folders start with a dot. */
export function isGameTesterReportFolderName(name: string): boolean {
  return name.length <= 128 && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) && /-[0-9a-f]{12}$/.test(name)
}

/**
 * Create the root when missing and prove it is a real, private directory of the current user.
 * A symlinked root is refused instead of followed, so no write escapes the project folder.
 */
async function ensureReportRoot(): Promise<string> {
  const root = gameTesterReportRoot()
  await fs.mkdir(root, { recursive: true, mode: 0o700 })
  const stat = await fs.lstat(root)
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Unsafe report root')
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) throw new Error('Unsafe report root')
  if ((stat.mode & 0o022) !== 0) throw new Error('Unsafe report root')
  return root
}

async function readVerifiedReportRoot(): Promise<string> {
  const root = await ensureReportRoot()
  const real = await fs.realpath(root)
  const stat = await fs.lstat(real)
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Unsafe report root')
  return real
}

function parseJson(data: Buffer | undefined, name: string): unknown {
  if (!data) throw new Error(`Missing ${name}`)
  try { return JSON.parse(data.toString('utf8')) } catch { throw new Error(`Invalid JSON in ${name}`) }
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Read ordinary ZIP entries with strict size bounds before inflating. ZIP64 and encryption are rejected. */
export function readGameTesterReportZip(zip: Buffer): Map<string, Buffer> {
  if (zip.length > MAX_REPORT_ZIP_BYTES || zip.length < 22) throw new Error('Invalid report ZIP size')
  const entries = inspectZipDirectory(zip, {
    maxFiles: MAX_FILES, maxFileBytes: MAX_TOTAL_BYTES, maxTotalBytes: MAX_TOTAL_BYTES,
    safePath: name => safePath(name.endsWith('/') ? name.slice(0, -1) : name),
    invalid(message) {
      if (message.startsWith('unsafe or duplicate ZIP path')) throw new Error('Unsafe or duplicate ZIP path')
      const errors: Record<string, string> = {
        'ZIP directory is missing': 'Invalid ZIP directory',
        'unsupported or oversized ZIP directory': 'Invalid ZIP directory size',
        'corrupt ZIP directory entry': 'Invalid ZIP entry',
        'unsupported ZIP entry or size': 'Unsupported ZIP entry or size limits',
        'unsupported ZIP file type': 'Unsupported ZIP entry',
        'bad local ZIP header': 'Invalid ZIP local entry',
        'local ZIP entry disagrees with directory': 'Mismatched ZIP entry',
        'uncompressed report exceeds size limit': 'Report ZIP exceeds size limits',
        'ZIP directory length mismatch': 'Invalid ZIP directory length',
        'overlapping ZIP entries': 'Overlapping ZIP entries',
      }
      throw new Error(errors[message] ?? message)
    },
  })
  const files = new Map<string, Buffer>()
  for (const [name, { dataStart, compressed, method, size }] of entries) {
    const data = zip.subarray(dataStart, dataStart + compressed)
    const decoded = method === 0 ? Buffer.from(data) : inflateRawSync(data, { maxOutputLength: Math.max(1, size) })
    if (decoded.length !== size) throw new Error('Invalid uncompressed ZIP size')
    files.set(name, decoded)
  }
  validateGameTesterReportFiles(files)
  return files
}

/** Preserve the server's diagnostics while sharing the archive grammar with browser imports. */
function reportStructureError(error: GameTesterArchiveStructureError): Error {
  const { code, detail } = error
  switch (code) {
    case 'manifest': return new Error('Invalid report manifest')
    case 'fileList': return new Error('Unexpected report files')
    case 'fileEntry': return new Error('Invalid file manifest entry')
    case 'fileSize': return new Error(`Report file hash mismatch: ${detail}`)
    case 'capture': return new Error('Invalid report capture')
    case 'asset': return new Error('Invalid asset reference')
    case 'assetHash': return new Error('Invalid asset hash')
    case 'missingAsset': return new Error(`Missing asset bytes: ${detail}`)
    case 'excludedAsset': return new Error('Excluded asset bytes are present')
    case 'retestList': return new Error('Invalid retest list')
    case 'retest': return new Error('Invalid retest result')
    case 'listing': return new Error('Invalid asset list')
    case 'listingEntry': return new Error('Invalid asset list entry')
    case 'missingListingAsset': return new Error(`Asset ${detail} is missing from the asset list`)
  }
}

/** Validate every referenced file and its hash. Unlisted files are rejected. */
export function validateGameTesterReportFiles(files: Map<string, Buffer>): Manifest {
  return validateGameTesterReportData(files).manifest
}

/** Values retained for directory loading after the archive checks have succeeded. */
function validateGameTesterReportData(files: Map<string, Buffer>, selectedCaptureId?: string | null) {
  const raw = parseJson(files.get('manifest.json'), 'manifest.json')
  try {
    const sizes = new Map([...files].map(([name, data]) => [name, data.length]))
    const manifest = validateGameTesterArchiveStructure(raw, sizes, { maxFiles: MAX_FILES, rejectExcludedAssetFiles: true })
    for (const [name, info] of Object.entries(manifest.files)) {
      // The structural validator has already checked that every named file exists.
      if (sha256(files.get(name)!) !== info.sha256) throw new Error(`Report file hash mismatch: ${name}`)
    }
    const readJson = (name: string, label: string) => parseJson(files.get(name), label)
    const reportResult = validateGameTesterReportMetadata(readJson(manifest.reportPath, 'report'), manifest)
    if (reportResult.error) throw new Error('Invalid report metadata')
    const report = reportResult.report
    const rootWorld = readJson(manifest.worldPath, 'world')
    const rootDiagnostics = validateGameTesterReportDiagnostics(readJson(manifest.diagnosticsPath, 'diagnostics'))
    if (!rootDiagnostics) throw new Error('Invalid report diagnostics')
    // The validated manifest bounds the number of paths, and this cache is discarded after the read.
    const worldHashes = new Map<string, string>()
    const selected = selectedCaptureId === undefined ? undefined : selectedCaptureId
      ? [...manifest.captures, ...(manifest.retests ?? [])].find(capture => capture.id === selectedCaptureId)
      : manifest.captures[0]
    let selectedWorld: RennWorld | undefined
    let selectedSnapshot: GameTesterSnapshot | undefined
    for (const capture of [...manifest.captures, ...(manifest.retests ?? [])]) {
      let worldHash = worldHashes.get(capture.worldPath)
      if (!worldHash) {
        const world = capture.worldPath === manifest.worldPath ? rootWorld : readJson(capture.worldPath, 'capture world')
        try { validateWorldDocument(world) } catch { throw new Error('Invalid report world') }
        worldHash = gameTesterWorldHash(world)
        worldHashes.set(capture.worldPath, worldHash)
        if (capture.worldPath === selected?.worldPath) selectedWorld = world as RennWorld
      }
      const diagnostics = validateGameTesterReportDiagnostics(readJson(capture.diagnosticsPath, 'capture diagnostics'))
      if (!diagnostics) throw new Error('Invalid report capture diagnostics')
      const snapshot = readJson(capture.snapshotPath, 'capture snapshot')
      const camera = readJson(capture.cameraPath, 'capture camera')
      const result = validateCaptureSnapshot(snapshot, capture, worldHash)
      if (result.error === 'camera' || result.error === 'object') throw new Error('Invalid report camera snapshot')
      if (result.error) throw new Error('Invalid report snapshot')
      const validatedSnapshot = result.snapshot
      if (capture === manifest.captures[0] && !matchesGameTesterReportRoot(report, rootDiagnostics, validatedSnapshot, diagnostics)) {
        throw new Error('Report first capture differs from report metadata')
      }
      if (JSON.stringify(camera) !== JSON.stringify(validatedSnapshot.camera)) throw new Error('Report camera differs from snapshot')
      if (capture === selected) selectedSnapshot = validatedSnapshot
    }
    let listing: unknown
    if (manifest.assetManifestPath) {
      listing = readJson(manifest.assetManifestPath, 'asset list')
      validateGameTesterAssetListing(listing, manifest, {
        requireMimeType: true, maxEntries: MAX_FILES,
      })
    }
    return { manifest, selectedWorld, selectedSnapshot, listing }
  } catch (error) {
    if (error instanceof GameTesterArchiveStructureError) throw reportStructureError(error)
    throw error
  }
}

function reportManifest(files: Map<string, Buffer>): Manifest {
  return parseJson(files.get('manifest.json'), 'manifest.json') as Manifest
}

/** Identity of a report: the named files and their digests. Re-syncing the same report yields the same value. */
function manifestSignature(manifest: Manifest): string {
  const entries = Object.entries(manifest.files)
    .map(([name, info]) => `${name}:${info.sha256}`)
    .sort()
  return sha256(Buffer.from(entries.join('\n'), 'utf8'))
}

async function fileExists(file: string): Promise<boolean> {
  try { const stat = await fs.lstat(file); return stat.isFile() } catch { return false }
}

/** Read one small regular file without following a link. */
async function readSmallFile(file: string, maxBytes: number): Promise<Buffer | null> {
  try {
    const stat = await fs.lstat(file)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes) return null
    return await fs.readFile(file)
  } catch { return null }
}

/** Read one small JSON file without following links and without trusting its size. */
async function readBoundedJson(file: string, maxBytes: number): Promise<unknown> {
  const data = await readSmallFile(file, maxBytes)
  if (!data) return undefined
  try { return JSON.parse(data.toString('utf8')) } catch { return undefined }
}

async function readManifestSignature(folder: string): Promise<string | null> {
  const raw = await readBoundedJson(path.join(folder, 'manifest.json'), MAX_INDEX_JSON_BYTES)
  if (!isRecord(raw) || !isRecord(raw.files)) return null
  const entries: string[] = []
  for (const [name, info] of Object.entries(raw.files)) {
    if (!isRecord(info) || typeof info.sha256 !== 'string') return null
    entries.push(`${name}:${info.sha256}`)
  }
  return sha256(Buffer.from(entries.sort().join('\n'), 'utf8'))
}

async function listReportFolderNames(root: string): Promise<string[]> {
  const entries = await fs.readdir(root, { withFileTypes: true })
  return entries.filter(entry => entry.isDirectory() && isGameTesterReportFolderName(entry.name))
    .map(entry => entry.name).sort()
}

function cell(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim() || '—'
}

function renderReportIndex(rows: ReportIndexRow[]): string {
  const lines = [
    '# Spieltester-Berichte',
    '',
    'Diese Übersicht schreibt der lokale Entwicklungsserver nach jeder Übergabe neu.',
    `Arbeitsablauf für Agenten: ${GAME_TESTER_REPORT_WORKFLOW_FILE}.`,
    '',
    '| Titel | Stand | Welt/Spiel | Erste Aufnahme | Ordner | Ergebnis |',
    '| --- | --- | --- | --- | --- | --- |',
  ]
  for (const row of rows) {
    lines.push(`| ${[cell(row.title), cell(row.status), cell(row.worldId), cell(row.capturedAt), cell(row.folder),
      row.hasResult ? GAME_TESTER_RESULT_FILE : '—'].join(' | ')} |`)
  }
  lines.push('', `${rows.length} Bericht${rows.length === 1 ? '' : 'e'}.`, '')
  return lines.join('\n')
}

/** Rewrite `index.md` in the report root so a human or an agent sees every collected report. */
export async function writeGameTesterReportIndex(root = gameTesterReportRoot()): Promise<string> {
  const rows: ReportIndexRow[] = []
  for (const name of await listReportFolderNames(root)) {
    const folder = path.join(root, name)
    const manifest = await readBoundedJson(path.join(folder, 'manifest.json'), MAX_INDEX_JSON_BYTES)
    const report = await readBoundedJson(path.join(folder, 'report.json'), MAX_INDEX_JSON_BYTES)
    const manifestRecord = isRecord(manifest) ? manifest : {}
    const reportRecord = isRecord(report) ? report : {}
    const captures = Array.isArray(manifestRecord.captures) ? manifestRecord.captures : []
    const firstCapture = isRecord(captures[0]) ? captures[0] : {}
    const capturedAt = typeof firstCapture.capturedAt === 'string' && Number.isFinite(Date.parse(firstCapture.capturedAt))
      ? firstCapture.capturedAt : ''
    const title = (typeof reportRecord.title === 'string' && reportRecord.title.trim())
      || (typeof reportRecord.description === 'string' && reportRecord.description.trim()) || ''
    rows.push({
      folder: name,
      reportId: typeof manifestRecord.reportId === 'string' ? manifestRecord.reportId : '',
      title,
      status: typeof reportRecord.status === 'string' ? reportRecord.status : '',
      worldId: typeof reportRecord.worldId === 'string' ? reportRecord.worldId : '',
      capturedAt,
      hasResult: await fileExists(path.join(folder, GAME_TESTER_RESULT_FILE)),
    })
  }
  rows.sort((a, b) => (b.capturedAt || '').localeCompare(a.capturedAt || '') || a.folder.localeCompare(b.folder))
  const markdown = renderReportIndex(rows)
  await fs.writeFile(path.join(root, GAME_TESTER_REPORT_INDEX_FILE), markdown, { mode: 0o600 })
  return markdown
}

const WORKFLOW_DOCUMENT = `# Spieltester-Berichte – Arbeitsablauf für Agenten

Jeder Ordner in diesem Verzeichnis ist ein Bericht des Spieltesters. Der Ordner ist nach der
Berichts-ID benannt und wird bei jeder erneuten Übergabe desselben Berichts aktualisiert.
\`${GAME_TESTER_REPORT_INDEX_FILE}\` listet alle Berichte dieses Verzeichnisses.

## Einen Bericht lesen

1. \`${GAME_TESTER_REPORT_INDEX_FILE}\` öffnen und den Ordner des Berichts wählen.
2. \`README.md\` im Ordner lesen: Beschreibung, erwartetes und beobachtetes Verhalten, Schritte.
3. \`manifest.json\` prüft alle Dateien über ihre SHA-256-Prüfsummen und nennt je Aufnahme
   Welt, Snapshot, Kamera, Diagnose und Assets.
4. Welt, Spielstand und Kamera mit \`load_game_tester_report\` laden (Ordnerpfad übergeben) oder
   headless mit \`load_game_tester_snapshot\` fortsetzen.
5. Anschließend \`step\`, \`run_for_sim_time\` und \`get_observation\` verwenden.

## Eine Behebung zurückmelden

Lege im Berichtsordner genau eine Datei \`${GAME_TESTER_RESULT_FILE}\` an. Nur diese Datei darf
hinzugefügt werden; jede andere zusätzliche Datei lehnt der Lader ab.

\`\`\`json
{
  "reportId": "<Berichts-ID aus manifest.json>",
  "status": "readyForRetest",
  "note": "Kurze Beschreibung der Behebung für den Nachtest.",
  "commit": "<Commit-Kurzform, optional>",
  "updatedAt": "<ISO-8601-Zeitstempel, optional>"
}
\`\`\`

- \`status\`: nur \`readyForRetest\` (behoben, bitte nachtesten) oder \`resolved\` (endgültig erledigt).
- \`note\`: höchstens ${MAX_RESULT_NOTE_LENGTH} Zeichen.
- \`commit\`: höchstens ${MAX_RESULT_COMMIT_LENGTH} Zeichen.
- \`updatedAt\`: ohne Angabe gilt der Änderungszeitpunkt der Datei.

Der Spieltester liest die Datei über **Ergebnisse einlesen** und setzt Stand, Hinweis und
Ergebnisdatum des Berichts. Ein bereits auf **Erledigt** stehender Bericht wird nicht
zurückgestuft. Eine vorhandene \`${GAME_TESTER_RESULT_FILE}\` bleibt bei einer erneuten Übergabe
desselben Berichts erhalten.
`

/** Write the agent workflow guide once; it documents what may be added to a report folder. */
export async function writeGameTesterReportWorkflow(root = gameTesterReportRoot()): Promise<void> {
  const file = path.join(root, GAME_TESTER_REPORT_WORKFLOW_FILE)
  if (await fileExists(file)) return
  await fs.writeFile(file, WORKFLOW_DOCUMENT, { mode: 0o600, flag: 'wx' }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error
  })
}

async function refreshReportRootDocuments(root: string): Promise<void> {
  await writeGameTesterReportWorkflow(root)
  await writeGameTesterReportIndex(root)
}

// Serialize replacements of the same report within this server process.
const reportWrites = new Map<string, Promise<void>>()

async function withReportWrite<T>(target: string, write: () => Promise<T>): Promise<T> {
  const previous = reportWrites.get(target) ?? Promise.resolve()
  const operation = previous.then(write)
  const settled = operation.then(() => undefined, () => undefined)
  reportWrites.set(target, settled)
  try { return await operation } finally {
    if (reportWrites.get(target) === settled) reportWrites.delete(target)
  }
}

async function removeOwnedTemporaryDirectory(directory: string): Promise<void> {
  // Cleanup must never hide the error that caused a replacement to fail.
  await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined)
}

async function readPreviousResult(folder: string): Promise<Buffer | null> {
  const file = path.join(folder, GAME_TESTER_RESULT_FILE)
  let stat: Awaited<ReturnType<typeof fs.lstat>>
  try { stat = await fs.lstat(file) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_RESULT_JSON_BYTES) {
    throw new Error('Unsafe or oversized report result')
  }
  return fs.readFile(file)
}

/**
 * Write one validated report into its stable folder. Re-syncing the same report overwrites the same
 * folder, and an identical manifest short-circuits to `unchanged`.
 */
export async function writeGameTesterReport(zip: Buffer): Promise<GameTesterReportWriteResult> {
  const files = readGameTesterReportZip(zip)
  const manifest = reportManifest(files)
  const root = await ensureReportRoot()
  const target = path.join(root, gameTesterReportFolderName(manifest.reportId))
  const signature = manifestSignature(manifest)
  return withReportWrite(target, async () => {
    let existing: Awaited<ReturnType<typeof fs.lstat>> | null = null
    try { existing = await fs.lstat(target) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (existing) {
      if (existing.isSymbolicLink() || !existing.isDirectory()) throw new Error('Unsafe report folder')
      if (await readManifestSignature(target) === signature) {
        await refreshReportRootDocuments(root)
        return { path: target, reportId: manifest.reportId, unchanged: true }
      }
    }
    const staging = await fs.mkdtemp(path.join(root, '.staging-'))
    let backupDirectory: string | null = null
    let movedExisting = false
    let installed = false
    try {
      for (const [name, data] of files) {
        const destination = path.join(staging, name)
        await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 })
        await fs.writeFile(destination, data, { mode: 0o600, flag: 'wx' })
      }
      if (existing) {
        backupDirectory = await fs.mkdtemp(path.join(root, '.backup-'))
        await fs.rename(target, path.join(backupDirectory, 'report'))
        movedExisting = true
        // Read after moving so changes made while staging are preserved.
        const previousResult = await readPreviousResult(path.join(backupDirectory, 'report'))
        if (previousResult) await fs.writeFile(path.join(staging, GAME_TESTER_RESULT_FILE), previousResult, { mode: 0o600, flag: 'wx' })
      }
      await fs.rename(staging, target)
      installed = true
    } catch (error) {
      if (movedExisting && backupDirectory) {
        try {
          await fs.rename(path.join(backupDirectory, 'report'), target)
          movedExisting = false
        } catch {
          // Keep the original report in the backup directory for manual recovery.
          console.error('Could not restore game tester report from', path.join(backupDirectory, 'report'))
        }
      }
      throw error
    } finally {
      if (!installed) await removeOwnedTemporaryDirectory(staging)
      if (backupDirectory && (installed || !movedExisting)) {
        await removeOwnedTemporaryDirectory(backupDirectory)
      }
    }
    await refreshReportRootDocuments(root)
    return { path: target, reportId: manifest.reportId, unchanged: false }
  })
}

/** Every file inside a report folder must be listed in the manifest; only `result.json` may be added. */
async function assertReportFolderFiles(folder: string, allowed: Set<string>): Promise<void> {
  const walk = async (relative: string, depth: number): Promise<void> => {
    if (depth > MAX_FOLDER_DEPTH) throw new Error('Report folder is nested too deeply')
    const entries = await fs.readdir(path.join(folder, relative), { withFileTypes: true })
    for (const entry of entries) {
      const name = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) throw new Error('Report links are not allowed')
      if (entry.isDirectory()) { await walk(name, depth + 1); continue }
      if (!allowed.has(name)) throw new Error('Unexpected report files')
    }
  }
  await walk('', 0)
}

/** Load only directories created by the local exporter. Never follow links from the report. */
export async function loadGameTesterReportDirectory(directory: string, captureId?: string): Promise<{
  world: RennWorld; snapshot: GameTesterSnapshot; assets: Map<string, Blob>; captureId: string
  /** Empty asset map and a note where the bytes come from when the report embeds no assets. */
  warnings: string[]
}> {
  const root = await readVerifiedReportRoot()
  const requested = path.resolve(directory)
  const rootAlias = path.resolve(gameTesterReportRoot())
  const parent = path.dirname(requested)
  const folderName = path.basename(requested)
  if ((parent !== root && parent !== rootAlias) || !isGameTesterReportFolderName(folderName)) {
    throw new Error('Report must be an exported directory under the local report root')
  }
  const resolved = path.join(root, folderName)
  const dirStat = await fs.lstat(resolved)
  if (!dirStat.isDirectory() || dirStat.isSymbolicLink() || await fs.realpath(resolved) !== resolved) throw new Error('Unsafe report directory')
  const files = new Map<string, Buffer>()
  let total = 0
  const read = async (name: string): Promise<Buffer> => {
    if (!safePath(name)) throw new Error('Unsafe report file path')
    const file = path.join(resolved, name)
    if (await fs.realpath(file) !== file) throw new Error('Report links are not allowed')
    const stat = await fs.lstat(file)
    if (!stat.isFile() || stat.size > MAX_TOTAL_BYTES || total + stat.size > MAX_TOTAL_BYTES) throw new Error('Report exceeds size limits')
    const data = await fs.readFile(file)
    total += data.length
    files.set(name, data)
    return data
  }
  const manifest = parseJson(await read('manifest.json'), 'manifest')
  if (!isRecord(manifest) || !isRecord(manifest.files) || Object.keys(manifest.files).length > MAX_FILES - 1 ||
    typeof manifest.reportId !== 'string' || gameTesterReportFolderName(manifest.reportId) !== folderName) {
    throw new Error('Invalid report manifest')
  }
  for (const name of Object.keys(manifest.files)) {
    if (name === 'manifest.json') throw new Error('Invalid report manifest')
    await read(name)
  }
  // An agent may only add the read-back result; everything else must match the manifest.
  await assertReportFolderFiles(resolved, new Set([...Object.keys(manifest.files), 'manifest.json', GAME_TESTER_RESULT_FILE]))
  const { manifest: validated, selectedWorld: world, selectedSnapshot: snapshot, listing } = validateGameTesterReportData(files, captureId || null)
  const capture = captureId ? [...validated.captures, ...(validated.retests ?? [])].find(item => item.id === captureId) : validated.captures[0]
  if (!capture) throw new Error('Report capture not found')
  if (!world || !snapshot) throw new Error('Report capture data is missing')
  const assets = new Map<string, Blob>()
  let excluded = 0
  for (const asset of capture.assets) {
    if (asset.included === false) { excluded += 1; continue }
    const data = files.get(asset.path)
    if (!data) throw new Error(`Report asset data is missing (${asset.path})`)
    assets.set(asset.id, new Blob([new Uint8Array(data)], { type: asset.mimeType }))
  }
  const warnings: string[] = []
  if (excluded) {
    // A report without asset bytes is valid: the world source still holds them.
    const boundedListing = validated.assetManifestPath && files.get(validated.assetManifestPath)!.length <= MAX_INDEX_JSON_BYTES ? listing : undefined
    const source = isRecord(boundedListing) && typeof boundedListing.source === 'string' && boundedListing.source ? boundedListing.source : null
    warnings.push(`${excluded} asset file(s) are not part of this report; take them from the world source${source ? ` ${source}` : ''}`)
  }
  return { world, snapshot, assets, captureId: capture.id, warnings }
}

function parseResultEntry(raw: unknown, folder: string, fallbackReportId: string, fallbackUpdatedAt: string): GameTesterResultEntry | null {
  if (!isRecord(raw)) return null
  const status = raw.status
  if (typeof status !== 'string' || !RESULT_STATUSES.includes(status as GameTesterResultStatus)) return null
  const note = raw.note
  if (note !== undefined && (typeof note !== 'string' || note.length > MAX_RESULT_NOTE_LENGTH)) return null
  const commit = raw.commit
  if (commit !== undefined && (typeof commit !== 'string' || commit.length > MAX_RESULT_COMMIT_LENGTH)) return null
  const reportId = typeof raw.reportId === 'string' && raw.reportId.trim() && raw.reportId.length <= 1024
    ? raw.reportId : fallbackReportId
  if (!reportId) return null
  let updatedAt = fallbackUpdatedAt
  if (raw.updatedAt !== undefined) {
    if (typeof raw.updatedAt !== 'string' || !Number.isFinite(Date.parse(raw.updatedAt))) return null
    updatedAt = raw.updatedAt
  }
  return {
    reportId, status: status as GameTesterResultStatus, note: (note ?? '').trim(), commit: (commit ?? '').trim(),
    updatedAt, folder,
  }
}

/**
 * Read every `result.json` an agent left behind. Unknown files and malformed entries are skipped so
 * one bad folder cannot break the whole scan.
 */
export async function readGameTesterReportResults(): Promise<GameTesterResultEntry[]> {
  const root = await ensureReportRoot()
  const results: GameTesterResultEntry[] = []
  for (const name of await listReportFolderNames(root)) {
    const folder = path.join(root, name)
    const file = path.join(folder, GAME_TESTER_RESULT_FILE)
    let updatedAt = ''
    try {
      const stat = await fs.lstat(file)
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_RESULT_JSON_BYTES) continue
      updatedAt = stat.mtime.toISOString()
    } catch { continue }
    const raw = await readBoundedJson(file, MAX_RESULT_JSON_BYTES)
    const manifest = await readBoundedJson(path.join(folder, 'manifest.json'), MAX_INDEX_JSON_BYTES)
    const fallbackReportId = isRecord(manifest) && typeof manifest.reportId === 'string' ? manifest.reportId : ''
    const entry = parseResultEntry(raw, name, fallbackReportId, updatedAt)
    if (entry) results.push(entry)
  }
  return results.sort((a, b) => a.folder.localeCompare(b.folder))
}

function isLoopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

/**
 * One dev route: POST stores a report ZIP, GET reads back the `result.json` files.
 * Loopback and the dev token are always required; a browser-supplied Origin must stay same-origin.
 */
export async function handleGameTesterReportExport(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const respond = (status: number, body: unknown) => {
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(body))
  }
  try {
    if (!isLoopback(req.socket.remoteAddress)) throw new Error('Local same-origin access required')
    const origin = req.headers.origin
    const host = req.headers.host
    if (origin !== undefined) {
      if (!host) throw new Error('Local same-origin access required')
      const url = new URL(origin)
      if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.host !== host || url.origin !== origin) {
        throw new Error('Local same-origin access required')
      }
    } else if (req.method !== 'GET') {
      throw new Error('Local same-origin access required')
    }
    const token = req.headers['x-renn-mcp-dev-token']
    verifyMcpDevToken(typeof token === 'string' ? token : undefined, resolveMcpDevToken())
    if (req.method === 'GET') {
      respond(200, { results: await readGameTesterReportResults() })
      return
    }
    if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0]?.trim() !== 'application/zip') throw new Error('ZIP POST required')
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      if (size > MAX_REPORT_ZIP_BYTES) throw new Error('Report ZIP exceeds size limit')
      chunks.push(bytes)
    }
    respond(200, await writeGameTesterReport(Buffer.concat(chunks)))
  } catch (error) {
    respond(400, { error: error instanceof Error ? error.message : 'Report export failed' })
  }
}
