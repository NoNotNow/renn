// @vitest-environment node
import { createHash } from 'node:crypto'
import JSZip from 'jszip'
import { Vector3 } from 'three'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { LogicVerificationHost } from '@/agent/logicVerificationHost'
import { readGameTesterReportZip } from '@/agent/gameTesterReportExportServer'
import { buildGameTesterReportArchive, readGameTesterReportArchive, type GameTesterReportArchiveManifest } from '@/gameTester/reports/archive'
import { collectGameTesterDiagnostics } from '@/gameTester/reports/diagnostics'
import { verifyGameTesterRetestCompatibility } from '@/gameTester/reports/retestSafety'
import type { GameTesterReport, GameTesterReportCapture } from '@/gameTester/reports/types'
import { restoreBrowserSnapshot } from '@/gameTester/runtime/browserState'
import type { GameTesterSnapshot } from '@/gameTester/snapshot'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import type { RennWorld } from '@/types/world'
import { captureGameTesterHeadless, restoreGameTesterHeadless } from './gameTesterHeadless'

const documentWorld: RennWorld = {
  version: '1.0', world: { gravity: [0, 0, 0] },
  entities: [
    { id: 'owner', bodyType: 'kinematic', shape: { type: 'box', width: .3, height: .3, depth: .3 }, position: [0, 0, 0] },
    { id: 'target', bodyType: 'kinematic', characterController: {}, shape: { type: 'box', width: .3, height: .3, depth: .3 }, position: [2, 0, 0] },
  ],
}
let live: LogicVerificationHost
let world: RennWorld
let saved: GameTesterSnapshot
let cleanSaved: GameTesterSnapshot
let archiveBytes: ArrayBuffer

beforeAll(async () => {
  live = await LogicVerificationHost.create({ world: documentWorld })
  world = live.getWorld()
  cleanSaved = captureGameTesterHeadless(live, { worldId: 'project:grab', buildId: 'build-a' })
  const { physicsWorld } = live.getLiveSceneConfig()
  physicsWorld.updateGrab('owner', { targetId: 'target', localPoint: new Vector3(2, 0, 0), reach: 3, allowKinematic: true, preserveContact: true })
  saved = captureGameTesterHeadless(live, { worldId: 'project:grab', buildId: 'build-a' })
  cleanSaved.capturedAt = saved.capturedAt
  expect(saved.simulation.grabs).toHaveLength(1)
  const capturedAt = saved.capturedAt
  const report: GameTesterReport = {
    id: 'report', type: 'bug', description: 'Grab', status: 'open', captureIds: ['capture'],
    worldId: saved.worldId, worldHash: saved.worldHash, buildId: saved.buildId, createdAt: capturedAt, updatedAt: capturedAt,
  }
  const capture: GameTesterReportCapture = {
    id: 'capture', reportId: report.id, tick: saved.simulation.tick, capturedAt, screenshot: null,
    payload: { world, assets: new Map(), snapshot: saved },
    diagnostics: collectGameTesterDiagnostics({ worldId: saved.worldId, worldHash: saved.worldHash, buildId: saved.buildId }),
  }
  archiveBytes = await (await buildGameTesterReportArchive(report, [capture], [], { includeAssets: false })).blob.arrayBuffer()
})

afterAll(() => live?.dispose())

function handlesFor(host: LogicVerificationHost): SceneRuntimeHandleBag {
  const { world, registry, physicsWorld } = host.getLiveSceneConfig()
  return {
    registryRef: { current: registry }, physicsRef: { current: physicsWorld }, worldRef: { current: world },
    rawKeyboardRef: { current: null }, rawWheelRef: { current: null }, avatarSessionRef: { current: null },
    scriptRunnerRef: { current: null }, cameraCtrlRef: { current: null }, timeRef: { current: 123 },
    activeDebugForcesRef: { current: [] },
  } as unknown as SceneRuntimeHandleBag
}

async function archiveWith(snapshot: GameTesterSnapshot): Promise<Blob> {
  const zip = await JSZip.loadAsync(archiveBytes)
  const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as GameTesterReportArchiveManifest
  const path = manifest.captures[0]!.snapshotPath
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot))
  zip.file(path, bytes, { createFolders: false })
  manifest.files[path] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  zip.file('manifest.json', JSON.stringify(manifest), { createFolders: false })
  return new Blob([await zip.generateAsync({ type: 'uint8array' })], { type: 'application/zip' })
}

describe('shared socket grab preflight', () => {
  it.each([
    ['null list', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'grabs', null) }],
    ['non-array list', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'grabs', {}) }],
    ['missing owner', (s: GameTesterSnapshot) => { s.simulation.grabs![0]!.ownerId = 'missing' }],
    ['missing target', (s: GameTesterSnapshot) => { s.simulation.grabs![0]!.targetId = 'missing' }],
    ['self target', (s: GameTesterSnapshot) => { s.simulation.grabs![0]!.targetId = 'owner' }],
    ['duplicate grab', (s: GameTesterSnapshot) => { s.simulation.grabs!.push(structuredClone(s.simulation.grabs![0]!)) }],
    ['short anchor', (s: GameTesterSnapshot) => { Reflect.set(s.simulation.grabs![0]!, 'anchor1', [0, 1]) }],
    ['non-finite anchor', (s: GameTesterSnapshot) => { s.simulation.grabs![0]!.anchor2[0] = NaN }],
    ['zero rotation', (s: GameTesterSnapshot) => { s.simulation.grabs![0]!.frame1 = [0, 0, 0, 0] }],
    ['invalid contacts flag', (s: GameTesterSnapshot) => { Reflect.set(s.simulation.grabs![0]!, 'contactsEnabled', 'false') }],
    ['invalid borrowed body type', (s: GameTesterSnapshot) => { Reflect.set(s.simulation.grabs![0]!.motion!, 'originalBodyType', 99) }],
  ] as const)('rejects %s before touching browser or headless state and on import/retest', async (_label, mutate) => {
    const snapshot = structuredClone(saved)
    mutate(snapshot)
    const { registry, physicsWorld } = live.getLiveSceneConfig()
    const existing = physicsWorld.captureGameTesterGrabs()
    const restoreGrabs = vi.spyOn(physicsWorld, 'restoreGameTesterGrabs')
    const setPosition = vi.spyOn(registry, 'setPosition')
    const create = vi.spyOn(LogicVerificationHost, 'create').mockRejectedValue(new Error('Host must not be created'))
    const handles = handlesFor(live)
    try {
      expect(restoreBrowserSnapshot(handles, null, snapshot)).toMatchObject({ ok: false, fatal: true, warnings: ['Invalid socket grab state'] })
      expect(restoreGrabs).not.toHaveBeenCalled()
      expect(setPosition).not.toHaveBeenCalled()
      expect(handles.timeRef.current).toBe(123)
      expect(physicsWorld.captureGameTesterGrabs()).toEqual(existing)
      const restored = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot })
      expect(restored).toMatchObject({ ok: false, host: null, warnings: ['Invalid socket grab state'] })
      expect(create).not.toHaveBeenCalled()
      expect(await verifyGameTesterRetestCompatibility({ world, assets: new Map(), snapshot }, {
        world, assets: new Map(), worldId: saved.worldId, buildId: saved.buildId,
      })).toMatchObject({ status: 'blocked' })
      const blob = await archiveWith(snapshot)
      await expect(readGameTesterReportArchive(blob)).rejects.toThrow()
      const bytes = Buffer.from(await blob.arrayBuffer())
      expect(() => readGameTesterReportZip(bytes)).toThrow()
    } finally { create.mockRestore(); setPosition.mockRestore(); restoreGrabs.mockRestore() }
  })

  it.each(['active', 'empty', 'legacy'] as const)('accepts %s grab data', async (kind) => {
    const snapshot = structuredClone(kind === 'active' ? saved : cleanSaved)
    if (kind === 'empty') snapshot.simulation.grabs = []
    if (kind === 'legacy') delete snapshot.simulation.grabs
    const result = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot })
    const browser = await LogicVerificationHost.create({ world })
    try {
      expect(result.ok, result.warnings.join(', ')).toBe(true)
      expect(result.host!.getLiveSceneConfig().physicsWorld.getGrabbedEntityId('owner')).toBe(kind === 'active' ? 'target' : undefined)
      expect(restoreBrowserSnapshot(handlesFor(browser), null, snapshot).ok).toBe(true)
      expect(browser.getLiveSceneConfig().physicsWorld.getGrabbedEntityId('owner')).toBe(kind === 'active' ? 'target' : undefined)
      const blob = await archiveWith(snapshot)
      expect((await readGameTesterReportArchive(blob)).captures[0]!.payload.snapshot.simulation.grabs).toEqual(snapshot.simulation.grabs)
      const bytes = Buffer.from(await blob.arrayBuffer())
      expect(() => readGameTesterReportZip(bytes)).not.toThrow()
      expect(await verifyGameTesterRetestCompatibility({ world, assets: new Map(), snapshot }, {
        world, assets: new Map(), worldId: saved.worldId, buildId: saved.buildId,
      })).toMatchObject({ status: 'compatible' })
    } finally { browser.dispose(); result.host?.dispose() }
  })
})
