// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { gameTesterWorldHash, type GameTesterSavePayload } from '../snapshot'
import { collectGameTesterDiagnostics } from './diagnostics'
import { gameTesterReportStore } from './store'
import {
  exportGameTesterReports, forgetGameTesterReportSync, gameTesterReportSyncFingerprint, handoffGameTesterReport,
  readGameTesterReportResults, readGameTesterReportSyncFingerprints, readGameTesterReports, syncGameTesterReports,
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

/** Minimal localStorage so the fingerprint skip works in the node test environment. */
function fakeStorage(): Storage {
  const entries = new Map<string, string>()
  return {
    get length() { return entries.size },
    clear: () => { entries.clear() },
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => [...entries.keys()][index] ?? null,
    removeItem: (key: string) => { entries.delete(key) },
    setItem: (key: string, value: string) => { entries.set(key, String(value)) },
  }
}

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
    const summary = await syncGameTesterReports([fresh.id, broken.id, same.id], {
      onProgress: (done, total) => progress.push(`${done}/${total}`),
    })
    expect(summary).toMatchObject({ synced: 1, unchanged: 1, skipped: 0, cancelled: false, paths: ['/projekt/a', '/projekt/b'] })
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

describe('Spiegeln mit kleinen Archiven und ohne Hänger', () => {
  it('ships no asset bytes unless they are requested', async () => {
    const withAsset = {
      ...capture,
      payload: { ...capture.payload, assets: new Map([['baum', new Blob(['asset bytes'], { type: 'image/png' })]]) },
    }
    const report = await gameTesterReportStore.createDraft(withAsset, { description: 'Mit Asset' })
    const plain = readGameTesterReportZip(Buffer.from(await (await exportGameTesterReports([report.id])).blob.arrayBuffer()))
    const manifest = JSON.parse(plain.get('manifest.json')!.toString('utf8')) as {
      assetManifestPath?: string; captures: { assets: { id: string; included: boolean; sha256: string }[] }[]
    }
    expect(manifest.assetManifestPath).toBe('assets.json')
    expect(manifest.captures[0]!.assets).toEqual([{ id: 'baum', sha256: expect.stringMatching(/^[a-f0-9]{64}$/), mimeType: 'image/png', path: expect.stringMatching(/^assets\/[a-f0-9]{64}\.bin$/), included: false }])
    expect([...plain.keys()].some(name => /^assets\/[a-f0-9]{64}\.bin$/.test(name))).toBe(false)
    expect(plain.has('assets.json')).toBe(true)
    expect(JSON.parse(plain.get('assets.json')!.toString('utf8'))).toMatchObject({ source: 'project:fixture' })

    const embedded = readGameTesterReportZip(Buffer.from(await (await exportGameTesterReports([report.id], { includeAssets: true })).blob.arrayBuffer()))
    expect([...embedded.keys()].filter(name => /^assets\/[a-f0-9]{64}\.bin$/.test(name))).toHaveLength(1)
    expect(embedded.has('assets.json')).toBe(false)
  })

  it('names the preparation and sending step of every report', async () => {
    const report = await gameTesterReportStore.createDraft(capture, { description: 'Schritte' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ path: '/projekt/schritte' }), { status: 200 })))
    const steps: string[] = []
    await syncGameTesterReports([report.id], {
      onPrepare: ({ index, total }) => steps.push(`vorbereiten ${index}/${total}`),
      onSend: ({ index, total }) => steps.push(`senden ${index}/${total}`),
      onProgress: (done, total) => steps.push(`fertig ${done}/${total}`),
    })
    expect(steps).toEqual(['vorbereiten 1/1', 'senden 1/1', 'fertig 1/1'])
  })

  it('sends asset bytes when requested after a metadata-only sync', async () => {
    vi.stubGlobal('localStorage', fakeStorage())
    const report = await gameTesterReportStore.createDraft({
      ...capture,
      payload: { ...capture.payload, assets: new Map([['baum', new Blob(['asset bytes'], { type: 'image/png' })]]) },
    }, { description: 'Mit Asset' })
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ path: '/projekt/asset' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await syncGameTesterReports([report.id])).toMatchObject({ synced: 1, skipped: 0 })
    expect(await syncGameTesterReports([report.id], { includeAssets: true })).toMatchObject({ synced: 1, skipped: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const first = readGameTesterReportZip(Buffer.from(await (fetchMock.mock.calls[0]![1].body as Blob).arrayBuffer()))
    const second = readGameTesterReportZip(Buffer.from(await (fetchMock.mock.calls[1]![1].body as Blob).arrayBuffer()))
    expect([...first.keys()].filter(name => /^assets\/[a-f0-9]{64}\.bin$/.test(name))).toHaveLength(0)
    const asset = [...second.entries()].find(([name]) => /^assets\/[a-f0-9]{64}\.bin$/.test(name))
    expect(asset?.[1].toString('utf8')).toBe('asset bytes')
    expect(await syncGameTesterReports([report.id], { includeAssets: true })).toMatchObject({ skipped: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('skips a report whose fingerprint matches and sends it again on force', async () => {
    vi.stubGlobal('localStorage', fakeStorage())
    const report = await gameTesterReportStore.createDraft(capture, { description: 'Gemerkt' })
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ path: '/projekt/gemerkt' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await syncGameTesterReports([report.id])).toMatchObject({ synced: 1, unchanged: 0, skipped: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(readGameTesterReportSyncFingerprints()[report.id]).toBe(gameTesterReportSyncFingerprint(report))

    expect(await syncGameTesterReports([report.id])).toMatchObject({ synced: 0, unchanged: 1, skipped: 1, paths: [], entries: [] })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    expect(await syncGameTesterReports([report.id], { force: true })).toMatchObject({ synced: 1, unchanged: 0, skipped: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(2)

    forgetGameTesterReportSync([report.id])
    expect(readGameTesterReportSyncFingerprints()[report.id]).toBeUndefined()
    await syncGameTesterReports([report.id])
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('ends a stuck request with a German timeout error and keeps the batch going', async () => {
    const hanging = new Promise<Response>(() => { /* never answers */ })
    const fetchMock = vi.fn()
      .mockReturnValueOnce(hanging)
      .mockResolvedValueOnce(new Response(JSON.stringify({ path: '/projekt/danach' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const stuck = await gameTesterReportStore.createDraft(capture, { description: 'Hängt' })
    const next = await gameTesterReportStore.createDraft(capture, { description: 'Läuft weiter' })
    const summary = await syncGameTesterReports([stuck.id, next.id], { requestTimeoutMs: 20 })
    expect(summary.synced).toBe(1)
    expect(summary.paths).toEqual(['/projekt/danach'])
    expect(summary.failed).toHaveLength(1)
    expect(summary.failed[0]?.id).toBe(stuck.id)
    expect(summary.failed[0]?.error).toContain('zu lange gedauert')
  })

  it.each([200, 400])('times out a stalled response body for HTTP %i and continues', async status => {
    let requestSignal: AbortSignal | undefined
    const readBody = vi.fn(() => new Promise<never>((_resolve, reject) => {
      requestSignal?.addEventListener('abort', () => reject(new Error('Body aborted')), { once: true })
    }))
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if (!requestSignal) {
        requestSignal = init.signal ?? undefined
        return { ok: status === 200, status, json: readBody } as unknown as Response
      }
      return new Response(JSON.stringify({ path: '/projekt/danach' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const stuck = await gameTesterReportStore.createDraft(capture, { description: 'Body hängt' })
    const next = await gameTesterReportStore.createDraft(capture, { description: 'Danach' })
    const summary = await syncGameTesterReports([stuck.id, next.id], { requestTimeoutMs: 30 })
    expect(readBody).toHaveBeenCalledOnce()
    expect(requestSignal?.aborted).toBe(true)
    expect(summary).toMatchObject({ synced: 1, cancelled: false, paths: ['/projekt/danach'] })
    expect(summary.failed).toHaveLength(1)
    expect(summary.failed[0]).toMatchObject({ id: stuck.id, error: expect.stringContaining('zu lange gedauert') })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('stops after the current report when the caller aborts', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ path: '/projekt/eins' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const first = await gameTesterReportStore.createDraft(capture, { description: 'Erster' })
    const second = await gameTesterReportStore.createDraft(capture, { description: 'Zweiter' })
    const controller = new AbortController()
    const summary = await syncGameTesterReports([first.id, second.id], {
      signal: controller.signal,
      onSend: ({ index }) => { if (index === 1) controller.abort() },
    })
    expect(summary).toMatchObject({ synced: 1, cancelled: true })
    expect(summary.failed).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const already = new AbortController()
    already.abort()
    const aborted = await syncGameTesterReports([second.id], { signal: already.signal })
    expect(aborted).toMatchObject({ synced: 0, cancelled: true, paths: [] })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
