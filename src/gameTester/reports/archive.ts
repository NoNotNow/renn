import type JSZip from 'jszip'
import type { RennWorld } from '@/types/world'
import { validateWorldDocument } from '@/schema/validate'
import { GAME_TESTER_SNAPSHOT_VERSION, gameTesterWorldHash, type GameTesterSnapshot } from '../snapshot'
import { gameTesterReportStore } from './store'
import type { GameTesterReport, GameTesterReportCapture, GameTesterReportDiagnostics, GameTesterReportFields, GameTesterReportStatus, GameTesterReportRetest, GameTesterRetestOutcome } from './types'

export const GAME_TESTER_REPORT_ARCHIVE_FORMAT = 'renn.game-tester-report'
export const GAME_TESTER_REPORT_ARCHIVE_VERSION = 1
/** Root file that names the referenced assets when their bytes stay in the world source. */
export const GAME_TESTER_REPORT_ASSET_MANIFEST = 'assets.json'
export const GAME_TESTER_REPORT_ASSET_MANIFEST_FORMAT = 'renn.game-tester-assets'
export const GAME_TESTER_REPORT_ASSET_MANIFEST_VERSION = 1

const MIB = 1024 * 1024
const MAX_ARCHIVE_BYTES = 1024 * MIB
const MAX_FILE_BYTES = 512 * MIB
const MAX_JSON_BYTES = 64 * MIB
const MAX_FILES = 4096
const MAX_CAPTURES = 100
const SHA256_PATTERN = /^[a-f0-9]{64}$/
const WORLD_PATH_PATTERN = /^(?:world\.json|worlds\/\d{3}\.json)$/
const ASSET_PATH_PATTERN = /^assets\/([a-f0-9]{64})\.bin$/
const STATUSES = new Set<GameTesterReportStatus>(['draft', 'open', 'handedOff', 'readyForRetest', 'resolved'])

export interface GameTesterReportArchiveAsset {
  id: string
  /** SHA-256 of the asset bytes; also the file name of `path`. */
  sha256: string
  path: string
  mimeType: string
  /** False when the archive only names the asset and its bytes stay in the world source. */
  included: boolean
}

/** Root-level listing written when asset bytes are not embedded. */
export interface GameTesterReportArchiveAssets {
  format: typeof GAME_TESTER_REPORT_ASSET_MANIFEST_FORMAT
  version: typeof GAME_TESTER_REPORT_ASSET_MANIFEST_VERSION
  reportId: string
  worldId: string | null
  /** Where to take the bytes from: `example:<id>`, `project:<id>` or null when unknown. */
  source: string | null
  assets: { id: string; sha256: string; mimeType: string; path: string }[]
}

export interface GameTesterReportArchiveOptions {
  /** Embed every referenced asset. Off by default so a report stays small. */
  includeAssets?: boolean
}

export interface GameTesterReportArchiveCapture {
  id: string
  tick: number
  capturedAt: string
  worldHash: string
  worldPath: string
  snapshotPath: string
  cameraPath: string
  diagnosticsPath: string
  screenshotPath?: string
  hudPath?: string
  assets: GameTesterReportArchiveAsset[]
}

export interface GameTesterReportArchiveManifest {
  format: typeof GAME_TESTER_REPORT_ARCHIVE_FORMAT
  version: typeof GAME_TESTER_REPORT_ARCHIVE_VERSION
  reportId: string
  reportPath: 'report.json'
  worldPath: 'world.json'
  diagnosticsPath: 'diagnostics.json'
  /** SHA-256 digests of the exact bytes stored under each path; manifest.json is excluded. */
  files: Record<string, { bytes: number; sha256: string }>
  /** Present when the asset bytes are not embedded and listed in `assets.json` instead. */
  assetManifestPath?: typeof GAME_TESTER_REPORT_ASSET_MANIFEST
  captures: GameTesterReportArchiveCapture[]
  retests?: GameTesterReportArchiveRetest[]
}

export interface GameTesterReportArchiveRetest extends GameTesterReportArchiveCapture {
  originalCaptureId: string
  outcome: GameTesterRetestOutcome
  note: string
  createdAt: string
}

export interface ReadGameTesterReportArchive {
  report: GameTesterReport
  fields: GameTesterReportFields
  status: GameTesterReportStatus
  captures: GameTesterReportCapture[]
  retests: GameTesterReportRetest[]
}

function invalid(message: string): never {
  throw new Error(`Invalid Game Tester report archive: ${message}`)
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

async function sha256(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Report archive verification requires HTTPS or localhost.')
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), value => value.toString(16).padStart(2, '0')).join('')
}

function jsonBytes(data: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(data, null, 2))
}

function captureFolder(index: number): string {
  return `captures/${String(index + 1).padStart(3, '0')}`
}

function readme(report: GameTesterReport, captures: GameTesterReportCapture[], retests: GameTesterReportRetest[], assetsEmbedded: boolean): string {
  const statuses: Record<GameTesterReportStatus, string> = {
    draft: 'Entwurf', open: 'Offen', handedOff: 'Übergeben', readyForRetest: 'Bereit zum Nachtesten', resolved: 'Erledigt',
  }
  const sections: string[] = [
    '# Renn Game Tester – Fehlerbericht',
    `Berichts-ID: ${report.id}\nStatus: ${statuses[report.status]}\nTyp: ${report.type === 'bug' ? 'Fehler' : 'Verbesserung'}\nErstellt: ${report.createdAt}`,
    `## Titel\n\n${report.title || 'Bericht ohne Titel'}`,
    `## Beschreibung\n\n${report.description || 'Keine Beschreibung angegeben.'}`,
    `## Erwartetes Verhalten\n\n${report.expected || 'Nicht angegeben.'}`,
    `## Beobachtetes Verhalten\n\n${report.actual || 'Nicht angegeben.'}`,
    `## Schritte zur Reproduktion\n\n${report.steps || 'Nicht angegeben.'}`,
    '## Aufnahme laden\n\nIn manifest.json findest du für jede nummerierte Aufnahme die ursprüngliche Welt, ihren Snapshot und die Zuordnung der Asset-IDs zu den jeweiligen Dateien. Die erste Welt liegt in world.json. Weitere Aufnahmen können auf andere Weltdokumente verweisen. Lade die gewünschte Welt und den Snapshot mit dem authentifizierten Headless-MCP-Tool load_game_tester_snapshot. Übergebe bei Bedarf die zugehörigen Assets mit ihren IDs und MIME-Typen als Base64-Daten. Kameraparameter und Screenshots liegen im jeweiligen Aufnahmeordner. Verwende nach Möglichkeit denselben Build. Das Werkzeug meldet Einschränkungen beim Wiederherstellen des Zustands.',
    assetsEmbedded
      ? '## Assets\n\nAlle referenzierten Assets liegen als Datei unter assets/ im Archiv; manifest.json nennt je Aufnahme ID, MIME-Typ und Pfad.'
      : `## Assets\n\nDieses Archiv enthält keine Asset-Dateien. assets.json nennt je Asset ID, SHA-256, MIME-Typ, Pfad und die Quelle${assetSource(report) ? ` (${assetSource(report)})` : ''}. Nimm die Bytes aus dieser Weltquelle; manifest.json markiert sie mit included: false.`,
    '## Einschränkungen der Aufnahmen',
  ]
  captures.forEach((capture, index) => {
    const { snapshot } = capture.payload
    sections.push(`- ${captureFolder(index)} (Tick ${capture.tick}, Zeit ${snapshot.simulation.time}s, Build ${snapshot.buildId ?? 'unbekannt'}): ${capture.screenshot ? 'Screenshot enthalten.' : 'Screenshot nicht verfügbar.'} ${snapshot.diagnostics.unsupported.join(' ')}`.trim())
  })
  if (retests.length) {
    sections.push('## Nachtests')
    retests.forEach((retest, index) => sections.push(`- retests/${String(index + 1).padStart(3, '0')} · ${retest.outcome} · ${retest.createdAt} · ${retest.note}`))
  }
  return `${sections.join('\n\n')}\n`
}

function assertPng(bytes: Uint8Array): void {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  if (bytes.length < 24 || signature.some((byte, i) => bytes[i] !== byte) ||
    String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR') invalid('screenshot is not a PNG image')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (!width || !height || width > 32768 || height > 32768 || width * height > 128 * 1024 * 1024) invalid('screenshot dimensions exceed limit')
}

/** Where the referenced assets of a report come from: `example:<id>`, `project:<id>` or unknown. */
function assetSource(report: GameTesterReport): string | null {
  const worldId = report.worldId
  return typeof worldId === 'string' && /^(?:example|project):/.test(worldId) ? worldId : null
}

// A Blob is immutable, so its digest is stable. Repeated exports then hash each asset once.
const shaByBlob = new WeakMap<Blob, Promise<string>>()

function blobSha256(blob: Blob): Promise<string> {
  const cached = shaByBlob.get(blob)
  if (cached) return cached
  const hash = blobBytes(blob).then(bytes => sha256(new Uint8Array(bytes))).catch(error => { shaByBlob.delete(blob); throw error })
  shaByBlob.set(blob, hash)
  return hash
}

/**
 * Build one report archive; ZIP paths are generated rather than derived from user input.
 * Asset bytes are opt-in: by default the manifest and `assets.json` only name them, which keeps
 * a report of a large world small enough to send in a second.
 */
export async function buildGameTesterReportArchive(
  report: GameTesterReport, captures: GameTesterReportCapture[], retests: GameTesterReportRetest[] = [],
  options: GameTesterReportArchiveOptions = {},
): Promise<{ blob: Blob; filename: string }> {
  if (!captures.length || captures.length > MAX_CAPTURES || captures.length !== report.captureIds.length || retests.length > MAX_CAPTURES) invalid('capture count differs from report')
  const includeAssets = options.includeAssets === true
  const { default: Zip } = await import('jszip')
  const zip = new Zip()
  const manifest: GameTesterReportArchiveManifest = {
    format: GAME_TESTER_REPORT_ARCHIVE_FORMAT, version: GAME_TESTER_REPORT_ARCHIVE_VERSION,
    reportId: report.id, reportPath: 'report.json', worldPath: 'world.json', diagnosticsPath: 'diagnostics.json',
    files: {}, captures: [],
  }
  let total = 0
  const addFile = async (path: string, bytes: Uint8Array, hash?: string): Promise<void> => {
    if (manifest.files[path]) invalid(`duplicate archive path ${path}`)
    const json = path.endsWith('.json') || path.endsWith('.md')
    if (bytes.length > (json ? MAX_JSON_BYTES : MAX_FILE_BYTES) || total + bytes.length > MAX_ARCHIVE_BYTES || Object.keys(manifest.files).length >= MAX_FILES - 1) invalid('report archive exceeds size limit')
    total += bytes.length
    manifest.files[path] = { bytes: bytes.length, sha256: hash ?? await sha256(bytes) }
    zip.file(path, bytes, { createFolders: false, compression: json ? 'DEFLATE' : 'STORE' })
  }
  const addJson = (path: string, value: unknown) => addFile(path, jsonBytes(value))
  const worldPathsByHash = new Map<string, string>()
  // Assets are listed once per id and digest, so `assets.json` names every referenced file.
  const assetIndex = new Map<string, GameTesterReportArchiveAssets['assets'][number]>()
  await addFile('README.md', new TextEncoder().encode(readme(report, captures, retests, includeAssets)))
  await addJson('report.json', report)
  await addJson('diagnostics.json', captures[0]!.diagnostics)
  const writeAsset = async (id: string, blob: Blob): Promise<GameTesterReportArchiveAsset> => {
    if (blob.size > MAX_FILE_BYTES) invalid('asset exceeds size limit')
    const hash = await blobSha256(blob)
    const assetPath = `assets/${hash}.bin`
    if (includeAssets) {
      if (!manifest.files[assetPath]) await addFile(assetPath, new Uint8Array(await blobBytes(blob)), hash)
    } else {
      const key = `${id}\u0000${hash}`
      if (!assetIndex.has(key)) assetIndex.set(key, { id, sha256: hash, mimeType: blob.type, path: assetPath })
    }
    return { id, sha256: hash, path: assetPath, mimeType: blob.type, included: includeAssets }
  }
  const writeCapture = async (capture: GameTesterReportCapture, index: number, folder: string): Promise<GameTesterReportArchiveCapture> => {
    const { world, snapshot, assets } = capture.payload
    if (capture.reportId !== report.id || snapshot.version !== GAME_TESTER_SNAPSHOT_VERSION ||
      snapshot.worldHash !== gameTesterWorldHash(world) || snapshot.simulation.tick !== capture.tick || snapshot.capturedAt !== capture.capturedAt) invalid('capture metadata differs from snapshot or report')
    const worldBytes = jsonBytes(world)
    const worldSha = await sha256(worldBytes)
    let worldPath = worldPathsByHash.get(worldSha)
    if (!worldPath) {
      worldPath = index === 0 ? 'world.json' : `worlds/${String(index + 1).padStart(3, '0')}.json`
      await addFile(worldPath, worldBytes, worldSha)
      worldPathsByHash.set(worldSha, worldPath)
    }
    const entry: GameTesterReportArchiveCapture = {
      id: capture.id, tick: capture.tick, capturedAt: capture.capturedAt, worldHash: snapshot.worldHash, worldPath,
      snapshotPath: `${folder}/snapshot.json`, cameraPath: `${folder}/camera.json`, diagnosticsPath: `${folder}/diagnostics.json`, assets: [],
    }
    await addJson(entry.snapshotPath, snapshot)
    await addJson(entry.cameraPath, snapshot.camera)
    await addJson(entry.diagnosticsPath, capture.diagnostics)
    if (capture.hud !== undefined) {
      entry.hudPath = `${folder}/hud.json`
      await addJson(entry.hudPath, capture.hud)
    }
    if (capture.screenshot) {
      if (capture.screenshot.size > MAX_FILE_BYTES) invalid('screenshot exceeds size limit')
      const bytes = new Uint8Array(await blobBytes(capture.screenshot))
      assertPng(bytes)
      entry.screenshotPath = `${folder}/screenshot.png`
      await addFile(entry.screenshotPath, bytes)
    }
    for (const [id, blob] of assets) entry.assets.push(await writeAsset(id, blob))
    return entry
  }
  for (const [index, capture] of captures.entries()) {
    if (capture.id !== report.captureIds[index]) invalid('capture ID differs from report')
    manifest.captures.push(await writeCapture(capture, index, captureFolder(index)))
  }
  if (retests.length) {
    manifest.retests = []
    for (const [index, retest] of retests.entries()) {
      if (!report.captureIds.includes(retest.originalCaptureId)) invalid('retest references an unknown capture')
      const folder = `retests/${String(index + 1).padStart(3, '0')}`
      const entry = await writeCapture(retest, captures.length + index, folder)
      manifest.retests.push({ ...entry, originalCaptureId: retest.originalCaptureId, outcome: retest.outcome, note: retest.note, createdAt: retest.createdAt })
    }
  }
  if (!includeAssets) {
    manifest.assetManifestPath = GAME_TESTER_REPORT_ASSET_MANIFEST
    const listing: GameTesterReportArchiveAssets = {
      format: GAME_TESTER_REPORT_ASSET_MANIFEST_FORMAT, version: GAME_TESTER_REPORT_ASSET_MANIFEST_VERSION,
      reportId: report.id, worldId: report.worldId ?? null, source: assetSource(report),
      assets: [...assetIndex.values()].sort((a, b) => a.path.localeCompare(b.path) || a.id.localeCompare(b.id)),
    }
    await addJson(GAME_TESTER_REPORT_ASSET_MANIFEST, listing)
  }
  const manifestBytes = jsonBytes(manifest)
  if (manifestBytes.length > MAX_JSON_BYTES || total + manifestBytes.length > MAX_ARCHIVE_BYTES) invalid('manifest exceeds size limit')
  zip.file('manifest.json', manifestBytes, { createFolders: false, compression: 'DEFLATE' })
  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' })
  if (blob.size > MAX_ARCHIVE_BYTES) invalid('compressed archive exceeds size limit')
  const safeId = report.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100)
  return { blob, filename: `game-tester-report-${safeId || 'export'}.zip` }
}

export async function exportGameTesterReport(reportId: string, options: GameTesterReportArchiveOptions = {}): Promise<{ blob: Blob; filename: string }> {
  const { report, captures } = await gameTesterReportStore.load(reportId)
  const retests = await gameTesterReportStore.loadRetests(reportId)
  return buildGameTesterReportArchive(report, captures, retests, options)
}

function safePath(path: unknown): path is string {
  return typeof path === 'string' && path.length <= 240 && /^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*\/?$/.test(path) &&
    !path.split('/').some(part => part === '.' || part === '..')
}

/** Check the ZIP directory before invoking JSZip so duplicates, unsafe original names,
 * unsupported ZIP64/multidisk archives and excessive declared sizes are rejected up front. */
export function inspectGameTesterZip(bytes: Uint8Array): Map<string, number> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let eocd = -1
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) { eocd = offset; break }
  }
  if (eocd < 0) invalid('ZIP directory is missing')
  const count = view.getUint16(eocd + 10, true)
  const centralSize = view.getUint32(eocd + 12, true)
  const centralOffset = view.getUint32(eocd + 16, true)
  if (count > MAX_FILES || centralOffset + centralSize !== eocd || view.getUint16(eocd + 4, true) !== 0 ||
    view.getUint16(eocd + 6, true) !== 0 || view.getUint16(eocd + 8, true) !== count) invalid('unsupported or oversized ZIP directory')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const entries = new Map<string, number>()
  const seen = new Set<string>()
  const localRanges: { start: number; end: number }[] = []
  let offset = centralOffset
  let total = 0
  for (let i = 0; i < count; i++) {
    if (offset + 46 > eocd || view.getUint32(offset, true) !== 0x02014b50) invalid('corrupt ZIP directory entry')
    const flags = view.getUint16(offset + 8, true)
    const method = view.getUint16(offset + 10, true)
    const compressed = view.getUint32(offset + 20, true)
    const size = view.getUint32(offset + 24, true)
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const next = offset + 46 + nameLength + extraLength + commentLength
    if (next > eocd || flags & 1 || (method !== 0 && method !== 8) || size > MAX_FILE_BYTES || view.getUint16(offset + 34, true) !== 0) invalid('unsupported ZIP entry or size')
    const path = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength))
    if (!safePath(path) || seen.has(path)) invalid(`unsafe or duplicate ZIP path ${path}`)
    seen.add(path)
    const dir = path.endsWith('/')
    // Reject links/special Unix files and nonempty directories. Local extraction must
    // never materialize them, even though browser ZIP reading has no filesystem target.
    const unixType = (view.getUint32(offset + 38, true) >>> 16) & 0xf000
    if ((unixType !== 0 && unixType !== 0x8000 && !(dir && unixType === 0x4000)) || (dir && size !== 0)) invalid('unsupported ZIP file type')
    if (localOffset + 30 > centralOffset || view.getUint32(localOffset, true) !== 0x04034b50) invalid('bad local ZIP header')
    const localNameLength = view.getUint16(localOffset + 26, true)
    const localExtraLength = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    if (dataStart + compressed > centralOffset || decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength)) !== path) invalid('local ZIP entry disagrees with directory')
    localRanges.push({ start: localOffset, end: dataStart + compressed })
    total += size
    if (total > MAX_ARCHIVE_BYTES) invalid('uncompressed report exceeds size limit')
    if (!dir) entries.set(path, size)
    offset = next
  }
  if (offset !== eocd) invalid('ZIP directory length mismatch')
  localRanges.sort((a, b) => a.start - b.start)
  for (let i = 1; i < localRanges.length; i++) if (localRanges[i]!.start < localRanges[i - 1]!.end) invalid('overlapping ZIP entries')
  return entries
}

/** JSZip exposes internalStream at runtime. Use its bounded chunk reader instead of async(),
 * which accumulates an entire entry before the caller can reject an inflated size. */
export function readGameTesterZipEntry(zip: JSZip, path: string, bytes: number): Promise<Uint8Array> {
  const file = zip.file(path)
  if (!file || file.dir || (file.unsafeOriginalName && file.unsafeOriginalName !== path)) invalid(`missing or unsafe file ${path}`)
  const stream = (file as JSZip.JSZipObject & { internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array> }).internalStream('uint8array')
  return new Promise((resolve, reject) => {
    const result = new Uint8Array(bytes)
    let written = 0
    stream.on('data', chunk => {
      if (written + chunk.length > result.length) {
        stream.pause()
        reject(new Error(`Invalid Game Tester report archive: inflated size differs for ${path}`))
        return
      }
      result.set(chunk, written)
      written += chunk.length
    }).on('error', reject).on('end', () => {
      if (written !== result.length) reject(new Error(`Invalid Game Tester report archive: size differs for ${path}`))
      else resolve(result)
    }).resume()
  })
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function nonempty(value: unknown): value is string { return typeof value === 'string' && value.length > 0 && value.length <= 1024 }
function timestamp(value: unknown): value is string { return typeof value === 'string' && Number.isFinite(Date.parse(value)) }
function tick(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 }
function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value) }
function vector(value: unknown, length: number): value is number[] { return Array.isArray(value) && value.length === length && value.every(finite) }
function nullableString(value: unknown): boolean { return value === null || typeof value === 'string' }
function parseJson(bytes: Uint8Array, path: string): unknown {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch { return invalid(`malformed JSON in ${path}`) }
}

function validateManifest(value: unknown, entries: Map<string, number>): GameTesterReportArchiveManifest {
  if (!object(value) || value.format !== GAME_TESTER_REPORT_ARCHIVE_FORMAT || value.version !== GAME_TESTER_REPORT_ARCHIVE_VERSION ||
    !nonempty(value.reportId) || value.reportPath !== 'report.json' || value.worldPath !== 'world.json' || value.diagnosticsPath !== 'diagnostics.json' ||
    !object(value.files) || !Array.isArray(value.captures) || !value.captures.length || value.captures.length > MAX_CAPTURES ||
    (value.assetManifestPath !== undefined && value.assetManifestPath !== GAME_TESTER_REPORT_ASSET_MANIFEST)) invalid('unsupported manifest format or version')
  const expected = new Set(['README.md', 'report.json', 'world.json', 'diagnostics.json'])
  if (value.assetManifestPath === GAME_TESTER_REPORT_ASSET_MANIFEST) expected.add(GAME_TESTER_REPORT_ASSET_MANIFEST)
  const ids = new Set<string>()
  const validateCapture = (capture: unknown, folder: string, first: boolean) => {
    if (!object(capture) || !nonempty(capture.id) || ids.has(capture.id) || !tick(capture.tick) || !timestamp(capture.capturedAt) ||
      typeof capture.worldHash !== 'string' || !/^fnv1a32:[0-9a-f]{8}$/.test(capture.worldHash) || typeof capture.worldPath !== 'string' ||
      !WORLD_PATH_PATTERN.test(capture.worldPath) || (first && capture.worldPath !== 'world.json') || capture.snapshotPath !== `${folder}/snapshot.json` ||
      capture.cameraPath !== `${folder}/camera.json` || capture.diagnosticsPath !== `${folder}/diagnostics.json` ||
      (capture.screenshotPath !== undefined && capture.screenshotPath !== `${folder}/screenshot.png`) ||
      (capture.hudPath !== undefined && capture.hudPath !== `${folder}/hud.json`) || !Array.isArray(capture.assets)) invalid('invalid capture manifest')
    ids.add(capture.id)
    for (const path of [capture.worldPath, capture.snapshotPath, capture.cameraPath, capture.diagnosticsPath, capture.screenshotPath, capture.hudPath]) if (typeof path === 'string') expected.add(path)
    const assetIds = new Set<string>()
    for (const asset of capture.assets) {
      if (!object(asset) || !nonempty(asset.id) || assetIds.has(asset.id) || typeof asset.path !== 'string' || !ASSET_PATH_PATTERN.test(asset.path) ||
        typeof asset.mimeType !== 'string' || !/^[\x20-\x7e]{0,255}$/.test(asset.mimeType) ||
        (asset.included !== undefined && typeof asset.included !== 'boolean')) invalid('invalid asset manifest')
      // Archives written before assets became opt-in carry no digest of their own; the path is the digest.
      const assetSha = typeof asset.sha256 === 'string' ? asset.sha256 : asset.path.slice(7, -4)
      if (!SHA256_PATTERN.test(assetSha) || assetSha !== asset.path.slice(7, -4)) invalid(`invalid asset hash for ${asset.path}`)
      assetIds.add(asset.id)
      // An excluded asset must not ship bytes, and an included one must.
      if (asset.included !== false) expected.add(asset.path)
    }
  }
  for (const [index, capture] of value.captures.entries()) validateCapture(capture, captureFolder(index), index === 0)
  if (value.retests !== undefined) {
    if (!Array.isArray(value.retests) || value.retests.length > MAX_CAPTURES) invalid('invalid retest list')
    const originalIds = new Set(value.captures.map(capture => capture.id))
    for (const [index, retest] of value.retests.entries()) {
      if (!object(retest) || typeof retest.originalCaptureId !== 'string' || !originalIds.has(retest.originalCaptureId) ||
        !['fixed', 'stillPresent', 'notReproducible'].includes(String(retest.outcome)) || typeof retest.note !== 'string' ||
        !retest.note.trim() || retest.note.length > 10000 || !timestamp(retest.createdAt)) invalid('invalid retest result')
      validateCapture(retest, `retests/${String(index + 1).padStart(3, '0')}`, false)
    }
  }
  const files = Object.entries(value.files)
  if (files.length !== expected.size || entries.size !== expected.size + 1 || !entries.has('manifest.json')) invalid('archive file list differs from manifest')
  for (const [path, metadata] of files) {
    if (!safePath(path) || !expected.delete(path) || !object(metadata) || !tick(metadata.bytes) || metadata.bytes !== entries.get(path) ||
      typeof metadata.sha256 !== 'string' || !SHA256_PATTERN.test(metadata.sha256) ||
      ((path.endsWith('.json') || path.endsWith('.md')) && metadata.bytes > MAX_JSON_BYTES)) invalid(`invalid file manifest for ${path}`)
    const asset = ASSET_PATH_PATTERN.exec(path)
    if (asset && asset[1] !== metadata.sha256) invalid('asset path does not match hash')
  }
  if (expected.size) invalid('required files are missing')
  return value as unknown as GameTesterReportArchiveManifest
}

function validateReport(value: unknown, manifest: GameTesterReportArchiveManifest): GameTesterReport {
  if (!object(value) || value.id !== manifest.reportId || (value.type !== 'bug' && value.type !== 'improvement') || typeof value.description !== 'string' ||
    !STATUSES.has(value.status as GameTesterReportStatus) || !timestamp(value.createdAt) || !timestamp(value.updatedAt) || !nullableString(value.worldId) ||
    !nullableString(value.buildId) || value.worldHash !== manifest.captures[0]!.worldHash || !Array.isArray(value.captureIds) ||
    value.captureIds.length !== manifest.captures.length || value.captureIds.some((id, i) => id !== manifest.captures[i]!.id)) invalid('report metadata differs from manifest')
  for (const key of ['title', 'expected', 'actual', 'steps', 'priority', 'frequency']) if (value[key] !== undefined && typeof value[key] !== 'string') invalid(`invalid report field ${key}`)
  if (value.tags !== undefined && (!Array.isArray(value.tags) || value.tags.some(tag => typeof tag !== 'string'))) invalid('invalid report tags')
  return value as unknown as GameTesterReport
}

function editableFields(report: GameTesterReport): GameTesterReportFields {
  const { type, description, title, expected, actual, steps, priority, frequency, tags } = report
  return { type, description, ...(title !== undefined && { title }), ...(expected !== undefined && { expected }), ...(actual !== undefined && { actual }),
    ...(steps !== undefined && { steps }), ...(priority !== undefined && { priority }), ...(frequency !== undefined && { frequency }), ...(tags !== undefined && { tags: [...tags] }) }
}

function validateSnapshot(value: unknown, capture: GameTesterReportArchiveCapture, world: RennWorld): GameTesterSnapshot {
  if (!object(value) || value.version !== GAME_TESTER_SNAPSHOT_VERSION || value.worldHash !== capture.worldHash ||
    value.worldHash !== gameTesterWorldHash(world) || value.capturedAt !== capture.capturedAt || !nullableString(value.worldId) || !nullableString(value.buildId) ||
    !object(value.simulation) || value.simulation.tick !== capture.tick || !finite(value.simulation.time) || value.simulation.time < 0 ||
    (value.simulation.dt !== undefined && (!finite(value.simulation.dt) || value.simulation.dt <= 0)) || !nullableString(value.simulation.activeAvatarId) ||
    !Array.isArray(value.simulation.entities) || !object(value.diagnostics) || !Array.isArray(value.diagnostics.unsupported) ||
    value.diagnostics.unsupported.some(item => typeof item !== 'string')) invalid('snapshot version, world hash, clock or structure differs from manifest')
  const entityIds = new Set<string>()
  for (const entity of value.simulation.entities) {
    if (!object(entity) || !nonempty(entity.id) || entityIds.has(entity.id) || !vector(entity.position, 3) || !vector(entity.quaternion, 4) ||
      Math.hypot(...entity.quaternion) < 1e-8 || !vector(entity.scale, 3) || (entity.linearVelocity !== null && !vector(entity.linearVelocity, 3)) ||
      (entity.angularVelocity !== null && !vector(entity.angularVelocity, 3))) invalid('invalid snapshot entity pose')
    entityIds.add(entity.id)
  }
  if (value.camera !== null && (!object(value.camera) || !vector(value.camera.position, 3) || !vector(value.camera.quaternion, 4) ||
    Math.hypot(...value.camera.quaternion) < 1e-8 || !vector(value.camera.up, 3) || !finite(value.camera.fov) || value.camera.fov <= 0 || value.camera.fov >= 180 ||
    !finite(value.camera.aspect) || value.camera.aspect <= 0)) invalid('invalid snapshot camera')
  if (value.simulation.scripts !== null && (!object(value.simulation.scripts) || !finite(value.simulation.scripts.score) || !finite(value.simulation.scripts.damage) ||
    !Array.isArray(value.simulation.scripts.timers))) invalid('invalid snapshot script state')
  return value as unknown as GameTesterSnapshot
}

function validateDiagnostics(value: unknown): GameTesterReportDiagnostics {
  if (!object(value) || !object(value.identity) || !object(value.browser) || !Array.isArray(value.frameTimesMs) || !Array.isArray(value.logs) ||
    !value.frameTimesMs.every(finite) || value.frameTimesMs.length > 120 || value.logs.length > 50 || (value.fps !== null && !finite(value.fps))) invalid('invalid capture diagnostics')
  return value as unknown as GameTesterReportDiagnostics
}

/** The optional listing must name every asset whose bytes are not part of the archive. */
function validateAssetListing(value: unknown, manifest: GameTesterReportArchiveManifest): void {
  if (!object(value) || value.format !== GAME_TESTER_REPORT_ASSET_MANIFEST_FORMAT || value.version !== GAME_TESTER_REPORT_ASSET_MANIFEST_VERSION ||
    value.reportId !== manifest.reportId || !Array.isArray(value.assets)) invalid('invalid asset listing')
  for (const asset of value.assets) {
    if (!object(asset) || !nonempty(asset.id) || typeof asset.sha256 !== 'string' || !SHA256_PATTERN.test(asset.sha256) ||
      typeof asset.path !== 'string' || !ASSET_PATH_PATTERN.test(asset.path) || asset.path.slice(7, -4) !== asset.sha256) invalid('invalid asset listing entry')
  }
  const listed = new Set(value.assets.map(asset => `${(asset as { id: string }).id}\u0000${(asset as { sha256: string }).sha256}`))
  const entries = [...manifest.captures, ...(manifest.retests ?? [])]
  for (const entry of entries) {
    for (const asset of entry.assets) {
      if (asset.included === false && !listed.has(`${asset.id}\u0000${asset.sha256}`)) invalid(`asset ${asset.id} is missing from the asset listing`)
    }
  }
}

/** Verify every file and every capture relation before returning anything to persistence. */
export async function readGameTesterReportArchive(blob: Blob): Promise<ReadGameTesterReportArchive> {
  if (!blob.size || blob.size > MAX_ARCHIVE_BYTES) invalid('compressed archive exceeds size limit or is empty')
  const archiveBytes = new Uint8Array(await blobBytes(blob))
  const entries = inspectGameTesterZip(archiveBytes)
  const manifestSize = entries.get('manifest.json')
  if (manifestSize === undefined || manifestSize > MAX_JSON_BYTES) invalid('manifest is missing or oversized')
  const { default: Zip } = await import('jszip')
  const zip = await Zip.loadAsync(archiveBytes)
  const manifest = validateManifest(parseJson(await readGameTesterZipEntry(zip, 'manifest.json', manifestSize), 'manifest.json'), entries)
  // Read once per unique path and verify before any contents can be returned. Keep only
  // assets/worlds in cache across captures; JSON and PNG are owned by their returned capture.
  const verified = new Set<string>()
  const readVerified = async (path: string): Promise<Uint8Array> => {
    const metadata = manifest.files[path]!
    const bytes = await readGameTesterZipEntry(zip, path, metadata.bytes)
    if (await sha256(bytes) !== metadata.sha256) invalid(`content hash differs for ${path}`)
    verified.add(path)
    return bytes
  }
  const readJson = async (path: string): Promise<unknown> => parseJson(await readVerified(path), path)
  const report = validateReport(await readJson(manifest.reportPath), manifest)
  await readVerified('README.md')
  if (manifest.assetManifestPath) validateAssetListing(await readJson(manifest.assetManifestPath), manifest)
  const rootDiagnostics = validateDiagnostics(await readJson(manifest.diagnosticsPath))
  const worlds = new Map<string, RennWorld>()
  const assets = new Map<string, Blob>()
  const readCapture = async (entry: GameTesterReportArchiveCapture): Promise<GameTesterReportCapture> => {
    let world = worlds.get(entry.worldPath)
    if (!world) {
      const loaded = await readJson(entry.worldPath)
      validateWorldDocument(loaded)
      world = loaded
      worlds.set(entry.worldPath, world)
    }
    const snapshot = validateSnapshot(await readJson(entry.snapshotPath), entry, world)
    const camera = await readJson(entry.cameraPath)
    if (JSON.stringify(camera) !== JSON.stringify(snapshot.camera)) invalid('camera file differs from snapshot')
    const diagnostics = validateDiagnostics(await readJson(entry.diagnosticsPath))
    if (entry.id === manifest.captures[0]!.id && (JSON.stringify(diagnostics) !== JSON.stringify(rootDiagnostics) || snapshot.worldId !== report.worldId || snapshot.buildId !== report.buildId)) invalid('first capture differs from report metadata')
    let screenshot: Blob | null = null
    if (entry.screenshotPath) {
      const bytes = await readVerified(entry.screenshotPath)
      assertPng(bytes)
      screenshot = new Blob([bytes], { type: 'image/png' })
    }
    const hud = entry.hudPath ? await readJson(entry.hudPath) : undefined
    const captureAssets = new Map<string, Blob>()
    for (const asset of entry.assets) {
      // An excluded asset carries no bytes; its source is named in assets.json.
      if (asset.included === false) continue
      let blob = assets.get(asset.path)
      if (!blob) {
        blob = new Blob([await readVerified(asset.path)])
        assets.set(asset.path, blob)
      }
      captureAssets.set(asset.id, blob.slice(0, blob.size, asset.mimeType))
    }
    return { id: entry.id, reportId: report.id, capturedAt: entry.capturedAt, tick: entry.tick,
      payload: { world: structuredClone(world), assets: captureAssets, snapshot }, diagnostics, screenshot, ...(hud !== undefined && { hud }) }
  }
  const captures: GameTesterReportCapture[] = []
  for (const entry of manifest.captures) captures.push(await readCapture(entry))
  const retests: GameTesterReportRetest[] = []
  for (const entry of manifest.retests ?? []) {
    const capture = await readCapture(entry)
    retests.push({ ...capture, originalCaptureId: entry.originalCaptureId, outcome: entry.outcome, note: entry.note,
      createdAt: entry.createdAt, buildId: capture.payload.snapshot.buildId, worldHash: capture.payload.snapshot.worldHash })
  }
  if (verified.size !== Object.keys(manifest.files).length) invalid('unverified archive files')
  return { report, fields: editableFields(report), status: report.status, captures, retests }
}
