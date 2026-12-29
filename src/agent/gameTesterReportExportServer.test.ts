// @vitest-environment node
import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LogicVerificationHost } from './logicVerificationHost'
import { loadAgentVerificationCarWorld } from './fixtures/agentVerificationCarWorld'
import { captureGameTesterHeadless } from '@/gameTester/headless/gameTesterHeadless'
import { buildGameTesterReportArchive } from '@/gameTester/reports/archive'
import { collectGameTesterDiagnostics } from '@/gameTester/reports/diagnostics'
import * as worldValidation from '@/schema/validate'
import * as snapshotTools from '@/gameTester/snapshot'
import { LogicVerificationMcpSession } from './logicVerificationMcpSession'
import {
  GAME_TESTER_RESULT_FILE, gameTesterReportFolderName, gameTesterReportRoot, handleGameTesterReportExport,
  loadGameTesterReportDirectory, readGameTesterReportResults, readGameTesterReportZip, validateGameTesterReportFiles, writeGameTesterReport,
} from './gameTesterReportExportServer'

// Wrap the real filesystem operations so failures can be injected at the install boundary.
vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, readFile: vi.fn(actual.readFile), writeFile: vi.fn(actual.writeFile), rename: vi.fn(actual.rename) }
})

const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex')

async function makeZip(
  world: unknown, snapshot: ReturnType<typeof captureGameTesterHeadless>, reportId = 'report',
  options: {
    worldId?: string
    /** Assets the manifest references; `withFile: false` keeps their bytes out of the ZIP. */
    assets?: { id: string; bytes: Buffer; mimeType: string; included: boolean; withFile?: boolean }[]
    /** Writes the asset list with a digest that does not belong to its file path. */
    breakAssetPathHash?: boolean
  } = {},
) {
  const contents: Record<string, Buffer> = {}
  const add = (name: string, value: unknown) => { contents[name] = Buffer.from(JSON.stringify(value)) }
  contents['README.md'] = Buffer.from('Report')
  add('world.json', world)
  const worldId = options.worldId ?? 'game-a'
  const diagnostics = collectGameTesterDiagnostics({ worldId, worldHash: snapshot.worldHash, buildId: snapshot.buildId })
  add('report.json', { id: reportId, captureIds: ['capture'], type: 'bug', description: 'test', status: 'open', title: `Titel ${reportId}`, worldId,
    worldHash: snapshot.worldHash, buildId: snapshot.buildId, createdAt: snapshot.capturedAt, updatedAt: snapshot.capturedAt })
  add('diagnostics.json', diagnostics)
  add('captures/001/snapshot.json', { ...snapshot, worldId })
  add('captures/001/camera.json', snapshot.camera)
  add('captures/001/diagnostics.json', diagnostics)
  const assets = (options.assets ?? []).map((asset) => {
    const digest = hash(asset.bytes)
    const path = `assets/${digest}.bin`
    if (asset.withFile ?? asset.included) contents[path] = asset.bytes
    return { id: asset.id, path, mimeType: asset.mimeType, sha256: digest, included: asset.included }
  })
  const excluded = assets.filter(asset => !asset.included)
  if (excluded.length) {
    add('assets.json', { format: 'renn.game-tester-assets', version: 1, reportId,
      worldId: options.worldId ?? 'game-a', source: options.worldId ?? 'game-a',
      assets: excluded.map(asset => options.breakAssetPathHash ? { ...asset, sha256: 'a'.repeat(64) } : asset) })
  }
  const files = Object.fromEntries(Object.entries(contents).map(([name, data]) => [name, { bytes: data.length, sha256: hash(data) }]))
  const manifest = { format: 'renn.game-tester-report', version: 1, reportId, reportPath: 'report.json',
    worldPath: 'world.json', diagnosticsPath: 'diagnostics.json', files,
    ...(excluded.length ? { assetManifestPath: 'assets.json' } : {}), captures: [{ id: 'capture', tick: snapshot.simulation.tick,
      capturedAt: snapshot.capturedAt, worldHash: snapshot.worldHash, worldPath: 'world.json', snapshotPath: 'captures/001/snapshot.json',
      cameraPath: 'captures/001/camera.json', diagnosticsPath: 'captures/001/diagnostics.json', assets }] }
  const zip = new JSZip()
  for (const [name, data] of Object.entries(contents)) zip.file(name, data)
  zip.file('manifest.json', JSON.stringify(manifest))
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

const originalRoot = process.env.RENN_GAME_TESTER_REPORT_DIR
let root = ''

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'renn-report-test-')))
  process.env.RENN_GAME_TESTER_REPORT_DIR = root
})

afterEach(async () => {
  vi.mocked(fs.writeFile).mockReset()
  vi.mocked(fs.rename).mockReset()
  if (originalRoot === undefined) delete process.env.RENN_GAME_TESTER_REPORT_DIR
  else process.env.RENN_GAME_TESTER_REPORT_DIR = originalRoot
  await fs.rm(root, { recursive: true, force: true })
})

describe('local report handoff', () => {
  it.each([false, true])('loads the selected capture and retest from validated files (embedded=%s)', async includeAssets => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host, { worldId: 'project:test' })
      const diagnostics = collectGameTesterDiagnostics({ worldId: 'project:test', worldHash: snapshot.worldHash })
      const report = { id: 'selection', type: 'bug' as const, description: 'test', status: 'open' as const,
        createdAt: snapshot.capturedAt, updatedAt: snapshot.capturedAt, worldId: 'project:test', worldHash: snapshot.worldHash,
        buildId: null, captureIds: ['first', 'second'] }
      const makeCapture = (id: string, assetId: string) => ({
        id, reportId: report.id, tick: snapshot.simulation.tick, capturedAt: snapshot.capturedAt,
        diagnostics, screenshot: null,
        payload: { world: host.getWorld(), snapshot, assets: new Map([[assetId, new Blob([assetId], { type: 'image/png' })]]) },
      })
      const first = makeCapture('first', 'first-asset')
      const second = makeCapture('second', 'second-asset')
      const retest = { ...makeCapture('retest', 'retest-asset'), originalCaptureId: first.id,
        outcome: 'fixed' as const, note: 'Verified', createdAt: snapshot.capturedAt,
        buildId: null, worldHash: snapshot.worldHash }
      const { blob } = await buildGameTesterReportArchive(report, [first, second], [retest], { includeAssets })
      const written = await writeGameTesterReport(Buffer.from(await blob.arrayBuffer()))
      const readFile = vi.mocked(fs.readFile)
      for (const [id, assetId] of [['first', 'first-asset'], ['second', 'second-asset'], ['retest', 'retest-asset']] as const) {
        readFile.mockClear()
        const loaded = await loadGameTesterReportDirectory(written.path, id)
        expect(loaded).toMatchObject({ captureId: id, snapshot: { worldHash: snapshot.worldHash }, world: host.getWorld() })
        if (includeAssets) {
          expect([...loaded.assets.keys()]).toEqual([assetId])
          expect(await loaded.assets.get(assetId)!.text()).toBe(assetId)
          expect(loaded.warnings).toEqual([])
        } else {
          expect(loaded.assets.size).toBe(0)
          expect(loaded.warnings).toEqual(['1 asset file(s) are not part of this report; take them from the world source project:test'])
          expect(readFile.mock.calls.filter(([file]) => file === path.join(written.path, 'assets.json'))).toHaveLength(1)
        }
      }
      expect((await loadGameTesterReportDirectory(written.path)).captureId).toBe('first')
      await expect(loadGameTesterReportDirectory(written.path, 'unknown')).rejects.toThrow('not found')
    } finally { host.dispose() }
  })

  it.each(['snapshot', 'camera'] as const)('rejects a rehashed invalid %s in a report directory', async kind => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const written = await writeGameTesterReport(await makeZip(host.getWorld(), snapshot))
      const manifestFile = path.join(written.path, 'manifest.json')
      const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'))
      const file = manifest.captures[0][kind === 'snapshot' ? 'snapshotPath' : 'cameraPath'] as string
      const absolute = path.join(written.path, file)
      const value = JSON.parse(await fs.readFile(absolute, 'utf8'))
      if (kind === 'snapshot') value.simulation.tick++
      const bytes = Buffer.from(JSON.stringify(kind === 'camera' ? { fov: 42 } : value))
      await fs.writeFile(absolute, bytes)
      manifest.files[file] = { bytes: bytes.length, sha256: hash(bytes) }
      await fs.writeFile(manifestFile, JSON.stringify(manifest))
      await expect(loadGameTesterReportDirectory(written.path)).rejects.toThrow(kind === 'snapshot' ? 'Invalid report snapshot' : 'Report camera differs from snapshot')
    } finally { host.dispose() }
  })

  it('validates and fingerprints each distinct world path once per file validation', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host, { worldId: 'test' })
      const world = host.getWorld()
      const changed = structuredClone(world)
      changed.world.gravity = [1, -9.81, 0]
      const diagnostics = collectGameTesterDiagnostics({ worldId: 'test', worldHash: snapshot.worldHash })
      const report = { id: 'report', type: 'bug' as const, description: 'test', status: 'open' as const,
        createdAt: snapshot.capturedAt, updatedAt: snapshot.capturedAt, worldId: 'test', worldHash: snapshot.worldHash,
        buildId: null, captureIds: ['first', 'second', 'third'] }
      const captures = [world, changed, world].map((document, index) => ({
        id: report.captureIds[index]!, reportId: report.id, tick: snapshot.simulation.tick,
        capturedAt: snapshot.capturedAt, diagnostics, screenshot: null,
        payload: { world: document, snapshot: { ...snapshot, worldHash: snapshotTools.gameTesterWorldHash(document) }, assets: new Map<string, Blob>() },
      }))
      const { blob } = await buildGameTesterReportArchive(report, captures)
      const files = readGameTesterReportZip(Buffer.from(await blob.arrayBuffer()))
      const validate = vi.spyOn(worldValidation, 'validateWorldDocument')
      const fingerprint = vi.spyOn(snapshotTools, 'gameTesterWorldHash')
      try {
        const manifest = validateGameTesterReportFiles(files)
        expect(manifest.captures.map(entry => entry.worldPath)).toEqual(['world.json', 'worlds/002.json', 'world.json'])
        expect(validate).toHaveBeenCalledTimes(2)
        expect(fingerprint).toHaveBeenCalledTimes(2)
        validateGameTesterReportFiles(files)
        expect(validate).toHaveBeenCalledTimes(4)
        expect(fingerprint).toHaveBeenCalledTimes(4)
      } finally {
        validate.mockRestore()
        fingerprint.mockRestore()
      }
    } finally { host.dispose() }
  })
  it('defaults to the project test-results folder and honours the override', () => {
    expect(gameTesterReportRoot()).toBe(root)
    delete process.env.RENN_GAME_TESTER_REPORT_DIR
    expect(gameTesterReportRoot()).toBe(path.join(process.cwd(), 'test-results', 'game-tester-reports'))
  })

  it('accepts the browser archive writer output', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host, { worldId: 'test' })
      const diagnostics = collectGameTesterDiagnostics({ worldId: 'test', worldHash: snapshot.worldHash })
      const report = { id: 'report', type: 'bug' as const, description: 'test', status: 'open' as const,
        createdAt: snapshot.capturedAt, updatedAt: snapshot.capturedAt, worldId: 'test', worldHash: snapshot.worldHash,
        buildId: null, captureIds: ['capture'] }
      const { blob } = await buildGameTesterReportArchive(report, [{ id: 'capture', reportId: 'report',
        tick: snapshot.simulation.tick, capturedAt: snapshot.capturedAt, diagnostics, screenshot: null,
        payload: { world: host.getWorld(), snapshot, assets: new Map() } }])
      const bytes = typeof blob.arrayBuffer === 'function' ? await blob.arrayBuffer() : await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as ArrayBuffer)
        reader.onerror = () => reject(reader.error)
        reader.readAsArrayBuffer(blob)
      })
      const written = await writeGameTesterReport(Buffer.from(bytes))
      expect(written).toMatchObject({ reportId: 'report', unchanged: false })
      expect((await loadGameTesterReportDirectory(written.path)).snapshot.worldHash).toBe(snapshot.worldHash)
    } finally {
      host.dispose()
    }
  })

  it('rejects rehashed snapshots whose metadata disagrees with the capture or world', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const original = await makeZip(host.getWorld(), snapshot)
      expect(() => readGameTesterReportZip(original)).not.toThrow()
      for (const field of ['tick', 'capturedAt', 'worldHash', 'world'] as const) {
        const zip = await JSZip.loadAsync(original)
        const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'))
        const entry = manifest.captures[0]
        const file = field === 'world' ? entry.worldPath : entry.snapshotPath
        const value = JSON.parse(await zip.file(file)!.async('string'))
        if (field === 'tick') value.simulation.tick++
        if (field === 'capturedAt') value.capturedAt = '2026-02-01T00:00:00.000Z'
        if (field === 'worldHash') {
          value.worldHash = 'fnv1a32:00000000'
          entry.worldHash = value.worldHash
        }
        if (field === 'world') value.world.gravity = [9, -9.81, 0]
        const bytes = Buffer.from(JSON.stringify(value))
        zip.file(file, bytes)
        manifest.files[file] = { bytes: bytes.length, sha256: hash(bytes) }
        zip.file('manifest.json', JSON.stringify(manifest))
        const modified = await zip.generateAsync({ type: 'nodebuffer' })
        const error = field === 'worldHash' ? 'Invalid report metadata' : 'Invalid report snapshot'
        expect(() => readGameTesterReportZip(modified), field).toThrow(error)
        await expect(writeGameTesterReport(modified), field).rejects.toThrow(error)
      }
      expect(await fs.readdir(root)).toEqual([])
    } finally {
      host.dispose()
    }
  })

  it('rejects rehashed malformed report metadata and inconsistent diagnostics', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const original = await makeZip(host.getWorld(), snapshot)
      for (const [file, field, value] of [
        ['report.json', 'createdAt', 'invalid'],
        ['report.json', 'tags', [42]],
        ['report.json', 'worldId', 'other'],
        ['report.json', 'buildId', 'other'],
        ['diagnostics.json', 'frameTimesMs', 'bad'],
        ['captures/001/diagnostics.json', 'logs', null],
        ['diagnostics.json', 'fps', 12],
      ] as const) {
        const zip = await JSZip.loadAsync(original)
        const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'))
        const document = JSON.parse(await zip.file(file)!.async('string'))
        document[field] = value
        const bytes = Buffer.from(JSON.stringify(document))
        zip.file(file, bytes)
        manifest.files[file] = { bytes: bytes.length, sha256: hash(bytes) }
        zip.file('manifest.json', JSON.stringify(manifest))
        const modified = await zip.generateAsync({ type: 'nodebuffer' })
        expect(() => readGameTesterReportZip(modified), `${file} ${field}`).toThrow()
        await expect(writeGameTesterReport(modified), `${file} ${field}`).rejects.toThrow()
      }
      expect(await fs.readdir(root)).toEqual([])
    } finally { host.dispose() }
  })

  it('exports, validates and loads a capture through the MCP session', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    const session = new LogicVerificationMcpSession()
    try {
      const snapshot = captureGameTesterHeadless(host)
      const zip = await makeZip(host.getWorld(), snapshot)
      expect(readGameTesterReportZip(zip).has('manifest.json')).toBe(true)
      const { path: directory } = await writeGameTesterReport(zip)
      const loaded = await loadGameTesterReportDirectory(directory, 'capture')
      expect(loaded.snapshot.worldHash).toBe(snapshot.worldHash)
      const result = await session.loadGameTesterReport({ path: directory, captureId: 'capture' })
      expect(result.loaded, result.warnings.join(', ')).toBe(true)
      expect(result.captureId).toBe('capture')
      expect(result.tick).toBe(0)
      await expect(loadGameTesterReportDirectory(directory, 'missing')).rejects.toThrow('not found')
      await fs.writeFile(path.join(directory, 'world.json'), '{}')
      await expect(loadGameTesterReportDirectory(directory)).rejects.toThrow('hash mismatch')
      await fs.unlink(path.join(directory, 'world.json'))
      await fs.symlink(path.join(directory, 'report.json'), path.join(directory, 'world.json'))
      await expect(loadGameTesterReportDirectory(directory)).rejects.toThrow('links')
    } finally {
      await session.dispose()
      host.dispose()
    }
  })

  it('accepts a report that only names its assets, loads it with an empty map and a warning', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const zip = await makeZip(host.getWorld(), snapshot, 'ohne-assets', {
        worldId: 'example:self_hunt_rebuild',
        assets: [{ id: 'asset-1', bytes: Buffer.from('asset bytes'), mimeType: 'image/png', included: false }],
      })
      const written = await writeGameTesterReport(zip)
      const entries = await fs.readdir(written.path)
      expect(entries).toContain('assets.json')
      expect(entries).not.toContain('assets')
      const listing = JSON.parse(await fs.readFile(path.join(written.path, 'assets.json'), 'utf8'))
      expect(listing.source).toBe('example:self_hunt_rebuild')
      expect(listing.assets[0].sha256).toBe(hash(Buffer.from('asset bytes')))

      const loaded = await loadGameTesterReportDirectory(written.path)
      expect(loaded.snapshot.worldHash).toBe(snapshot.worldHash)
      expect(loaded.assets.size).toBe(0)
      expect(loaded.warnings.join(' ')).toContain('world source example:self_hunt_rebuild')

      // The MCP path keeps working: missing assets stay a warning, not a failure.
      const session = new LogicVerificationMcpSession()
      try {
        const result = await session.loadGameTesterReport({ path: written.path })
        expect(result.loaded, result.warnings.join(', ')).toBe(true)
        expect(result.warnings.some(warning => /not part of this report/.test(warning))).toBe(true)
      } finally { await session.dispose() }

      // The same report with embedded bytes still loads its asset.
      const embedded = await makeZip(host.getWorld(), snapshot, 'mit-assets', {
        assets: [{ id: 'asset-1', bytes: Buffer.from('asset bytes'), mimeType: 'image/png', included: true }],
      })
      const withBytes = await writeGameTesterReport(embedded)
      const embeddedLoaded = await loadGameTesterReportDirectory(withBytes.path)
      expect(embeddedLoaded.assets.size).toBe(1)
      expect(await embeddedLoaded.assets.get('asset-1')!.text()).toBe('asset bytes')
      expect(embeddedLoaded.warnings).toEqual([])
    } finally {
      host.dispose()
    }
  })

  it('rejects a manifest that claims asset bytes are included but ships none', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const lying = await makeZip(host.getWorld(), snapshot, 'luegt', {
        assets: [{ id: 'asset-1', bytes: Buffer.from('asset bytes'), mimeType: 'image/png', included: true, withFile: false }],
      })
      expect(() => readGameTesterReportZip(lying)).toThrow('Missing asset bytes')
      await expect(writeGameTesterReport(lying)).rejects.toThrow('Missing asset bytes')
      expect(await fs.readdir(root)).toEqual([])

      // A digest that does not belong to the path is refused as well.
      const wrongDigest = await makeZip(host.getWorld(), snapshot, 'falscher-hash', {
        assets: [{ id: 'asset-1', bytes: Buffer.from('asset bytes'), mimeType: 'image/png', included: false }],
        breakAssetPathHash: true,
      })
      expect(() => readGameTesterReportZip(wrongDigest)).toThrow('Invalid asset list entry')
    } finally {
      host.dispose()
    }
  })

  it('rejects traversal, oversized entries and arbitrary directories', async () => {
    const zip = new JSZip()
    zip.file('../escape', 'x')
    expect(() => readGameTesterReportZip(Buffer.alloc(2))).toThrow()
    const traversal = await zip.generateAsync({ type: 'nodebuffer' })
    expect(() => readGameTesterReportZip(traversal)).toThrow('Unsafe')
    const normal = new JSZip()
    normal.file('file', 'x')
    const oversized = await normal.generateAsync({ type: 'nodebuffer' })
    const central = oversized.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    oversized.writeUInt32LE(0x7fffffff, central + 24)
    expect(() => readGameTesterReportZip(oversized)).toThrow('size limits')
    const symlink = await normal.generateAsync({ type: 'nodebuffer' })
    const symlinkCentral = symlink.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    symlink.writeUInt32LE(0xa0000000, symlinkCentral + 38)
    expect(() => readGameTesterReportZip(symlink)).toThrow('Unsupported ZIP entry')
    await expect(loadGameTesterReportDirectory('/tmp')).rejects.toThrow()
    await expect(loadGameTesterReportDirectory(path.join(root, 'report-000000000000'))).rejects.toThrow()
  })

  it('rejects remote, cross-origin and unauthenticated requests before reading the body', async () => {
    for (const [remoteAddress, origin, token, method] of [
      ['192.0.2.1', 'http://localhost:5173', 'renn-dev-mcp-local', 'POST'],
      ['127.0.0.1', 'http://evil.test', 'renn-dev-mcp-local', 'POST'],
      ['127.0.0.1', 'http://localhost:5173', 'wrong', 'POST'],
      ['127.0.0.1', 'http://evil.test', 'renn-dev-mcp-local', 'GET'],
      ['127.0.0.1', undefined, 'wrong', 'GET'],
    ] as const) {
      const req = { socket: { remoteAddress }, method, headers: { origin, host: 'localhost:5173',
        'content-type': 'application/zip', 'x-renn-mcp-dev-token': token } } as unknown as IncomingMessage
      const end = vi.fn()
      const res = { statusCode: 0, setHeader: vi.fn(), end } as unknown as ServerResponse
      await handleGameTesterReportExport(req, res)
      expect(res.statusCode).toBe(400)
      expect(end).toHaveBeenCalledOnce()
    }
  })

  it('re-syncs the same report into one folder, answers unchanged and writes index.md and WORKFLOW.md', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const zip = await makeZip(host.getWorld(), snapshot)
      const first = await writeGameTesterReport(zip)
      const second = await writeGameTesterReport(zip)
      expect(first).toMatchObject({ reportId: 'report', unchanged: false })
      expect(second).toMatchObject({ reportId: 'report', unchanged: true })
      expect(second.path).toBe(first.path)
      expect(path.basename(first.path)).toBe(gameTesterReportFolderName('report'))
      const entries = (await fs.readdir(root)).sort()
      expect(entries).toEqual(['WORKFLOW.md', 'index.md', path.basename(first.path)].sort())
      const index = await fs.readFile(path.join(root, 'index.md'), 'utf8')
      expect(index).toContain(path.basename(first.path))
      expect(index).toContain('Titel report')
      expect(index).toContain('| open |')
      expect(index).toContain('game-a')
      expect(index).toContain(snapshot.capturedAt)
      expect(index).toContain('1 Bericht.')
      const workflow = await fs.readFile(path.join(root, 'WORKFLOW.md'), 'utf8')
      expect(workflow).toContain(GAME_TESTER_RESULT_FILE)
      expect(workflow).toContain('readyForRetest')
      expect(workflow).toContain('resolved')
      // The guide is written once, not rewritten on every sync.
      const workflowStat = await fs.stat(path.join(root, 'WORKFLOW.md'))
      await writeGameTesterReport(zip)
      expect((await fs.stat(path.join(root, 'WORKFLOW.md'))).mtimeMs).toBe(workflowStat.mtimeMs)
    } finally {
      host.dispose()
    }
  })

  it('lists every report folder in index.md and marks folders that hold a result.json', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const first = await writeGameTesterReport(await makeZip(host.getWorld(), snapshot, 'erster-bericht'))
      await fs.writeFile(path.join(first.path, GAME_TESTER_RESULT_FILE), JSON.stringify({ reportId: 'erster-bericht', status: 'fixed' }))
      await fs.writeFile(path.join(root, 'notizen.txt'), 'ignored')
      await fs.mkdir(path.join(root, '.staging-abcd'))
      // The next sync regenerates the index and sees the result file of the first folder.
      const second = await writeGameTesterReport(await makeZip(host.getWorld(), snapshot, 'zweiter bericht'))
      const index = await fs.readFile(path.join(root, 'index.md'), 'utf8')
      expect(index).toContain(path.basename(first.path))
      expect(index).toContain(path.basename(second.path))
      expect(index).toContain('Titel erster-bericht')
      expect(index).toContain('Titel zweiter bericht')
      expect(index).toContain('2 Berichte.')
      expect(index).not.toContain('notizen.txt')
      expect(index).not.toContain('.staging-abcd')
      expect(index.match(/\| result\.json \|/g)).toHaveLength(1)
    } finally {
      host.dispose()
    }
  })

  it('reads back valid result.json entries and ignores malformed or unknown files', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const valid = await writeGameTesterReport(await makeZip(host.getWorld(), snapshot, 'gueltig'))
      const broken = await writeGameTesterReport(await makeZip(host.getWorld(), snapshot, 'kaputt'))
      await writeGameTesterReport(await makeZip(host.getWorld(), snapshot, 'ohne-ergebnis'))
      await fs.writeFile(path.join(valid.path, GAME_TESTER_RESULT_FILE), JSON.stringify({
        reportId: 'gueltig', status: 'readyForRetest', note: '  Kollision behoben  ', commit: 'abc1234',
        updatedAt: '2026-02-03T04:05:06.000Z',
      }))
      // Malformed entries are skipped instead of failing the scan.
      await fs.writeFile(path.join(broken.path, GAME_TESTER_RESULT_FILE), JSON.stringify({ reportId: 'kaputt', status: 'open' }))
      await fs.writeFile(path.join(root, 'index.md'), '# egal')
      const results = await readGameTesterReportResults()
      expect(results).toEqual([{
        reportId: 'gueltig', status: 'readyForRetest', note: 'Kollision behoben', commit: 'abc1234',
        updatedAt: '2026-02-03T04:05:06.000Z', folder: path.basename(valid.path),
      }])

      await fs.writeFile(path.join(broken.path, GAME_TESTER_RESULT_FILE), JSON.stringify({ reportId: 'kaputt', status: 'resolved' }))
      await fs.writeFile(path.join(valid.path, GAME_TESTER_RESULT_FILE), 'kein JSON')
      const onlyResolved = await readGameTesterReportResults()
      expect(onlyResolved.map(entry => [entry.reportId, entry.status])).toEqual([['kaputt', 'resolved']])
      // Without updatedAt the file's own timestamp is used.
      expect(Number.isFinite(Date.parse(onlyResolved[0]!.updatedAt))).toBe(true)

      await fs.writeFile(path.join(broken.path, GAME_TESTER_RESULT_FILE), JSON.stringify({ reportId: 'kaputt', status: 'readyForRetest', note: 'x'.repeat(2001) }))
      expect(await readGameTesterReportResults()).toEqual([])
      await fs.writeFile(path.join(broken.path, GAME_TESTER_RESULT_FILE), JSON.stringify({ reportId: 'kaputt', status: 'readyForRetest', commit: 'c'.repeat(81) }))
      expect(await readGameTesterReportResults()).toEqual([])
      await fs.writeFile(path.join(broken.path, GAME_TESTER_RESULT_FILE), JSON.stringify({ status: 'readyForRetest' }))
      expect((await readGameTesterReportResults()).map(entry => entry.reportId)).toEqual(['kaputt'])
    } finally {
      host.dispose()
    }
  })

  it('answers the read-back route over GET', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const written = await writeGameTesterReport(await makeZip(host.getWorld(), snapshot))
      await fs.writeFile(path.join(written.path, GAME_TESTER_RESULT_FILE), JSON.stringify({ reportId: 'report', status: 'resolved', note: 'erledigt' }))
      const req = { socket: { remoteAddress: '127.0.0.1' }, method: 'GET',
        headers: { host: 'localhost:5173', 'x-renn-mcp-dev-token': 'renn-dev-mcp-local' } } as unknown as IncomingMessage
      let body = ''
      const res = { statusCode: 0, setHeader: vi.fn(), end: (value: string) => { body = value } } as unknown as ServerResponse
      await handleGameTesterReportExport(req, res)
      expect(res.statusCode).toBe(200)
      expect(JSON.parse(body)).toEqual({ results: [{
        reportId: 'report', status: 'resolved', note: 'erledigt', commit: '', updatedAt: expect.any(String),
        folder: path.basename(written.path),
      }] })
    } finally {
      host.dispose()
    }
  })

  it('rejects a symlinked report root instead of writing through it', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const zip = await makeZip(host.getWorld(), snapshot)
      const link = `${root}-link`
      await fs.symlink(root, link)
      try {
        process.env.RENN_GAME_TESTER_REPORT_DIR = link
        expect(gameTesterReportRoot()).toBe(link)
        await expect(writeGameTesterReport(zip)).rejects.toThrow('Unsafe report root')
        await expect(readGameTesterReportResults()).rejects.toThrow('Unsafe report root')
        expect(await fs.readdir(root)).toEqual([])
      } finally {
        await fs.unlink(link)
      }
    } finally {
      host.dispose()
    }
  })

  it('loads a report folder that holds a result.json but no other unexpected file', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const written = await writeGameTesterReport(await makeZip(host.getWorld(), snapshot))
      await fs.writeFile(path.join(written.path, GAME_TESTER_RESULT_FILE), JSON.stringify({ reportId: 'report', status: 'resolved', note: 'ok' }))
      const loaded = await loadGameTesterReportDirectory(written.path)
      expect(loaded.snapshot.worldHash).toBe(snapshot.worldHash)

      await fs.writeFile(path.join(written.path, 'notes.md'), 'x')
      await expect(loadGameTesterReportDirectory(written.path)).rejects.toThrow('Unexpected report files')
      await fs.unlink(path.join(written.path, 'notes.md'))

      await fs.writeFile(path.join(written.path, 'captures/001', GAME_TESTER_RESULT_FILE), '{}')
      await expect(loadGameTesterReportDirectory(written.path)).rejects.toThrow('Unexpected report files')
      await fs.unlink(path.join(written.path, 'captures/001', GAME_TESTER_RESULT_FILE))

      await fs.symlink(path.join(written.path, 'report.json'), path.join(written.path, 'result-link.json'))
      await expect(loadGameTesterReportDirectory(written.path)).rejects.toThrow('links')
      await fs.unlink(path.join(written.path, 'result-link.json'))

      expect((await loadGameTesterReportDirectory(written.path)).snapshot.worldHash).toBe(snapshot.worldHash)
    } finally {
      host.dispose()
    }
  })

  it('replaces a folder whose report content changed and keeps a recorded result', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const first = await writeGameTesterReport(await makeZip(host.getWorld(), snapshot))
      await fs.writeFile(path.join(first.path, GAME_TESTER_RESULT_FILE), JSON.stringify({ reportId: 'report', status: 'resolved', note: 'behoben' }))
      const changedSnapshot = { ...snapshot, camera: {
        position: [0, 0, 0] as [number, number, number], quaternion: [0, 0, 0, 1] as [number, number, number, number],
        up: [0, 1, 0] as [number, number, number], fov: 70, aspect: 1, focus: null,
      } }
      const second = await writeGameTesterReport(await makeZip(host.getWorld(), changedSnapshot))
      expect(second.path).toBe(first.path)
      expect(second.unchanged).toBe(false)
      const entries = (await fs.readdir(root)).filter(name => !name.startsWith('.'))
      expect(entries).toHaveLength(3)
      expect(await fs.readFile(path.join(second.path, GAME_TESTER_RESULT_FILE), 'utf8')).toContain('behoben')
      expect((await readGameTesterReportResults()).map(entry => entry.reportId)).toEqual(['report'])
    } finally {
      host.dispose()
    }
  })

  it.each(['staging write', 'installation rename'] as const)(
    'preserves the original report and result after a failed %s, then permits retry', async failure => {
      const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
      try {
        const snapshot = captureGameTesterHeadless(host)
        const original = await makeZip(host.getWorld(), snapshot)
        const camera = {
          position: [0, 0, 0] as [number, number, number], quaternion: [0, 0, 0, 1] as [number, number, number, number],
          up: [0, 1, 0] as [number, number, number], fov: 70, aspect: 1, focus: null,
        }
        const changed = await makeZip(host.getWorld(), { ...snapshot, camera })
        const first = await writeGameTesterReport(original)
        const result = JSON.stringify({ reportId: 'report', status: 'resolved', note: 'keep me' })
        await fs.writeFile(path.join(first.path, GAME_TESTER_RESULT_FILE), result)
        const originalManifest = await fs.readFile(path.join(first.path, 'manifest.json'))
        const originalReport = await fs.readFile(path.join(first.path, 'report.json'))
        if (failure === 'staging write') {
          vi.mocked(fs.writeFile).mockRejectedValueOnce(new Error('simulated staging failure'))
        } else {
          const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
          let failed = false
          vi.mocked(fs.rename).mockImplementation(async (source, destination) => {
            if (!failed && destination === first.path) {
              failed = true
              throw new Error('simulated installation failure')
            }
            return actual.rename(source, destination)
          })
        }
        await expect(writeGameTesterReport(changed)).rejects.toThrow('simulated')
        expect(await fs.readFile(path.join(first.path, 'manifest.json'))).toEqual(originalManifest)
        expect(await fs.readFile(path.join(first.path, 'report.json'))).toEqual(originalReport)
        expect(await fs.readFile(path.join(first.path, GAME_TESTER_RESULT_FILE), 'utf8')).toBe(result)
        expect((await loadGameTesterReportDirectory(first.path)).snapshot.camera).toEqual(snapshot.camera)
        expect((await fs.readdir(root)).sort()).toEqual(['WORKFLOW.md', 'index.md', path.basename(first.path)].sort())
        vi.mocked(fs.writeFile).mockReset()
        vi.mocked(fs.rename).mockReset()
        expect(await writeGameTesterReport(changed)).toMatchObject({ path: first.path, unchanged: false })
        expect(await fs.readFile(path.join(first.path, GAME_TESTER_RESULT_FILE), 'utf8')).toBe(result)
        expect((await loadGameTesterReportDirectory(first.path)).snapshot.camera).toEqual(camera)
        expect(await writeGameTesterReport(changed)).toMatchObject({ path: first.path, unchanged: true })
      } finally { host.dispose() }
    },
  )

  it('serializes concurrent writes to the same report', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const zip = await makeZip(host.getWorld(), snapshot)
      const writes = await Promise.all(Array.from({ length: 4 }, () => writeGameTesterReport(zip)))
      expect(writes.filter(write => !write.unchanged)).toHaveLength(1)
      expect(new Set(writes.map(write => write.path)).size).toBe(1)
      expect((await loadGameTesterReportDirectory(writes[0]!.path)).snapshot.worldHash).toBe(snapshot.worldHash)
      expect((await fs.readdir(root)).sort()).toEqual(['WORKFLOW.md', 'index.md', path.basename(writes[0]!.path)].sort())
    } finally { host.dispose() }
  })

  it('keeps the previous report in its backup when rollback also fails', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const snapshot = captureGameTesterHeadless(host)
      const first = await writeGameTesterReport(await makeZip(host.getWorld(), snapshot))
      const result = 'previous result'
      await fs.writeFile(path.join(first.path, GAME_TESTER_RESULT_FILE), result)
      const changed = await makeZip(host.getWorld(), { ...snapshot, camera: {
        position: [0, 0, 0], quaternion: [0, 0, 0, 1], up: [0, 1, 0], fov: 70, aspect: 1, focus: null,
      } })
      const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      vi.mocked(fs.rename).mockImplementation(async (source, destination) => {
        if (destination === first.path) throw new Error('simulated destination failure')
        return actual.rename(source, destination)
      })

      await expect(writeGameTesterReport(changed)).rejects.toThrow('simulated destination failure')
      const entries = await fs.readdir(root)
      const backups = entries.filter(name => name.startsWith('.backup-'))
      expect(backups).toHaveLength(1)
      expect(entries.some(name => name.startsWith('.staging-'))).toBe(false)
      const backup = path.join(root, backups[0]!, 'report')
      expect(await fs.readFile(path.join(backup, GAME_TESTER_RESULT_FILE), 'utf8')).toBe(result)
      const savedSnapshot = JSON.parse(await fs.readFile(path.join(backup, 'captures/001/snapshot.json'), 'utf8'))
      expect(savedSnapshot.camera).toEqual(snapshot.camera)
      expect(logError).toHaveBeenCalledWith('Could not restore game tester report from', backup)
    } finally {
      logError.mockRestore()
      host.dispose()
    }
  })
})
