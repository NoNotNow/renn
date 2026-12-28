/** Local development handoff for game tester reports. All paths originate under one temp root. */
import { createHash } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolveMcpDevToken, verifyMcpDevToken } from './logicVerificationMcpAuth'
import type { GameTesterSnapshot } from '@/gameTester/snapshot'
import type { RennWorld } from '@/types/world'

export const GAME_TESTER_REPORT_ENDPOINT = '/__renn-agent/dev/game-tester-report'
export const MAX_REPORT_ZIP_BYTES = 128 * 1024 * 1024
const MAX_TOTAL_BYTES = 256 * 1024 * 1024
const MAX_FILES = 4096

interface ManifestCapture {
  id: string; tick: number; capturedAt: string; worldHash: string
  worldPath: string; snapshotPath: string; cameraPath: string; diagnosticsPath: string
  hudPath?: string; screenshotPath?: string
  assets: { id: string; path: string; mimeType: string }[]
}
interface Manifest {
  format: 'renn.game-tester-report'; version: 1; reportId: string
  reportPath: string; worldPath: string; diagnosticsPath: string
  files: Record<string, { bytes: number; sha256: string }>; captures: ManifestCapture[]
  retests?: (ManifestCapture & { originalCaptureId: string; outcome: string; note: string; createdAt: string })[]
}

export function gameTesterReportRoot(): string {
  return path.join(os.tmpdir(), 'renn-game-tester-reports')
}

function safePath(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 240 && name.length > 0 &&
    name.split('/').every(part => /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(part) && part !== '.' && part !== '..')
}
function sha256(data: Buffer): string { return createHash('sha256').update(data).digest('hex') }
async function assertPrivateReportRoot(): Promise<void> {
  const stat = await fs.lstat(gameTesterReportRoot())
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 ||
    (typeof process.getuid === 'function' && stat.uid !== process.getuid())) throw new Error('Unsafe report root')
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
  const ids = new Set<string>()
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
        manifest.files[asset.path]?.sha256 !== asset.path.slice(7, -4)) throw new Error('Invalid asset reference')
      assetIds.add(asset.id)
      expected.add(asset.path)
      requireFile(asset.path)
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
  if (entries.length !== expected.size || entries.some(([name]) => !expected.has(name))) throw new Error('Unexpected report files')
  return manifest
}

export async function writeGameTesterReport(zip: Buffer): Promise<string> {
  const files = readGameTesterReportZip(zip)
  const root = gameTesterReportRoot()
  await fs.mkdir(root, { recursive: true, mode: 0o700 })
  await assertPrivateReportRoot()
  const directory = await fs.mkdtemp(path.join(root, 'report-'))
  try {
    for (const [name, data] of files) {
      const destination = path.join(directory, name)
      await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 })
      await fs.writeFile(destination, data, { mode: 0o600, flag: 'wx' })
    }
    return directory
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true })
    throw error
  }
}

/** Load only directories created by the local exporter. Never follow links from the report. */
export async function loadGameTesterReportDirectory(directory: string, captureId?: string): Promise<{
  world: RennWorld; snapshot: GameTesterSnapshot; assets: Map<string, Blob>; captureId: string
}> {
  await assertPrivateReportRoot()
  const root = await fs.realpath(gameTesterReportRoot())
  const requested = path.resolve(directory)
  const rootAlias = path.resolve(gameTesterReportRoot())
  const parent = path.dirname(requested)
  if ((parent !== root && parent !== rootAlias) || !/^report-[a-zA-Z0-9]{6}$/.test(path.basename(requested))) {
    throw new Error('Report must be an exported directory under the local report root')
  }
  const resolved = path.join(root, path.basename(requested))
  const dirStat = await fs.lstat(resolved)
  if (!dirStat.isDirectory() || await fs.realpath(resolved) !== resolved) throw new Error('Unsafe report directory')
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
  if (!isRecord(manifest) || !isRecord(manifest.files) || Object.keys(manifest.files).length > MAX_FILES - 1) throw new Error('Invalid report manifest')
  for (const name of Object.keys(manifest.files)) {
    if (name === 'manifest.json') throw new Error('Invalid report manifest')
    await read(name)
  }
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
  for (const asset of capture.assets) assets.set(asset.id, new Blob([new Uint8Array(files.get(asset.path)!)], { type: asset.mimeType }))
  return { world, snapshot, assets, captureId: capture.id }
}

function isLoopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

export async function handleGameTesterReportExport(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const respond = (status: number, body: unknown) => {
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(body))
  }
  try {
    const origin = req.headers.origin
    const host = req.headers.host
    if (!isLoopback(req.socket.remoteAddress) || !origin || !host) throw new Error('Local same-origin access required')
    const url = new URL(origin)
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.host !== host || url.origin !== origin) {
      throw new Error('Local same-origin access required')
    }
    const token = req.headers['x-renn-mcp-dev-token']
    verifyMcpDevToken(typeof token === 'string' ? token : undefined, resolveMcpDevToken())
    if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0]?.trim() !== 'application/zip') throw new Error('ZIP POST required')
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      if (size > MAX_REPORT_ZIP_BYTES) throw new Error('Report ZIP exceeds size limit')
      chunks.push(bytes)
    }
    respond(200, { path: await writeGameTesterReport(Buffer.concat(chunks)) })
  } catch (error) {
    respond(400, { error: error instanceof Error ? error.message : 'Report export failed' })
  }
}
