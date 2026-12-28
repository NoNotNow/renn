// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { gameTesterWorldHash, type GameTesterSavePayload } from '../snapshot'
import { collectGameTesterDiagnostics } from './diagnostics'
import { gameTesterReportStore } from './store'
import { exportGameTesterReports, handoffGameTesterReport, readGameTesterReports } from './handoff'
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
