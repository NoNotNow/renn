// @vitest-environment node
import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import JSZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'
import { LogicVerificationHost } from './logicVerificationHost'
import { loadAgentVerificationCarWorld } from './fixtures/agentVerificationCarWorld'
import { captureGameTesterHeadless } from '@/gameTester/headless/gameTesterHeadless'
import { buildGameTesterReportArchive } from '@/gameTester/reports/archive'
import { collectGameTesterDiagnostics } from '@/gameTester/reports/diagnostics'
import { LogicVerificationMcpSession } from './logicVerificationMcpSession'
import {
  handleGameTesterReportExport, loadGameTesterReportDirectory, readGameTesterReportZip, writeGameTesterReport,
} from './gameTesterReportExportServer'

const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex')

async function makeZip(world: unknown, snapshot: { worldHash: string; camera: unknown; simulation: { tick: number } }) {
  const contents: Record<string, Buffer> = {}
  const add = (name: string, value: unknown) => { contents[name] = Buffer.from(JSON.stringify(value)) }
  contents['README.md'] = Buffer.from('Report')
  add('world.json', world)
  add('report.json', { id: 'report', captureIds: ['capture'], type: 'bug', description: 'test' })
  add('diagnostics.json', {})
  add('captures/001/snapshot.json', snapshot)
  add('captures/001/camera.json', snapshot.camera)
  add('captures/001/diagnostics.json', {})
  const files = Object.fromEntries(Object.entries(contents).map(([name, data]) => [name, { bytes: data.length, sha256: hash(data) }]))
  const manifest = { format: 'renn.game-tester-report', version: 1, reportId: 'report', reportPath: 'report.json',
    worldPath: 'world.json', diagnosticsPath: 'diagnostics.json', files, captures: [{ id: 'capture', tick: snapshot.simulation.tick,
      capturedAt: '2026-01-01', worldHash: snapshot.worldHash, worldPath: 'world.json', snapshotPath: 'captures/001/snapshot.json',
      cameraPath: 'captures/001/camera.json', diagnosticsPath: 'captures/001/diagnostics.json', assets: [] }] }
  const zip = new JSZip()
  for (const [name, data] of Object.entries(contents)) zip.file(name, data)
  zip.file('manifest.json', JSON.stringify(manifest))
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

describe('local report handoff', () => {
  it('accepts the browser archive writer output', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    let directory: string | null = null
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
      directory = await writeGameTesterReport(Buffer.from(bytes))
      expect((await loadGameTesterReportDirectory(directory)).snapshot.worldHash).toBe(snapshot.worldHash)
    } finally {
      host.dispose()
      if (directory) await fs.rm(directory, { recursive: true, force: true })
    }
  })

  it('exports, validates and loads a capture through the MCP session', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    const session = new LogicVerificationMcpSession()
    let directory: string | null = null
    try {
      const snapshot = captureGameTesterHeadless(host)
      const zip = await makeZip(host.getWorld(), snapshot)
      expect(readGameTesterReportZip(zip).has('manifest.json')).toBe(true)
      directory = await writeGameTesterReport(zip)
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
      if (directory) await fs.rm(directory, { recursive: true, force: true })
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
  })

  it('rejects remote, cross-origin and unauthenticated requests before reading the body', async () => {
    for (const [remoteAddress, origin, token] of [
      ['192.0.2.1', 'http://localhost:5173', 'renn-dev-mcp-local'],
      ['127.0.0.1', 'http://evil.test', 'renn-dev-mcp-local'],
      ['127.0.0.1', 'http://localhost:5173', 'wrong'],
    ]) {
      const req = { socket: { remoteAddress }, method: 'POST', headers: { origin, host: 'localhost:5173',
        'content-type': 'application/zip', 'x-renn-mcp-dev-token': token } } as unknown as IncomingMessage
      const end = vi.fn()
      const res = { statusCode: 0, setHeader: vi.fn(), end } as unknown as ServerResponse
      await handleGameTesterReportExport(req, res)
      expect(res.statusCode).toBe(400)
      expect(end).toHaveBeenCalledOnce()
    }
  })
})
