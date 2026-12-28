// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { gameTesterWorldHash, type GameTesterSavePayload } from '../snapshot'
import { collectGameTesterDiagnostics } from './diagnostics'
import { gameTesterReportStore } from './store'
import {
  exportGameTesterReports, handoffGameTesterReport, readGameTesterReportResults, readGameTesterReports, syncGameTesterReports,
} from './handoff'
import { readGameTesterReportZip } from '../../agent/gameTesterReportExportServer'

const world: GameTesterSavePayload['world'] = { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities: [] }
const worldHash = gameTesterWorldHash(world)
const capture = {
  payload: { world, assets: new Map<string, Blob>(), snapshot: {
    version: 1 as const, worldId: 'project:fixture', worldHash, buildId: 'build', capturedAt: '2026-01-01T00:00:00.000Z',
    simulation: { tick: 1, time: 1 / 60, entities: [], activeAvatarId: null, scripts: null },
    camera: null, diagnostics: { unsupported: [] },
  } },
  screenshot: null,
  diagnostics: collectGameTesterDiagnostics({ worldId: 'project:fixture', worldHash, buildId: 'build' }),
}

afterEach(async () => {
  vi.unstubAllGlobals()
  for (const report of await gameTesterReportStore.list()) await gameTesterReportStore.remove(report.id)
})

describe('Spieltester-Berichtsübergabe', () => {
  it('exports and imports a selection without changing the original reports', async () => {
    const first = await gameTesterReportStore.createDraft(capture, { description: 'Erster Bericht' })
    const second = await gameTesterReportStore.createDraft(capture, { description: 'Zweiter Bericht' })
    const { blob } = await exportGameTesterReports([first.id, second.id])
    const imported = await readGameTesterReports(blob)
    expect(imported.map(item => item.report.id)).toEqual([first.id, second.id])
    const copy = await gameTesterReportStore.importReport(imported[0]!.report, imported[0]!.captures)
    expect(copy.id).not.toBe(first.id)
    expect(copy.createdAt).toBe(first.createdAt)
    expect((await gameTesterReportStore.load(copy.id)).captures[0]?.payload.snapshot).toEqual(capture.payload.snapshot)
    expect(await gameTesterReportStore.list()).toHaveLength(3)
  })

  it('returns a fallback when the local export service is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    expect(await handoffGameTesterReport(new Blob(['zip']))).toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ path: '/tmp/report-123456' }), { status: 200 })))
    expect(await handoffGameTesterReport(new Blob(['zip']))).toBe('/tmp/report-123456')
  })

  it('exports retest observations with their original capture references and dates', async () => {
    const report = await gameTesterReportStore.createDraft(capture, { description: 'Kamera prüfen' })
    const createdAt = '2026-01-02T00:00:00.000Z'
    await gameTesterReportStore.addRetest(report.id, report.captureIds[0]!, capture, 'fixed', 'Jetzt sichtbar', { createdAt })
    const { blob } = await exportGameTesterReports([report.id])
    const bytes = Buffer.from(await blob.arrayBuffer())
    const files = readGameTesterReportZip(bytes)
    expect(files.has('retests/001/snapshot.json')).toBe(true)
    const [imported] = await readGameTesterReports(blob)
    expect(imported?.retests[0]).toMatchObject({ originalCaptureId: report.captureIds[0], outcome: 'fixed', note: 'Jetzt sichtbar', createdAt })
    expect(imported?.retests[0]?.payload.snapshot).toEqual(capture.payload.snapshot)
  })
})

describe('Spiegeln und Ergebnis-Rücklesen', () => {
  it('summarises a sync per report and keeps going after one failure', async () => {
    const fresh = await gameTesterReportStore.createDraft(capture, { description: 'Neu' })
    const same = await gameTesterReportStore.createDraft(capture, { description: 'Unverändert' })
    const broken = await gameTesterReportStore.createDraft(capture, { description: 'Abgelehnt' })
    const responses = [
      new Response(JSON.stringify({ path: '/projekt/a', reportId: fresh.id, unchanged: false }), { status: 200 }),
      new Response(JSON.stringify({ error: 'Report ZIP exceeds size limit' }), { status: 400 }),
      new Response(JSON.stringify({ path: '/projekt/b', reportId: same.id, unchanged: true }), { status: 200 }),
    ]
    const requests: string[] = []
    const inits: RequestInit[] = []
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => { requests.push(url); inits.push(init); return responses.shift()! })
    vi.stubGlobal('fetch', fetchMock)
    const progress: string[] = []
    const summary = await syncGameTesterReports([fresh.id, broken.id, same.id], (done, total) => progress.push(`${done}/${total}`))
    expect(summary).toMatchObject({ synced: 1, unchanged: 1, paths: ['/projekt/a', '/projekt/b'] })
    expect(summary.entries).toEqual([
      { id: fresh.id, path: '/projekt/a', unchanged: false },
      { id: same.id, path: '/projekt/b', unchanged: true },
    ])
    expect(summary.failed).toHaveLength(1)
    expect(summary.failed[0]?.id).toBe(broken.id)
    expect(summary.failed[0]?.error).toContain('exceeds size limit')
    expect(progress).toEqual(['1/3', '2/3', '3/3'])
    expect(requests).toEqual([
      '/__renn-agent/dev/game-tester-report', '/__renn-agent/dev/game-tester-report', '/__renn-agent/dev/game-tester-report',
    ])
    expect(inits[0]).toMatchObject({ method: 'POST', headers: { 'X-Renn-Mcp-Dev-Token': 'renn-dev-mcp-local' } })
  })

  it('reports every report as failed when the local service is unreachable', async () => {
    const report = await gameTesterReportStore.createDraft(capture, { description: 'Offline' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const summary = await syncGameTesterReports([report.id])
    expect(summary).toMatchObject({ synced: 0, unchanged: 0, paths: [], entries: [] })
    expect(summary.failed).toHaveLength(1)
    expect(summary.failed[0]?.error).toContain('nicht verfügbar')
    await expect(syncGameTesterReports([])).rejects.toThrow('mindestens einen Bericht')
  })

  it('reads agent results and drops invalid entries', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [
      { reportId: 'a', status: 'readyForRetest', note: '  Behoben  ', commit: ' abc123 ', updatedAt: '2026-01-01T00:00:00.000Z', folder: 'a-123456789012' },
      { reportId: 'b', status: 'open', folder: 'b-123456789012' },
      { reportId: 'c', status: 'resolved' },
      { reportId: 'd', status: 'resolved', note: 'x'.repeat(2001), folder: 'd-123456789012' },
    ] }), { status: 200 })))
    expect(await readGameTesterReportResults()).toEqual([
      { reportId: 'a', status: 'readyForRetest', note: 'Behoben', commit: 'abc123', updatedAt: '2026-01-01T00:00:00.000Z', folder: 'a-123456789012' },
    ])
  })

  it('throws a German error when the read-back service is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    await expect(readGameTesterReportResults()).rejects.toThrow('nicht verfügbar')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 400 })))
    await expect(readGameTesterReportResults()).rejects.toThrow('nicht verfügbar')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('kein JSON', { status: 200 })))
    await expect(readGameTesterReportResults()).rejects.toThrow('keine gültige Antwort')
  })
})
