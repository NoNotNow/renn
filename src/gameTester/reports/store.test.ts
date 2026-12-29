// @vitest-environment node
import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { describe, expect, it, vi } from 'vitest'
import type { RennWorld } from '@/types/world'
import { gameTesterWorldHash } from '../snapshot'
import { createGameTesterSaveStore } from '../saves/store'
import { createGameTesterReportStore } from './store'
import { collectGameTesterDiagnostics } from './diagnostics'
import type { GameTesterReportCaptureInput } from './types'

function fixture(tick = 32): GameTesterReportCaptureInput {
  const world: RennWorld = { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities: [] }
  const worldHash = gameTesterWorldHash(world)
  const capturedAt = new Date(Date.UTC(2026, 0, 1, 0, 0, tick)).toISOString()
  return {
    payload: {
      world,
      assets: new Map([['asset', new Blob(['image bytes'], { type: 'image/png' })]]),
      snapshot: {
        version: 1, worldId: 'test-world', worldHash, buildId: 'build', capturedAt,
        simulation: { tick, time: tick / 60, entities: [], activeAvatarId: null, scripts: null },
        camera: {
          position: [tick, 10, -5], quaternion: [0, 0, 0, 1], up: [0, 1, 0], fov: 60, aspect: 1.5, focus: null,
        },
        diagnostics: { unsupported: ['seed'] },
      },
    },
    screenshot: new Blob([`capture ${tick}`], { type: 'image/png' }),
    diagnostics: collectGameTesterDiagnostics({ worldId: 'test-world', worldHash, fps: 60 }),
    hud: { health: 80 },
  }
}

const databaseName = () => `game-tester-report-test-${crypto.randomUUID()}`

async function storedCounts(name: string) {
  const db = await openDB(name, 2)
  try { return { worlds: await db.count('worlds'), assets: await db.count('assets'), captures: await db.count('captures') } }
  finally { db.close() }
}

describe('game tester report drafts', () => {
  it('creates a durable draft with its original screenshot, camera, tick, world, assets and diagnostics', async () => {
    const name = databaseName()
    const store = createGameTesterReportStore(name)
    const input = fixture()
    const created = await store.createDraft(input)
    expect(created).toMatchObject({ type: 'bug', description: '', status: 'draft', worldId: 'test-world' })
    const reloaded = createGameTesterReportStore(name)
    const edited = await reloaded.update(created.id, {
      type: 'improvement', title: 'Camera', description: 'Camera cuts through car', expected: 'Clear view',
      actual: 'Obscured view', steps: 'Drive around the corner', priority: 'high', frequency: 'often', tags: ['camera'], status: 'open',
    })
    expect(await reloaded.list()).toEqual([edited])
    const { report, captures } = await createGameTesterReportStore(name).load(created.id)
    expect(report).toMatchObject({ type: 'improvement', description: 'Camera cuts through car', status: 'open', title: 'Camera', tags: ['camera'] })
    expect(captures).toHaveLength(1)
    const [capture] = captures
    expect(capture.id).toBe(report.captureIds[0])
    expect(capture.reportId).toBe(report.id)
    expect(capture.capturedAt).toBe(input.payload.snapshot.capturedAt)
    expect(capture.tick).toBe(32)
    expect(capture.payload.snapshot).toEqual(input.payload.snapshot)
    expect(capture.diagnostics).toEqual(input.diagnostics)
    expect(capture.hud).toEqual({ health: 80 })
    expect(await capture.screenshot?.text()).toBe('capture 32')
    expect(await capture.payload.assets.get('asset')?.text()).toBe('image bytes')
  })

  it('appends independent, immutable captures despite concurrent edits and mutable caller objects', async () => {
    const name = databaseName()
    const store = createGameTesterReportStore(name)
    const original = fixture(20)
    const initial = store.createDraft(original)
    original.payload.snapshot.simulation.tick = 999
    original.payload.world.entities.push({ id: 'later', bodyType: 'static', shape: { type: 'sphere', radius: 1 } })
    original.payload.assets.clear()
    const report = await initial
    const second = { ...fixture(40), screenshot: null }
    await Promise.all([
      store.addCapture(report.id, second),
      createGameTesterReportStore(name).update(report.id, { description: 'Edited while adding' }),
      createGameTesterReportStore(name).addCapture(report.id, fixture(50)),
    ])
    const loaded = await store.load(report.id)
    expect(loaded.report.description).toBe('Edited while adding')
    expect(loaded.captures.map(({ tick }) => tick).sort((a, b) => a - b)).toEqual([20, 40, 50])
    const first = loaded.captures[0]
    expect(first.payload.snapshot.simulation.tick).toBe(20)
    expect(await first.screenshot?.text()).toBe('capture 20')
    expect(first.payload.world.entities).toEqual([])
    expect(first.payload.assets.size).toBe(1)
    expect(loaded.captures.find(({ tick }) => tick === 40)?.screenshot).toBeNull()
    first.payload.world.world.gravity![0] = 123
    first.payload.snapshot.simulation.tick = 123
    expect((await store.load(report.id)).captures[0].payload.world.world.gravity![0]).toBe(0)
    expect((await store.load(report.id)).captures[0].tick).toBe(20)
    expect(await storedCounts(name)).toEqual({ worlds: 1, assets: 1, captures: 3 })
  })

  it('deduplicates unchanged worlds and assets, preserving different bytes and MIME types under the same asset id', async () => {
    const name = databaseName()
    const store = createGameTesterReportStore(name)
    const first = await store.createDraft(fixture())
    const changed = fixture(33)
    changed.payload.world.world.gravity![0] = 1
    changed.payload.snapshot.worldHash = gameTesterWorldHash(changed.payload.world)
    changed.payload.assets.set('asset', new Blob(['changed bytes'], { type: 'image/png' }))
    changed.payload.assets.set('alias', new Blob(['image bytes'], { type: 'application/octet-stream' }))
    const second = await store.createDraft(changed)
    await store.addCapture(first.id, fixture(34))
    expect(await storedCounts(name)).toEqual({ worlds: 2, assets: 2, captures: 3 })
    expect(await (await store.load(first.id)).captures[0].payload.assets.get('asset')?.text()).toBe('image bytes')
    const secondAssets = (await store.load(second.id)).captures[0].payload.assets
    expect(await secondAssets.get('asset')?.text()).toBe('changed bytes')
    expect(secondAssets.get('alias')?.type).toBe('application/octet-stream')
    await store.remove(second.id)
    expect(await storedCounts(name)).toEqual({ worlds: 1, assets: 1, captures: 2 })
    await store.remove(first.id)
    expect(await storedCounts(name)).toEqual({ worlds: 0, assets: 0, captures: 0 })
  })

  it('reuses an in-flight asset hash across saves and reports while owning their data independently', async () => {
    const captures = createGameTesterReportStore(databaseName())
    const saves = createGameTesterSaveStore(databaseName())
    const input = fixture()
    const bytes = vi.spyOn(input.payload.assets.get('asset')!, 'arrayBuffer')
    input.payload.assets.set('alias', new Blob(['image bytes'], { type: 'application/octet-stream' }))
    const [saved, report] = await Promise.all([
      saves.save(input.payload, { name: 'Checkpoint' }),
      captures.createDraft(input),
    ])
    expect(bytes).toHaveBeenCalledTimes(1)

    const savedPayload = (await saves.load(saved.id)).payload
    const loadedSaveBytes = vi.spyOn(savedPayload.assets.get('alias')!, 'arrayBuffer')
    const restoredReport = await captures.createDraft({ ...input, payload: savedPayload })
    expect(loadedSaveBytes).not.toHaveBeenCalled()
    const surviving = (await captures.load(restoredReport.id)).captures[0]
    const loadedReportBytes = vi.spyOn(surviving.payload.assets.get('alias')!, 'arrayBuffer')
    const restoredSave = await saves.save(surviving.payload, { name: 'Restored checkpoint' })
    expect(loadedReportBytes).not.toHaveBeenCalled()

    await saves.remove(saved.id)
    await saves.remove(restoredSave.id)
    const independentlyStored = (await captures.load(report.id)).captures[0]
    expect(independentlyStored.payload.world).toEqual(input.payload.world)
    expect(await independentlyStored.payload.assets.get('asset')?.text()).toBe('image bytes')
    expect(independentlyStored.payload.assets.get('asset')?.type).toBe('image/png')
    expect(await independentlyStored.payload.assets.get('alias')?.text()).toBe('image bytes')
    expect(independentlyStored.payload.assets.get('alias')?.type).toBe('application/octet-stream')
    expect(await independentlyStored.screenshot?.text()).toBe('capture 32')
    expect(savedPayload.assets.get('asset')?.type).toBe('image/png')
    expect(savedPayload.assets.get('alias')?.type).toBe('application/octet-stream')
  })

  it('loads the editor projection without loading referenced worlds or assets', async () => {
    const name = databaseName()
    const store = createGameTesterReportStore(name)
    const input = fixture()
    const report = await store.createDraft(input)
    // Simulate unavailable large asset storage. The report editor can still read its own capture
    // metadata and screenshot; complete reproduction must fail on the missing data.
    const db = await openDB(name, 2)
    await db.clear('assets')
    await db.clear('worlds')
    db.close()
    const view = await store.loadEditor(report.id)
    expect(view.report).toEqual(report)
    expect(view.captures).toHaveLength(1)
    expect(view.captures[0].camera).toEqual(input.payload.snapshot.camera)
    expect(view.captures[0].tick).toBe(input.payload.snapshot.simulation.tick)
    expect(view.captures[0]).not.toHaveProperty('payload')
    expect(await view.captures[0].screenshot?.text()).toBe('capture 32')
    await expect(store.load(report.id)).rejects.toThrow('world data is missing')
  })

  it('rejects mismatched captures and does not create orphaned drafts or payloads', async () => {
    const name = databaseName()
    const store = createGameTesterReportStore(name)
    const bad = fixture()
    bad.payload.snapshot.worldHash = 'wrong'
    await expect(store.createDraft(bad)).rejects.toThrow('world does not match')
    await expect(store.addCapture('deleted-report', fixture())).rejects.toThrow('no longer available')
    expect(await store.list()).toEqual([])
    expect(await storedCounts(name)).toEqual({ worlds: 0, assets: 0, captures: 0 })
  })

  it('rejects mismatched appended captures and retests without altering the report', async () => {
    const name = databaseName()
    const store = createGameTesterReportStore(name)
    const report = await store.createDraft(fixture())
    const bad = fixture(33)
    bad.payload.world.world.gravity![0] = 2
    await expect(store.addCapture(report.id, bad)).rejects.toThrow('world does not match')
    await expect(store.addRetest(report.id, report.captureIds[0]!, bad, 'fixed', 'Verified')).rejects.toThrow('world does not match')
    expect((await store.loadEditor(report.id)).report.captureIds).toEqual(report.captureIds)
    expect(await store.listRetests(report.id)).toEqual([])
    expect(await storedCounts(name)).toEqual({ worlds: 1, assets: 1, captures: 1 })

    bad.payload.snapshot.worldHash = gameTesterWorldHash(bad.payload.world)
    await store.addCapture(report.id, bad)
    expect((await store.loadEditor(report.id)).report.captureIds).toHaveLength(2)
  })

  it('stores independent retests and cleans up only unreferenced data on deletion', async () => {
    const name = databaseName()
    const store = createGameTesterReportStore(name)
    const report = await store.createDraft(fixture(1))
    const originalId = report.captureIds[0]!
    const retest = fixture(2)
    retest.payload.world.world.gravity![0] = 4
    retest.payload.snapshot.worldHash = gameTesterWorldHash(retest.payload.world)
    retest.payload.snapshot.buildId = 'new-build'
    retest.payload.assets.set('asset', new Blob(['new bytes']))
    const created = await store.addRetest(report.id, originalId, retest, 'fixed', '  Verified  ', { createdAt: '2026-01-02T00:00:00.000Z' })
    retest.payload.snapshot.simulation.tick = 999
    const reloaded = createGameTesterReportStore(name)
    const views = await reloaded.listRetests(report.id)
    expect(views).toHaveLength(1)
    expect(views[0]).toMatchObject({ id: created.id, originalCaptureId: originalId, outcome: 'fixed', note: 'Verified',
      buildId: 'new-build', tick: 2, createdAt: '2026-01-02T00:00:00.000Z' })
    expect(views[0]).not.toHaveProperty('payload')
    expect((await reloaded.loadRetest(report.id, created.id)).payload.snapshot.simulation.tick).toBe(2)
    expect((await reloaded.loadCapture(report.id, originalId)).tick).toBe(1)
    expect((await reloaded.loadEditor(report.id)).report.captureIds).toEqual([originalId])
    expect((await reloaded.loadEditor(report.id)).captures[0]?.snapshotIdentity).toMatchObject({ version: 1, buildId: 'build', hasUnsupported: true })
    expect(await storedCounts(name)).toEqual({ worlds: 2, assets: 2, captures: 1 })
    const other = await store.createDraft(fixture(1))
    await store.remove(report.id)
    expect(await store.listRetests(report.id)).toEqual([])
    expect(await storedCounts(name)).toEqual({ worlds: 1, assets: 1, captures: 1 })
    await store.remove(other.id)
    expect(await storedCounts(name)).toEqual({ worlds: 0, assets: 0, captures: 0 })
  })

  it('rejects invalid retests without creating orphaned data', async () => {
    const name = databaseName()
    const store = createGameTesterReportStore(name)
    const report = await store.createDraft(fixture())
    await expect(store.addRetest(report.id, report.captureIds[0]!, fixture(), 'fixed', ' ')).rejects.toThrow('note')
    await expect(store.addRetest(report.id, 'missing', fixture(), 'fixed', 'note')).rejects.toThrow('original')
    await expect(store.addRetest(report.id, report.captureIds[0]!, fixture(), 'fixed', 'note', { createdAt: 'yesterday' })).rejects.toThrow('date')
    await expect(store.loadCapture(report.id, 'missing')).rejects.toThrow('original')
    expect(await store.listRetests(report.id)).toEqual([])
    expect(await storedCounts(name)).toEqual({ worlds: 1, assets: 1, captures: 1 })
  })

  it('upgrades a version-one database without replacing existing reports', async () => {
    const name = databaseName()
    const legacy = await openDB(name, 1, { upgrade(db) {
      db.createObjectStore('reports', { keyPath: 'id' })
      const captures = db.createObjectStore('captures', { keyPath: 'id' })
      captures.createIndex('byWorld', 'worldKey')
      captures.createIndex('byAsset', 'assetHashes', { multiEntry: true })
      db.createObjectStore('worlds')
      db.createObjectStore('assets')
    } })
    await legacy.put('reports', { id: 'legacy', updatedAt: '2026-01-01', captureIds: [] })
    legacy.close()
    const store = createGameTesterReportStore(name)
    expect((await store.list())[0]?.id).toBe('legacy')
    expect(await store.listRetests('legacy')).toEqual([])
  })

  it('keeps an agent note and its timestamp as ordinary report metadata', async () => {
    const name = databaseName()
    const store = createGameTesterReportStore(name)
    const report = await store.createDraft(fixture(), { description: 'Kamera prüfen' })
    expect(report.agentNote).toBeUndefined()
    expect(report.agentResultAt).toBeUndefined()
    const updated = await store.update(report.id, {
      status: 'readyForRetest', agentNote: 'Kollision behoben', agentResultAt: '2026-02-03T04:05:06.000Z',
    })
    expect(updated).toMatchObject({ status: 'readyForRetest', agentNote: 'Kollision behoben', agentResultAt: '2026-02-03T04:05:06.000Z' })
    const reloaded = createGameTesterReportStore(name)
    expect((await reloaded.load(report.id)).report).toMatchObject({
      status: 'readyForRetest', agentNote: 'Kollision behoben', agentResultAt: '2026-02-03T04:05:06.000Z',
    })
    // A plain status change keeps the recorded answer.
    expect(await reloaded.update(report.id, { status: 'resolved' })).toMatchObject({
      status: 'resolved', agentNote: 'Kollision behoben', agentResultAt: '2026-02-03T04:05:06.000Z',
    })
  })
})
