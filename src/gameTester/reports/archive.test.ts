// @vitest-environment node
import 'fake-indexeddb/auto'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import type { RennWorld } from '@/types/world'
import { readGameTesterReportZip } from '@/agent/gameTesterReportExportServer'
import { validateWorldDocument } from '@/schema/validate'
import { gameTesterWorldHash } from '../snapshot'
import { collectGameTesterDiagnostics } from './diagnostics'
import {
  buildGameTesterReportArchive, readGameTesterReportArchive, GAME_TESTER_REPORT_ARCHIVE_FORMAT,
  type GameTesterReportArchiveAssets, type GameTesterReportArchiveManifest,
} from './archive'
import type { GameTesterReport, GameTesterReportCapture } from './types'

const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+sL1kAAAAASUVORK5CYII=', 'base64'))

function fixture(): { report: GameTesterReport; captures: GameTesterReportCapture[] } {
  const world: RennWorld = { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities: [
    { id: 'mover', bodyType: 'dynamic', mass: 2, position: [1, 2, 3], shape: { type: 'box', width: 1, height: 1, depth: 1 } },
  ] }
  const capture = (id: string, tick: number, world: RennWorld, screenshot: Blob | null, assets: Map<string, Blob>): GameTesterReportCapture => {
    const worldHash = gameTesterWorldHash(world)
    const capturedAt = new Date(Date.UTC(2026, 0, 1, 0, 0, tick)).toISOString()
    return {
      id, reportId: 'report-fixture', capturedAt, tick, screenshot,
      payload: {
        world,
        assets,
        snapshot: {
          version: 1, worldId: 'project:fixture', worldHash, buildId: 'build', capturedAt,
          simulation: {
            tick, time: tick / 60, dt: 1 / 60, entities: [
              { id: 'mover', position: [tick, 2, 3], quaternion: [0, 0, 0, 1], scale: [1, 1, 1], linearVelocity: [1, 0, 0], angularVelocity: [0, 0, 0] },
            ], activeAvatarId: null, scripts: null,
          },
          camera: { position: [tick, 10, -5], quaternion: [0, 0, 0, 1], up: [0, 1, 0], fov: 60, aspect: 1.5, focus: null },
          diagnostics: { unsupported: ['seed not recorded'] },
        },
      },
      diagnostics: collectGameTesterDiagnostics({ worldId: 'project:fixture', worldHash, buildId: 'build', fps: 60 }),
      hud: { health: 80 },
    }
  }
  const first = capture('first', 20, world, new Blob([PNG], { type: 'image/png' }), new Map([
    ['asset/id', new Blob(['original bytes'], { type: 'image/png' })],
    ['asset-alias', new Blob(['original bytes'], { type: 'application/octet-stream' })],
  ]))
  const changed = structuredClone(world)
  changed.world.gravity = [1, -9.81, 0]
  const second = capture('second', 30, changed, null, new Map([
    ['asset/id', new Blob(['replacement bytes'], { type: 'application/octet-stream' })],
    ['asset-alias', new Blob(['original bytes'], { type: 'application/octet-stream' })],
  ]))
  delete second.hud
  const third = capture('third', 40, structuredClone(world), null, new Map())
  const report: GameTesterReport = {
    id: 'report-fixture', type: 'improvement', description: 'Improve visibility', status: 'readyForRetest',
    title: 'Camera', actual: 'Obscured', expected: 'Clear', steps: 'Turn right', tags: ['camera'],
    worldId: first.payload.snapshot.worldId, worldHash: first.payload.snapshot.worldHash, buildId: 'build',
    captureIds: [first.id, second.id, third.id], createdAt: first.capturedAt, updatedAt: third.capturedAt,
  }
  return { report, captures: [first, second, third] }
}

async function archive() {
  const { report, captures } = fixture()
  return buildGameTesterReportArchive(report, captures, [], { includeAssets: true })
}

async function zipFromArchive() {
  return JSZip.loadAsync(await (await archive()).blob.arrayBuffer())
}

async function blobFromZip(zip: JSZip): Promise<Blob> {
  return new Blob([await zip.generateAsync({ type: 'uint8array' })], { type: 'application/zip' })
}

describe('game tester report archive', () => {
  it('round-trips an immutable multi-capture report with independent world versions and asset bytes/MIME', async () => {
    const original = fixture()
    const result = await buildGameTesterReportArchive(original.report, original.captures, [], { includeAssets: true })
    expect(result.filename).toBe('game-tester-report-report-fixture.zip')
    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer())
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as GameTesterReportArchiveManifest
    expect(manifest).toMatchObject({ format: GAME_TESTER_REPORT_ARCHIVE_FORMAT, version: 1, reportId: original.report.id })
    expect(manifest.captures.map(capture => capture.worldPath)).toEqual(['world.json', 'worlds/002.json', 'world.json'])
    expect(manifest.captures[0]?.assets[0]?.path).toBe(manifest.captures[0]?.assets[1]?.path)
    expect(manifest.captures[0]?.assets[0]?.path).not.toBe(manifest.captures[1]?.assets[0]?.path)
    expect(manifest.captures[0]?.screenshotPath).toBe('captures/001/screenshot.png')
    expect(manifest.captures[1]?.screenshotPath).toBeUndefined()
    expect(zip.file('captures/002/hud.json')).toBeNull()
    expect(await zip.file('README.md')!.async('string')).toContain('load_game_tester_snapshot')
    expect(await zip.file('README.md')!.async('string')).toContain('Screenshot nicht verfügbar')
    const imported = await readGameTesterReportArchive(result.blob)
    expect(imported.report).toEqual(original.report)
    expect(imported.fields).toMatchObject({ type: 'improvement', expected: 'Clear', actual: 'Obscured' })
    expect(imported.status).toBe('readyForRetest')
    expect(imported.captures.map(capture => capture.tick)).toEqual([20, 30, 40])
    for (const [index, actual] of imported.captures.entries()) {
      const expected = original.captures[index]!
      expect(actual.id).toBe(expected.id)
      expect(actual.payload.world).toEqual(expected.payload.world)
      expect(actual.payload.snapshot).toEqual(expected.payload.snapshot)
      expect(actual.diagnostics).toEqual(expected.diagnostics)
      expect(actual.hud).toEqual(expected.hud)
      expect(actual.screenshot?.type ?? null).toBe(expected.screenshot?.type ?? null)
      expect(actual.screenshot ? new Uint8Array(await actual.screenshot.arrayBuffer()) : null).toEqual(expected.screenshot ? new Uint8Array(await expected.screenshot.arrayBuffer()) : null)
      expect([...actual.payload.assets.keys()]).toEqual([...expected.payload.assets.keys()])
      for (const [id, blob] of actual.payload.assets) {
        expect(blob.type).toBe(expected.payload.assets.get(id)!.type)
        expect(await blob.text()).toBe(await expected.payload.assets.get(id)!.text())
      }
    }
    imported.captures[0]!.payload.world.world.gravity![0] = 100
    expect(imported.captures[2]!.payload.world.world.gravity![0]).toBe(0)
  })

  it('rejects a tampered snapshot and unknown archive version', async () => {
    const tampered = await zipFromArchive()
    const path = 'captures/001/snapshot.json'
    const source = await tampered.file(path)!.async('string')
    tampered.file(path, source.replace('"tick": 20', '"tick": 21'))
    await expect(readGameTesterReportArchive(await blobFromZip(tampered))).rejects.toThrow('content hash differs')
    const future = await zipFromArchive()
    const manifest = JSON.parse(await future.file('manifest.json')!.async('string'))
    manifest.version = 2
    future.file('manifest.json', JSON.stringify(manifest))
    await expect(readGameTesterReportArchive(await blobFromZip(future))).rejects.toThrow('version')
  })

  it('rejects ZIP traversal and extra files, including entries not referenced by the manifest', async () => {
    const malicious = await zipFromArchive()
    malicious.file('../outside.txt', 'traversal', { createFolders: false })
    await expect(readGameTesterReportArchive(await blobFromZip(malicious))).rejects.toThrow('unsafe or duplicate ZIP path')
    const extra = await zipFromArchive()
    extra.file('unexpected.txt', 'unreferenced data', { createFolders: false })
    await expect(readGameTesterReportArchive(await blobFromZip(extra))).rejects.toThrow('file list differs')
  })

  it('rejects excessive declared decompressed sizes before extracting any ZIP entries', async () => {
    const bytes = new Uint8Array(await (await archive()).blob.arrayBuffer())
    const view = new DataView(bytes.buffer)
    const eocd = bytes.length - 22
    expect(view.getUint32(eocd, true)).toBe(0x06054b50)
    const central = view.getUint32(eocd + 16, true)
    expect(view.getUint32(central, true)).toBe(0x02014b50)
    view.setUint32(central + 24, 0xffffffff, true)
    await expect(readGameTesterReportArchive(new Blob([bytes]))).rejects.toThrow('unsupported ZIP entry or size')
  })

  it('accepts a valid report archive in both readers and rejects malformed directory entries in both', async () => {
    const result = await archive()
    const original = new Uint8Array(await result.blob.arrayBuffer())
    expect(await readGameTesterReportArchive(result.blob)).toBeDefined()
    expect(readGameTesterReportZip(Buffer.from(original)).has('manifest.json')).toBe(true)

    const corruptions = [
      (view: DataView, central: number) => {
        const local = view.getUint32(central + 42, true)
        const method = view.getUint16(central + 10, true)
        view.setUint16(local + 8, method === 0 ? 8 : 0, true)
      },
      (view: DataView, central: number) => view.setUint16(central + 34, 1, true),
      (view: DataView, central: number) => {
        view.setUint16(central + 4, 0x0314, true)
        view.setUint32(central + 38, 0xa0000000, true)
      },
    ]
    for (const corrupt of corruptions) {
      const bytes = original.slice()
      const view = new DataView(bytes.buffer)
      const central = view.getUint32(bytes.length - 22 + 16, true)
      expect(view.getUint32(central, true)).toBe(0x02014b50)
      corrupt(view, central)
      await expect(readGameTesterReportArchive(new Blob([bytes]))).rejects.toThrow()
      expect(() => readGameTesterReportZip(Buffer.from(bytes))).toThrow()
    }
  })

  it('rejects a world mismatch before exporting and missing required files while importing', async () => {
    const original = fixture()
    original.captures[0]!.payload.world.world.gravity![1] = -1
    await expect(buildGameTesterReportArchive(original.report, original.captures)).rejects.toThrow('capture metadata differs')
    const missing = await zipFromArchive()
    missing.remove('captures/001/camera.json')
    await expect(readGameTesterReportArchive(await blobFromZip(missing))).rejects.toThrow('file list differs')
  })

  it('names the referenced assets in assets.json instead of embedding their bytes by default', async () => {
    const { report, captures } = fixture()
    const result = await buildGameTesterReportArchive(report, captures)
    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer())
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as GameTesterReportArchiveManifest
    expect(manifest.assetManifestPath).toBe('assets.json')
    const assets = manifest.captures.flatMap((capture) => capture.assets)
    expect(assets.map((asset) => asset.id)).toEqual(['asset/id', 'asset-alias', 'asset/id', 'asset-alias'])
    for (const asset of assets) {
      expect(asset.included).toBe(false)
      expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/)
      expect(asset.path).toBe(`assets/${asset.sha256}.bin`)
      expect(manifest.files[asset.path]).toBeUndefined()
      expect(zip.file(asset.path)).toBeNull()
    }
    const listing = JSON.parse(await zip.file('assets.json')!.async('string')) as GameTesterReportArchiveAssets
    expect(listing).toMatchObject({
      format: 'renn.game-tester-assets', version: 1, reportId: 'report-fixture', worldId: 'project:fixture', source: 'project:fixture',
    })
    // One entry per distinct asset id and digest: the shared bytes of `asset-alias` appear once.
    expect(listing.assets.map((entry) => `${entry.id}:${entry.path.slice(7, 15)}`)).toHaveLength(3)
    expect(listing.assets.every((entry) => entry.path === `assets/${entry.sha256}.bin`)).toBe(true)
    expect(await zip.file('README.md')!.async('string')).toContain('assets.json')
    // Importing such an archive is valid: it carries no asset bytes but names their source.
    const imported = await readGameTesterReportArchive(result.blob)
    expect(imported.captures.map((capture) => capture.payload.assets.size)).toEqual([0, 0, 0])
  })

  it('embeds asset bytes only when includeAssets is set and still lists them in the manifest', async () => {
    const { report, captures } = fixture()
    const result = await buildGameTesterReportArchive(report, captures, [], { includeAssets: true })
    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer())
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as GameTesterReportArchiveManifest
    expect(manifest.assetManifestPath).toBeUndefined()
    expect(zip.file('assets.json')).toBeNull()
    const assets = manifest.captures.flatMap((capture) => capture.assets)
    expect(assets.every((asset) => asset.included)).toBe(true)
    for (const asset of assets) expect(zip.file(asset.path)).not.toBeNull()
    const imported = await readGameTesterReportArchive(result.blob)
    expect(imported.captures[0]!.payload.assets.size).toBe(2)
    expect(await imported.captures[1]!.payload.assets.get('asset/id')!.text()).toBe('replacement bytes')
  })

  it('keeps a report of the real self_hunt_rebuild world small and fast without assets', async () => {
    const world = JSON.parse(await readFile('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld
    validateWorldDocument(world)
    const worldHash = gameTesterWorldHash(world)
    const capturedAt = '2026-01-01T00:00:00.000Z'
    const tick = 600
    const capture: GameTesterReportCapture = {
      id: 'capture', reportId: 'self-hunt', tick, capturedAt, screenshot: null,
      payload: {
        world, assets: new Map(),
        snapshot: {
          version: 1, worldId: 'example:self_hunt_rebuild', worldHash, buildId: 'build', capturedAt,
          simulation: {
            tick, time: tick / 60, dt: 1 / 60, activeAvatarId: null, scripts: null,
            entities: world.entities.filter((entity) => Array.isArray(entity.position)).map((entity) => ({
              id: entity.id, position: [...entity.position!], quaternion: [0, 0, 0, 1], scale: [1, 1, 1],
              linearVelocity: null, angularVelocity: null,
            })),
          },
          camera: { position: [0, 10, -5], quaternion: [0, 0, 0, 1], up: [0, 1, 0], fov: 60, aspect: 1.5, focus: null },
          diagnostics: { unsupported: [] },
        },
      },
      diagnostics: collectGameTesterDiagnostics({ worldId: 'example:self_hunt_rebuild', worldHash, buildId: 'build', fps: 60 }),
    }
    const report: GameTesterReport = {
      id: 'self-hunt', type: 'bug', description: 'Fahrzeug bleibt an der Mauer hängen', status: 'open',
      createdAt: capturedAt, updatedAt: capturedAt, worldId: 'example:self_hunt_rebuild', worldHash, buildId: 'build',
      captureIds: [capture.id],
    }
    const started = performance.now()
    const { blob } = await buildGameTesterReportArchive(report, [capture])
    const elapsedMs = performance.now() - started
    // Budget readout for the acceptance report; the bounds below keep it honest.
    console.log(`self_hunt_rebuild ohne Assets: ${(blob.size / 1024 ** 2).toFixed(2)} MB in ${Math.round(elapsedMs)} ms`)
    expect(blob.size).toBeLessThan(2 * 1024 * 1024)
    expect(elapsedMs).toBeLessThan(1500)
    const zip = await JSZip.loadAsync(await blob.arrayBuffer())
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as GameTesterReportArchiveManifest
    expect(manifest.captures[0]!.assets).toEqual([])
    expect(Object.keys(manifest.files)).toEqual([
      'README.md', 'report.json', 'diagnostics.json', 'world.json', 'captures/001/snapshot.json',
      'captures/001/camera.json', 'captures/001/diagnostics.json', 'assets.json',
    ])
  })
})
