/**
 * Local development handoff for game tester reports. All paths originate under one project root.
 * Reports live in `<cwd>/test-results/game-tester-reports` (or `RENN_GAME_TESTER_REPORT_DIR`) so an
 * agent can read them repeatedly, fix them in bulk and record a `result.json` per report.
 */
import { createHash } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolveMcpDevToken, verifyMcpDevToken } from './logicVerificationMcpAuth'
import type { GameTesterSnapshot } from '@/gameTester/snapshot'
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
export const GAME_TESTER_ASSET_LISTING_FILE = 'assets.json'
export const GAME_TESTER_ASSET_LISTING_FORMAT = 'renn.game-tester-assets'
export const GAME_TESTER_REPORT_INDEX_FILE = 'index.md'
export const GAME_TESTER_REPORT_WORKFLOW_FILE = 'WORKFLOW.md'
const MAX_FOLDER_DEPTH = 8
const MAX_FOLDER_SLUG_LENGTH = 100

export type GameTesterResultStatus = 'readyForRetest' | 'resolved'
const RESULT_STATUSES: readonly GameTesterResultStatus[] = ['readyForRetest', 'resolved']

interface ManifestAsset {
  id: string; path: string; mimeType: string
  /** SHA-256 of the asset bytes. Older archives omit it; the path then carries the digest. */
  sha256?: string
  /** False marks an asset whose bytes stay in the world source. */
  included?: boolean
}
interface ManifestCapture {
  id: string; tick: number; capturedAt: string; worldHash: string
  worldPath: string; snapshotPath: string; cameraPath: string; diagnosticsPath: string
  hudPath?: string; screenshotPath?: string
  assets: ManifestAsset[]
}
interface Manifest {
  format: 'renn.game-tester-report'; version: 1; reportId: string
  reportPath: string; worldPath: string; diagnosticsPath: string
  files: Record<string, { bytes: number; sha256: string }>; captures: ManifestCapture[]
  /** Root listing of assets whose bytes are not part of the archive. */
  assetManifestPath?: 'assets.json'
  retests?: (ManifestCapture & { originalCaptureId: string; outcome: string; note: string; createdAt: string })[]
}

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
  let end = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50 && i + 22 + zip.readUInt16LE(i + 20) === zip.length) { end = i; break }
  }
  if (end < 0 || zip.readUInt16LE(end + 4) || zip.readUInt16LE(end + 6)) throw new Error('Invalid ZIP directory')
  const count = zip.readUInt16LE(end + 10)
  const directorySize = zip.readUInt32LE(end + 12)
  let cursor = zip.readUInt32LE(end + 16)
  const directoryStart = cursor
  if (count > MAX_FILES || cursor + directorySize !== end || zip.readUInt16LE(end + 8) !== count) throw new Error('Invalid ZIP directory size')
  const files = new Map<string, Buffer>()
  const seen = new Set<string>()
  const ranges: { start: number; end: number }[] = []
  let total = 0
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || zip.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Invalid ZIP entry')
    const flags = zip.readUInt16LE(cursor + 8), method = zip.readUInt16LE(cursor + 10)
    const compressed = zip.readUInt32LE(cursor + 20), size = zip.readUInt32LE(cursor + 24)
    const nameLength = zip.readUInt16LE(cursor + 28), extra = zip.readUInt16LE(cursor + 30), comment = zip.readUInt16LE(cursor + 32)
    const attributes = zip.readUInt32LE(cursor + 38), offset = zip.readUInt32LE(cursor + 42)
    if (cursor + 46 + nameLength + extra + comment > end || flags & 1 || ![0, 8].includes(method) ||
      ((attributes >>> 16) & 0xf000) === 0xa000) throw new Error('Unsupported ZIP entry')
    const name = zip.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')
    const directory = name.endsWith('/')
    const clean = directory ? name.slice(0, -1) : name
    if (!safePath(clean) || seen.has(name)) throw new Error('Unsafe or duplicate ZIP path')
    seen.add(name)
    total += size
    if (total > MAX_TOTAL_BYTES || (directory && size !== 0)) throw new Error('Report ZIP exceeds size limits')
    if (offset + 30 > directoryStart || zip.readUInt32LE(offset) !== 0x04034b50) throw new Error('Invalid ZIP local entry')
    const localNameLength = zip.readUInt16LE(offset + 26), localExtra = zip.readUInt16LE(offset + 28)
    const dataStart = offset + 30 + localNameLength + localExtra
    if (dataStart + compressed > directoryStart || zip.subarray(offset + 30, offset + 30 + localNameLength).toString('utf8') !== name ||
      zip.readUInt16LE(offset + 8) !== method) throw new Error('Mismatched ZIP entry')
    ranges.push({ start: offset, end: dataStart + compressed })
    if (!directory) {
      const data = zip.subarray(dataStart, dataStart + compressed)
      const decoded = method === 0 ? Buffer.from(data) : inflateRawSync(data, { maxOutputLength: Math.max(1, size) })
      if (decoded.length !== size) throw new Error('Invalid uncompressed ZIP size')
      files.set(name, decoded)
    }
    cursor += 46 + nameLength + extra + comment
  }
  if (cursor !== end) throw new Error('Invalid ZIP directory length')
  ranges.sort((a, b) => a.start - b.start)
  for (let i = 1; i < ranges.length; i++) if (ranges[i]!.start < ranges[i - 1]!.end) throw new Error('Overlapping ZIP entries')
  validateGameTesterReportFiles(files)
  return files
}

/** Validate every referenced file and its hash. Unlisted files are rejected. */
export function validateGameTesterReportFiles(files: Map<string, Buffer>): Manifest {
  const raw = parseJson(files.get('manifest.json'), 'manifest.json')
  if (!isRecord(raw) || raw.format !== 'renn.game-tester-report' || raw.version !== 1 ||
    typeof raw.reportId !== 'string' || !raw.reportId || raw.reportId.length > 1024 || raw.reportPath !== 'report.json' ||
    raw.worldPath !== 'world.json' || raw.diagnosticsPath !== 'diagnostics.json' || !isRecord(raw.files) || !Array.isArray(raw.captures) ||
    raw.captures.length < 1 || raw.captures.length > 100) throw new Error('Invalid report manifest')
  const manifest = raw as unknown as Manifest
  const entries = Object.entries(manifest.files)
  if (entries.length + 1 !== files.size || entries.length > MAX_FILES - 1) throw new Error('Unexpected report files')
  for (const [name, info] of entries) {
    if (!safePath(name) || name === 'manifest.json' || !isRecord(info) || !Number.isSafeInteger(info.bytes) ||
      typeof info.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(info.sha256)) throw new Error('Invalid file manifest entry')
    const data = files.get(name)
    if (!data || data.length !== info.bytes || sha256(data) !== info.sha256) throw new Error(`Report file hash mismatch: ${name}`)
  }
  const requireFile = (name: unknown): string => {
    if (!safePath(name) || !files.has(name) || name === 'manifest.json') throw new Error('Invalid report file reference')
    return name
  }
  parseJson(files.get(requireFile(manifest.reportPath)), 'report')
  parseJson(files.get(requireFile(manifest.worldPath)), 'world')
  parseJson(files.get(requireFile(manifest.diagnosticsPath)), 'diagnostics')
  const expected = new Set(['README.md', 'report.json', 'world.json', 'diagnostics.json'])
  if (manifest.assetManifestPath !== undefined) {
    if (manifest.assetManifestPath !== GAME_TESTER_ASSET_LISTING_FILE) throw new Error('Invalid report manifest')
    expected.add(GAME_TESTER_ASSET_LISTING_FILE)
  }
  const ids = new Set<string>()
  /** Assets the archive only names; their bytes must be taken from the world source. */
  const excluded: { id: string; sha256: string }[] = []
  const validateCapture = (capture: ManifestCapture, folder: string, first: boolean) => {
    if (!isRecord(capture) || typeof capture.id !== 'string' || !Number.isSafeInteger(capture.tick) || capture.tick < 0 ||
      !capture.id || ids.has(capture.id) || !Number.isFinite(Date.parse(capture.capturedAt)) ||
      typeof capture.worldHash !== 'string' || !/^fnv1a32:[0-9a-f]{8}$/.test(capture.worldHash) ||
      !/^(?:world\.json|worlds\/\d{3}\.json)$/.test(capture.worldPath) || (first && capture.worldPath !== 'world.json') ||
      capture.snapshotPath !== `${folder}/snapshot.json` || capture.cameraPath !== `${folder}/camera.json` ||
      capture.diagnosticsPath !== `${folder}/diagnostics.json` || (capture.hudPath !== undefined && capture.hudPath !== `${folder}/hud.json`) ||
      (capture.screenshotPath !== undefined && capture.screenshotPath !== `${folder}/screenshot.png`) || !Array.isArray(capture.assets)) throw new Error('Invalid report capture')
    ids.add(capture.id)
    for (const name of [capture.worldPath, capture.snapshotPath, capture.cameraPath, capture.diagnosticsPath]) {
      expected.add(name)
      parseJson(files.get(requireFile(name)), 'capture JSON')
    }
    if (capture.hudPath) { expected.add(capture.hudPath); requireFile(capture.hudPath) }
    if (capture.screenshotPath) { expected.add(capture.screenshotPath); requireFile(capture.screenshotPath) }
    const assetIds = new Set<string>()
    for (const asset of capture.assets) {
      if (!isRecord(asset) || typeof asset.id !== 'string' || !asset.id || assetIds.has(asset.id) ||
        typeof asset.mimeType !== 'string' || !/^[\x20-\x7e]{0,255}$/.test(asset.mimeType) ||
        typeof asset.path !== 'string' || !/^assets\/[a-f0-9]{64}\.bin$/.test(asset.path) ||
        (asset.included !== undefined && typeof asset.included !== 'boolean')) throw new Error('Invalid asset reference')
      const digest = typeof asset.sha256 === 'string' ? asset.sha256 : asset.path.slice(7, -4)
      if (!/^[a-f0-9]{64}$/.test(digest) || digest !== asset.path.slice(7, -4)) throw new Error('Invalid asset hash')
      assetIds.add(asset.id)
      // An excluded asset must not carry a file; an included one must, with matching bytes.
      if (asset.included === false) {
        if (files.has(asset.path) || manifest.files[asset.path]) throw new Error('Excluded asset bytes are present')
        excluded.push({ id: asset.id, sha256: digest })
        continue
      }
      if (!files.has(asset.path)) throw new Error(`Missing asset bytes: ${asset.path}`)
      expected.add(asset.path)
      requireFile(asset.path)
      if (manifest.files[asset.path]?.sha256 !== digest) throw new Error('Invalid asset reference')
    }
  }
  for (const [index, capture] of manifest.captures.entries()) validateCapture(capture, `captures/${String(index + 1).padStart(3, '0')}`, index === 0)
  if (manifest.retests !== undefined) {
    if (!Array.isArray(manifest.retests) || manifest.retests.length > 100) throw new Error('Invalid retest list')
    const originals = new Set(manifest.captures.map(capture => capture.id))
    for (const [index, retest] of manifest.retests.entries()) {
      if (!isRecord(retest) || typeof retest.originalCaptureId !== 'string' || !originals.has(retest.originalCaptureId) ||
        !['fixed', 'stillPresent', 'notReproducible'].includes(retest.outcome) || typeof retest.note !== 'string' ||
        !retest.note.trim() || retest.note.length > 10000 || !Number.isFinite(Date.parse(retest.createdAt))) throw new Error('Invalid retest result')
      validateCapture(retest, `retests/${String(index + 1).padStart(3, '0')}`, false)
    }
  }
  if (manifest.assetManifestPath === GAME_TESTER_ASSET_LISTING_FILE) {
    validateAssetListing(parseJson(files.get(requireFile(GAME_TESTER_ASSET_LISTING_FILE)), 'asset list'), manifest, excluded)
  }
  if (entries.length !== expected.size || entries.some(([name]) => !expected.has(name))) throw new Error('Unexpected report files')
  return manifest
}

/**
 * `assets.json` names the assets whose bytes stay in the world source. Every excluded asset of the
 * manifest must appear there with the same digest, so a reader can reconstruct the file list.
 */
function validateAssetListing(raw: unknown, manifest: Manifest, excluded: { id: string; sha256: string }[]): void {
  if (!isRecord(raw) || raw.format !== GAME_TESTER_ASSET_LISTING_FORMAT || raw.version !== 1 ||
    raw.reportId !== manifest.reportId || !Array.isArray(raw.assets) || raw.assets.length > MAX_FILES) {
    throw new Error('Invalid asset list')
  }
  const listed = new Set<string>()
  for (const entry of raw.assets) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id || typeof entry.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(entry.sha256) || typeof entry.path !== 'string' ||
      !/^assets\/[a-f0-9]{64}\.bin$/.test(entry.path) || entry.path.slice(7, -4) !== entry.sha256 ||
      typeof entry.mimeType !== 'string') throw new Error('Invalid asset list entry')
    listed.add(`${entry.id} ${entry.sha256}`)
  }
  for (const asset of excluded) {
    if (!listed.has(`${asset.id} ${asset.sha256}`)) throw new Error(`Asset ${asset.id} is missing from the asset list`)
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
  let existing: Awaited<ReturnType<typeof fs.lstat>> | null = null
  try { existing = await fs.lstat(target) } catch { existing = null }
  // A previously recorded agent answer belongs to the same report and survives a re-sync.
  let previousResult: Buffer | null = null
  if (existing) {
    if (existing.isSymbolicLink() || !existing.isDirectory()) throw new Error('Unsafe report folder')
    if (await readManifestSignature(target) === signature) {
      await refreshReportRootDocuments(root)
      return { path: target, reportId: manifest.reportId, unchanged: true }
    }
    previousResult = await readSmallFile(path.join(target, GAME_TESTER_RESULT_FILE), MAX_RESULT_JSON_BYTES)
    await fs.rm(target, { recursive: true, force: true })
  }
  const staging = await fs.mkdtemp(path.join(root, '.staging-'))
  try {
    for (const [name, data] of files) {
      const destination = path.join(staging, name)
      await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 })
      await fs.writeFile(destination, data, { mode: 0o600, flag: 'wx' })
    }
    if (previousResult) await fs.writeFile(path.join(staging, GAME_TESTER_RESULT_FILE), previousResult, { mode: 0o600, flag: 'wx' })
    await fs.rename(staging, target)
  } catch (error) {
    await fs.rm(staging, { recursive: true, force: true })
    throw error
  }
  await refreshReportRootDocuments(root)
  return { path: target, reportId: manifest.reportId, unchanged: false }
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
  const validated = validateGameTesterReportFiles(files)
  const capture = captureId ? [...validated.captures, ...(validated.retests ?? [])].find(item => item.id === captureId) : validated.captures[0]
  if (!capture) throw new Error('Report capture not found')
  const world = parseJson(files.get(capture.worldPath), 'world') as RennWorld
  const snapshot = parseJson(files.get(capture.snapshotPath), 'snapshot') as GameTesterSnapshot
  if (!isRecord(snapshot) || snapshot.version !== 1 || !isRecord(snapshot.simulation) ||
    snapshot.worldHash !== capture.worldHash || snapshot.simulation.tick !== capture.tick) throw new Error('Invalid report snapshot')
  const camera = parseJson(files.get(capture.cameraPath), 'camera')
  if (JSON.stringify(camera) !== JSON.stringify(snapshot.camera)) throw new Error('Report camera differs from snapshot')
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
    const listing = validated.assetManifestPath
      ? await readBoundedJson(path.join(resolved, validated.assetManifestPath), MAX_INDEX_JSON_BYTES) : undefined
    const source = isRecord(listing) && typeof listing.source === 'string' && listing.source ? listing.source : null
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
