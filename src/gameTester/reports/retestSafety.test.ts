// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { RennWorld } from '@/types/world'
import { gameTesterWorldHash, type GameTesterSavePayload } from '../snapshot'
import { GAME_TESTER_REPORT_PRIVACY_WARNING } from './privacy'
import { checkGameTesterRetestIdentity, verifyGameTesterRetestCompatibility, type GameTesterRetestCurrentWorld } from './retestSafety'

function fixture(): { payload: GameTesterSavePayload; current: GameTesterRetestCurrentWorld } {
  const world: RennWorld = {
    version: '1.0', world: { gravity: [0, -9.81, 0] },
    assets: { texture: { type: 'texture', path: 'image.png' } },
    entities: [{ id: 'mover', bodyType: 'dynamic', mass: 2, position: [1, 2, 3], shape: { type: 'box', width: 1, height: 1, depth: 1 }, material: { map: 'texture' } }],
  }
  const worldHash = gameTesterWorldHash(world)
  const payload: GameTesterSavePayload = {
    world, assets: new Map([['texture', new Blob(['image bytes'], { type: 'image/png' })]]),
    snapshot: {
      version: 1, worldId: 'project:fixture', worldHash, buildId: 'build-a', capturedAt: '2026-01-01T00:00:00Z',
      simulation: {
        tick: 20, time: 20 / 60, dt: 1 / 60, entities: [
          { id: 'mover', position: [2, 3, 4], quaternion: [0, 0, 0, 1], scale: [1, 1, 1], linearVelocity: [1, 0, 0], angularVelocity: [0, 0, 0] },
        ], activeAvatarId: null, scripts: { score: 0, damage: 0, timers: [], contexts: [] }, transformers: [],
      },
      camera: { position: [0, 5, 10], quaternion: [0, 0, 0, 1], up: [0, 1, 0], fov: 50, aspect: 1.5, focus: null },
      diagnostics: { unsupported: ['Some runtime state is unsupported or could not be captured.'], reportPrivacy: { runtimeStateRedacted: false } },
    },
  }
  const current: GameTesterRetestCurrentWorld = {
    // Canonical equality ignores object key insertion order while preserving array order.
    world: { assets: structuredClone(world.assets), entities: structuredClone(world.entities), world: structuredClone(world.world), version: world.version },
    assets: new Map([['texture', new Blob(['image bytes'], { type: 'image/png' })], ['unrelated', new Blob(['unused'])]]),
    worldId: payload.snapshot.worldId, buildId: payload.snapshot.buildId,
  }
  return { payload, current }
}

async function check(patch: (payload: GameTesterSavePayload, current: GameTesterRetestCurrentWorld) => void = () => {}) {
  const { payload, current } = fixture()
  patch(payload, current)
  return verifyGameTesterRetestCompatibility(payload, current)
}

describe('retest identity preview', () => {
  const identity = { worldId: 'fixture', worldHash: 'fnv1a32:12345678', buildId: 'build-a' }

  it('is provisional and requests explicit confirmation for another build with matching content', () => {
    expect(checkGameTesterRetestIdentity(identity, identity)).toMatchObject({ status: 'compatible', verified: false, ok: true, requiresConfirmation: false })
    expect(checkGameTesterRetestIdentity(identity, { ...identity, buildId: 'build-b' })).toMatchObject({ status: 'confirmationRequired', verified: false, ok: true, requiresConfirmation: true })
  })

  it('does not silently accept identical dirty or unknown builds', () => {
    const dirty = { ...identity, buildId: 'abcd1234+dirty' }
    expect(checkGameTesterRetestIdentity(dirty, dirty)).toMatchObject({ status: 'confirmationRequired', requiresConfirmation: true })
    const unknown = { ...identity, buildId: 'unknown' }
    expect(checkGameTesterRetestIdentity(unknown, unknown)).toMatchObject({ status: 'blocked', ok: false })
    expect(checkGameTesterRetestIdentity(identity, { ...identity, buildId: null })).toMatchObject({ status: 'blocked', ok: false })
  })

  it('blocks known version, hash, privacy and clock problems without reading assets', () => {
    const original = { ...identity, version: 99, tick: -1, runtimeStateRedacted: true }
    const result = checkGameTesterRetestIdentity(original, { ...identity, worldHash: 'fnv1a32:00000000' })
    expect(result).toMatchObject({ status: 'blocked', verified: false })
    expect(result.reasons).toHaveLength(4)
  })
})

describe('full retest safety verification', () => {
  it.each([
    ['short position', { position: [1, 2] }],
    ['long quaternion', { quaternion: [0, 0, 0, 1, 2] }],
    ['zero quaternion', { quaternion: [0, 0, 0, 0] }],
    ['zero up', { up: [0, 0, 0] }],
    ['invalid projection type', { projection: { type: 'orthographic', near: .1, far: 100, zoom: 1 } }],
    ['null projection', { projection: null }],
    ['reversed planes', { projection: { type: 'perspective', near: 5, far: 4, zoom: 1 } }],
    ['invalid zoom', { projection: { type: 'perspective', near: .1, far: 100, zoom: 0 } }],
    ['malformed follow smoothing', { smoothedFollowTarget: [0, 1] }],
  ])('blocks a capture with %s', async (_label, patch) => {
    const result = await check(payload => { Object.assign(payload.snapshot.camera!, patch) })
    expect(result).toMatchObject({ status: 'blocked', ok: false, reasons: expect.arrayContaining([expect.stringContaining('Kameraperspektive')]) })
  })

  it('accepts both legacy and valid projected camera snapshots', async () => {
    expect(await check()).toMatchObject({ status: 'compatible' })
    expect(await check(payload => {
      payload.snapshot.camera!.projection = { type: 'perspective', near: .1, far: 1000, zoom: 1.5 }
    })).toMatchObject({ status: 'compatible' })
  })

  it('accepts equal canonical world and referenced bytes while ignoring unrelated library assets', async () => {
    const { payload, current } = fixture()
    const before = structuredClone(payload.snapshot)
    const result = await verifyGameTesterRetestCompatibility(payload, current)
    expect(result).toMatchObject({ status: 'compatible', ok: true, verified: true, requiresConfirmation: false, reasons: [] })
    expect(payload.snapshot).toEqual(before)
    expect(payload.assets.size).toBe(1)
    expect(current.assets.size).toBe(2)
    expect(result.warnings[0]).toContain('Einschränkungen')
  })

  it('requires confirmation for a known different build, identical dirty build or different project identity', async () => {
    expect(await check((_payload, current) => { current.buildId = 'build-b' })).toMatchObject({ status: 'confirmationRequired', requiresConfirmation: true })
    expect(await check((payload, current) => { payload.snapshot.buildId = current.buildId = 'abcdef+dirty' })).toMatchObject({ status: 'confirmationRequired', requiresConfirmation: true })
    expect(await check((_payload, current) => { current.worldId = 'project:copy' })).toMatchObject({ status: 'confirmationRequired', requiresConfirmation: true })
    expect(await check((payload, _current) => { payload.snapshot.buildId = 'unknown' })).toMatchObject({ status: 'blocked' })
  })

  it('rejects different world content even if the snapshot fingerprint claims it matches the current world', async () => {
    const result = await check((payload, _current) => { payload.world.entities[0]!.position = [99, 2, 3] })
    expect(result.status).toBe('blocked')
    expect(result.reasons).toEqual(expect.arrayContaining([
      expect.stringContaining('Ausgangswelt stimmt nicht'), expect.stringContaining('vollständige Weltinhalt unterscheidet'),
    ]))
  })

  it('rejects missing asset bytes, changed same-size bytes and changed MIME type', async () => {
    const missing = await check((payload, current) => { payload.assets.delete('texture'); current.assets.delete('texture') })
    expect(missing.reasons[0]).toContain('fehlt')
    const changed = await check((_payload, current) => { current.assets.set('texture', new Blob(['image BYTE!'], { type: 'image/png' })) })
    expect(changed.reasons[0]).toContain('unterscheidet')
    const changedMime = await check((_payload, current) => { current.assets.set('texture', new Blob(['image bytes'], { type: 'application/octet-stream' })) })
    expect(changedMime.status).toBe('blocked')
  })

  it('validates clock, timestep, entity pose and membership', async () => {
    expect(await check(payload => { payload.snapshot.simulation.tick = Number.NaN })).toMatchObject({ status: 'blocked' })
    expect(await check(payload => { payload.snapshot.simulation.time = -1 })).toMatchObject({ status: 'blocked' })
    expect(await check(payload => { payload.snapshot.simulation.dt = .1 })).toMatchObject({ status: 'blocked' })
    expect(await check(payload => { payload.snapshot.simulation.entities[0]!.quaternion = [0, 0, 0, 0] })).toMatchObject({ status: 'blocked' })
    expect(await check(payload => { payload.snapshot.simulation.entities[0]!.id = 'missing' })).toMatchObject({ status: 'blocked' })
  })

  it('blocks explicit privacy redaction or missing script/custom state', async () => {
    expect(await check(payload => { payload.snapshot.diagnostics.reportPrivacy = { runtimeStateRedacted: true } })).toMatchObject({ status: 'blocked' })
    expect(await check(payload => { payload.snapshot.simulation.scripts!.unsupported = ['missing script field'] })).toMatchObject({ status: 'blocked' })
    expect(await check(payload => { payload.snapshot.simulation.transformers = [{ entityId: 'mover', stackIndex: 0, type: 'custom', enabled: true, custom: null }] })).toMatchObject({ status: 'blocked' })
  })

  it('blocks ambiguous legacy privacy warnings but permits explicitly unredacted runtime state', async () => {
    const legacy = fixture()
    legacy.payload.snapshot.simulation.scripts!.contexts = [{ entityId: 'mover', scriptId: 'state', values: { count: 20 } }]
    delete legacy.payload.snapshot.diagnostics.reportPrivacy
    legacy.payload.snapshot.diagnostics.unsupported.push(GAME_TESTER_REPORT_PRIVACY_WARNING)
    const rejected = await verifyGameTesterRetestCompatibility(legacy.payload, legacy.current)
    expect(rejected).toMatchObject({ status: 'blocked', reasons: expect.arrayContaining([expect.stringContaining('älteren Aufnahme')]) })
    legacy.payload.snapshot.diagnostics.reportPrivacy = { runtimeStateRedacted: false }
    expect(await verifyGameTesterRetestCompatibility(legacy.payload, legacy.current)).toMatchObject({ status: 'compatible' })
  })
})
