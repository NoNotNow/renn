// @vitest-environment node
import { createHash } from 'node:crypto'
import JSZip from 'jszip'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { LogicVerificationHost } from '@/agent/logicVerificationHost'
import { readGameTesterReportZip } from '@/agent/gameTesterReportExportServer'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import type { RennWorld } from '@/types/world'
import { restoreGameTesterHeadless } from './headless/gameTesterHeadless'
import { buildGameTesterReportArchive, readGameTesterReportArchive, type GameTesterReportArchiveManifest } from './reports/archive'
import { collectGameTesterDiagnostics } from './reports/diagnostics'
import { verifyGameTesterRetestCompatibility } from './reports/retestSafety'
import type { GameTesterReport, GameTesterReportCapture } from './reports/types'
import { restoreBrowserSnapshot } from './runtime/browserState'
import { gameTesterWorldHash, type GameTesterSnapshot } from './snapshot'

const world: RennWorld = {
  version: '1.0', world: { gravity: [0, 0, 0] },
  entities: [{ id: 'box', bodyType: 'static', shape: { type: 'box', width: 1, height: 1, depth: 1 }, position: [1, 2, 3] }],
}
const worldHash = gameTesterWorldHash(world)
const capturedAt = '2026-01-01T00:00:00.000Z'
const current = { world, assets: new Map<string, Blob>(), worldId: 'project:fixture', buildId: 'build-a' }

function legacySnapshot(): GameTesterSnapshot {
  return {
    version: 1, worldId: current.worldId, worldHash, buildId: current.buildId, capturedAt,
    simulation: {
      tick: 0, time: 0, activeAvatarId: null, scripts: null,
      entities: [{ id: 'box', position: [1, 2, 3], quaternion: [0, 0, 0, 1], scale: [1, 1, 1], linearVelocity: null, angularVelocity: null }],
    },
    camera: null, diagnostics: { unsupported: [] },
  }
}

function validInput(): NonNullable<GameTesterSnapshot['simulation']['input']> {
  return {
    keys: { w: true, a: false, s: false, d: false, space: false, shift: false, arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false },
    wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
    lookYaw: .25, touch: { steer: .3, drive: -.5 },
  }
}

let archiveBytes: ArrayBuffer
beforeAll(async () => {
  const report: GameTesterReport = {
    id: 'report', type: 'bug', description: 'Snapshot', status: 'open', captureIds: ['capture'],
    worldId: current.worldId, worldHash, buildId: current.buildId, createdAt: capturedAt, updatedAt: capturedAt,
  }
  const capture: GameTesterReportCapture = {
    id: 'capture', reportId: report.id, tick: 0, capturedAt, screenshot: null,
    payload: { world, assets: new Map(), snapshot: legacySnapshot() },
    diagnostics: collectGameTesterDiagnostics({ worldId: current.worldId, worldHash, buildId: current.buildId }),
  }
  archiveBytes = await (await buildGameTesterReportArchive(report, [capture], [], { includeAssets: false })).blob.arrayBuffer()
})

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

function handlesFor(host: LogicVerificationHost): SceneRuntimeHandleBag {
  const { registry, physicsWorld } = host.getLiveSceneConfig()
  return {
    registryRef: { current: registry }, physicsRef: { current: physicsWorld },
    rawKeyboardRef: { current: null }, rawWheelRef: { current: null }, avatarSessionRef: { current: null },
    scriptRunnerRef: { current: null }, cameraCtrlRef: { current: null }, timeRef: { current: 0 },
    activeDebugForcesRef: { current: [] },
  } as unknown as SceneRuntimeHandleBag
}

describe('shared Game Tester snapshot preflight', () => {
  it.each([
    ['unsupported version', (s: GameTesterSnapshot) => { Reflect.set(s, 'version', 999) }],
    ['short position', (s: GameTesterSnapshot) => { Object.assign(s.simulation.entities[0]!, { position: [1, 2] }) }],
    ['long scale', (s: GameTesterSnapshot) => { Object.assign(s.simulation.entities[0]!, { scale: [1, 1, 1, 1] }) }],
    ['zero quaternion', (s: GameTesterSnapshot) => { s.simulation.entities[0]!.quaternion = [0, 0, 0, 0] }],
    ['overflowing quaternion', (s: GameTesterSnapshot) => { s.simulation.entities[0]!.quaternion = [1e300, 0, 0, 1] }],
    ['invalid velocity', (s: GameTesterSnapshot) => { Object.assign(s.simulation.entities[0]!, { linearVelocity: [0, 'bad', 0] }) }],
    ['duplicate entity', (s: GameTesterSnapshot) => { s.simulation.entities.push(structuredClone(s.simulation.entities[0]!)) }],
    ['invalid sleeping flag', (s: GameTesterSnapshot) => { Object.assign(s.simulation.entities[0]!, { sleeping: 'false' }) }],
    ['invalid sensor flag', (s: GameTesterSnapshot) => { Object.assign(s.simulation.entities[0]!, { colliderSensor: 1 }) }],
    ['invalid transition flag', (s: GameTesterSnapshot) => { Object.assign(s.simulation.entities[0]!, { vehicleTransitionLocked: null }) }],
    ['invalid timestep', (s: GameTesterSnapshot) => { s.simulation.dt = -1 }],
    ['negative transformer frame index', (s: GameTesterSnapshot) => { s.simulation.nextTransformerFrameIndex = -1 }],
    ['fractional transformer frame index', (s: GameTesterSnapshot) => { s.simulation.nextTransformerFrameIndex = 1.5 }],
    ['invalid avatar id', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'activeAvatarId', 12) }],
    ['invalid diagnostics', (s: GameTesterSnapshot) => { Reflect.set(s.diagnostics, 'unsupported', 'not an array') }],
    ['invalid entity list', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'entities', null) }],
    ['missing script fields', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'scripts', {}) }],
    ['invalid script score', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'scripts', { score: 'bad', damage: 0, timers: [] }) }],
    ['invalid script damage', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'scripts', { score: 0, damage: null, timers: [] }) }],
    ['invalid script timers', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'scripts', { score: 0, damage: 0, timers: {} }) }],
    ['invalid script timer entry', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'scripts', { score: 0, damage: 0, timers: [{ entityId: 'box', scriptId: 'tick', elapsed: -1 }] }) }],
    ['invalid script warnings', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'scripts', { score: 0, damage: 0, timers: [], unsupported: [1] }) }],
    ['invalid transformer list', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'transformers', {}) }],
    ['invalid transformer stage', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'transformers', [{ entityId: 'box', stackIndex: 0, type: 'custom', enabled: 'yes', custom: null }]) }],
    ['invalid transformer index', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'transformers', [{ entityId: 'box', stackIndex: -1, type: 'custom', enabled: false, custom: null }]) }],
    ['null input', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'input', null) }],
    ['missing input keys', (s: GameTesterSnapshot) => { Reflect.set(s.simulation, 'input', { wheel: validInput().wheel }) }],
    ['non-boolean input key', (s: GameTesterSnapshot) => { const input = validInput(); Reflect.set(input.keys, 'arrowUp', 'true'); s.simulation.input = input }],
    ['invalid wheel delta', (s: GameTesterSnapshot) => { const input = validInput(); input.wheel.deltaX = NaN; s.simulation.input = input }],
    ['missing wheel delta', (s: GameTesterSnapshot) => { const input = validInput(); Reflect.deleteProperty(input.wheel, 'mouseWheelDelta'); s.simulation.input = input }],
    ['invalid look yaw', (s: GameTesterSnapshot) => { const input = validInput(); input.lookYaw = Infinity; s.simulation.input = input }],
    ['invalid touch drive', (s: GameTesterSnapshot) => { const input = validInput(); Reflect.set(input.touch!, 'drive', 'bad'); s.simulation.input = input }],
    ['missing touch axis', (s: GameTesterSnapshot) => { const input = validInput(); Reflect.deleteProperty(input.touch!, 'steer'); s.simulation.input = input }],
  ] as const)('rejects %s before touching browser or headless state and on import/retest', async (_label, mutate) => {
    const snapshot = legacySnapshot()
    mutate(snapshot)
    const original = structuredClone(snapshot)
    const getAllPoses = vi.fn()
    const restoreGrabs = vi.fn()
    const handles = {
      registryRef: { current: { getAllPoses } }, physicsRef: { current: { restoreGameTesterGrabs: restoreGrabs } },
      timeRef: { current: 123 }, activeDebugForcesRef: { current: ['unchanged'] },
    } as unknown as SceneRuntimeHandleBag
    const create = vi.spyOn(LogicVerificationHost, 'create').mockRejectedValue(new Error('Host must not be created'))
    try {
      expect(restoreBrowserSnapshot(handles, null, snapshot)).toMatchObject({ ok: false, fatal: true })
      expect(getAllPoses).not.toHaveBeenCalled()
      expect(restoreGrabs).not.toHaveBeenCalled()
      expect(handles.timeRef.current).toBe(123)
      expect(handles.activeDebugForcesRef.current).toEqual(['unchanged'])
      const restored = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot })
      expect(restored).toMatchObject({ ok: false, host: null })
      expect(create).not.toHaveBeenCalled()
      expect(await verifyGameTesterRetestCompatibility({ world, assets: new Map(), snapshot }, current)).toMatchObject({ status: 'blocked' })
      const blob = await archiveWith(snapshot)
      await expect(readGameTesterReportArchive(blob)).rejects.toThrow()
      const bytes = Buffer.from(await blob.arrayBuffer())
      expect(() => readGameTesterReportZip(bytes)).toThrow()
      expect(snapshot).toEqual(original)
    } finally { create.mockRestore() }
  })

  it('accepts a legacy snapshot without optional flags or timestep', async () => {
    const snapshot = legacySnapshot()
    const restored = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot })
    try {
      expect(restored.ok, restored.warnings.join(', ')).toBe(true)
      expect(restored.host).not.toBeNull()
      expect(restoreBrowserSnapshot(handlesFor(restored.host!), null, snapshot).ok).toBe(true)
      expect(await verifyGameTesterRetestCompatibility({ world, assets: new Map(), snapshot }, current)).toMatchObject({ status: 'compatible' })
      const blob = await archiveWith(snapshot)
      expect((await readGameTesterReportArchive(blob)).captures[0]!.payload.snapshot).toEqual(snapshot)
      expect(() => readGameTesterReportZip(Buffer.from(archiveBytes))).not.toThrow()
    } finally { restored.host?.dispose() }
  })

  it('accepts a complete optional input record', async () => {
    const snapshot = legacySnapshot()
    snapshot.simulation.input = validInput()
    const blob = await archiveWith(snapshot)
    expect((await readGameTesterReportArchive(blob)).captures[0]!.payload.snapshot.simulation.input).toEqual(validInput())
    const bytes = Buffer.from(await blob.arrayBuffer())
    expect(() => readGameTesterReportZip(bytes)).not.toThrow()
    expect(await verifyGameTesterRetestCompatibility({ world, assets: new Map(), snapshot }, current)).toMatchObject({ status: 'compatible' })
    const restored = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot })
    try {
      expect(restored.ok, restored.warnings.join(', ')).toBe(true)
      expect(restoreBrowserSnapshot(handlesFor(restored.host!), null, snapshot).ok).toBe(true)
    } finally { restored.host?.dispose() }
  })

  it('accepts boolean entity flags in report imports and retest checks', async () => {
    const snapshot = legacySnapshot()
    Object.assign(snapshot.simulation.entities[0]!, { sleeping: false, colliderSensor: false, vehicleTransitionLocked: true })
    const blob = await archiveWith(snapshot)
    expect((await readGameTesterReportArchive(blob)).captures[0]!.payload.snapshot).toEqual(snapshot)
    const bytes = Buffer.from(await blob.arrayBuffer())
    expect(() => readGameTesterReportZip(bytes)).not.toThrow()
    expect(await verifyGameTesterRetestCompatibility({ world, assets: new Map(), snapshot }, current)).toMatchObject({ status: 'compatible' })
  })

  it('accepts a complete empty script and transformer envelope', async () => {
    const snapshot = legacySnapshot()
    snapshot.simulation.scripts = { score: 0, damage: 0, timers: [], contexts: [], unsupported: [], vehicleAnimations: [] }
    snapshot.simulation.transformers = []
    const blob = await archiveWith(snapshot)
    expect((await readGameTesterReportArchive(blob)).captures[0]!.payload.snapshot).toEqual(snapshot)
    const bytes = Buffer.from(await blob.arrayBuffer())
    expect(() => readGameTesterReportZip(bytes)).not.toThrow()
    expect(await verifyGameTesterRetestCompatibility({ world, assets: new Map(), snapshot }, current)).toMatchObject({ status: 'compatible' })
    const restored = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot })
    try { expect(restored.ok, restored.warnings.join(', ')).toBe(true) }
    finally { restored.host?.dispose() }
  })

  it('keeps malformed character state a browser partial restore', async () => {
    const snapshot = legacySnapshot()
    snapshot.simulation.entities[0]!.characterGetUp = { phase: 'waiting', time: -1, weight: 1 }
    const host = await LogicVerificationHost.create({ world })
    let restored: LogicVerificationHost | null = null
    try {
      const browser = restoreBrowserSnapshot(handlesFor(host), null, snapshot)
      expect(browser).toMatchObject({ ok: false, warnings: expect.arrayContaining(['Invalid get-up state for box']) })
      expect(browser.fatal).toBeUndefined()
      const result = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot })
      restored = result.host
      expect(result).toMatchObject({ ok: false, host: null, warnings: expect.arrayContaining(['Invalid get-up state for box']) })
      await expect(readGameTesterReportArchive(await archiveWith(snapshot))).rejects.toThrow()
      expect(await verifyGameTesterRetestCompatibility({ world, assets: new Map(), snapshot }, current)).toMatchObject({ status: 'blocked' })
    } finally { restored?.dispose(); host.dispose() }
  })
})
