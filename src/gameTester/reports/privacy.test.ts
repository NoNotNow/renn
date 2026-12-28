import { describe, expect, it } from 'vitest'
import type { GameTesterSnapshot } from '@/gameTester/snapshot'
import { sanitizeGameTesterReportSnapshot } from './privacy'

function makeSnapshot(): GameTesterSnapshot {
  return {
    version: 1, worldId: 'world', worldHash: 'fnv1a32:12345678', buildId: null, capturedAt: '2026-01-01',
    simulation: {
      tick: 2, time: 0.1, activeAvatarId: 'car',
      entities: [{ id: 'car', position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1], linearVelocity: null, angularVelocity: null }],
      scripts: {
        timers: [], score: 4, damage: 1,
        contexts: [{ entityId: 'car', scriptId: 'script', values: {
          health: 9, enabled: true, nothing: null, target: 'car', note: 'private note', password: 'secret',
          nested: { authToken: 'secret', target: 'missing', values: ['car', 'private', 5] },
        } }],
      },
      transformers: [{ entityId: 'car', stackIndex: 0, type: 'custom', enabled: true, custom: {
        state: { count: 3, label: 'private', secretValue: 9 },
        params: { target: 'car', apiKey: 'secret' },
        scheduler: { tickN: 1, tickDt: 0.1, phase: 0, mode: 'tick:2', held: {
          top: { note: 'private', speed: 2 }, av: {}, out: {},
        } },
      } }],
    },
    camera: null, diagnostics: { unsupported: [] },
  } as unknown as GameTesterSnapshot
}

describe('report snapshot privacy', () => {
  it('keeps only game controls in the snapshot input', () => {
    const snapshot = makeSnapshot()
    snapshot.simulation.input = {
      keys: { w: true, typedText: 'private' }, wheel: { deltaX: 1, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
      password: 'secret',
    } as unknown as GameTesterSnapshot['simulation']['input']
    const clean = sanitizeGameTesterReportSnapshot(snapshot)
    expect(clean.simulation.input?.keys.w).toBe(true)
    expect(JSON.stringify(clean.simulation.input)).not.toMatch(/private|secret|typedText|password/)
  })

  it('filters nested script, custom and scheduler values without mutating the source', () => {
    const snapshot = makeSnapshot()
    const original = structuredClone(snapshot)
    const clean = sanitizeGameTesterReportSnapshot(snapshot)
    expect(snapshot).toEqual(original)
    expect(clean.simulation.scripts?.contexts?.[0]?.values).toEqual({
      health: 9, enabled: true, nothing: null, target: 'car', note: null,
      nested: { target: null, values: ['car', null, 5] },
    })
    const custom = clean.simulation.transformers?.[0]?.custom
    expect(custom?.state).toEqual({ count: 3, label: null })
    expect(custom?.params).toEqual({ target: 'car' })
    expect(custom?.scheduler.held?.top).toEqual({ note: null, speed: 2 })
    expect(clean.diagnostics.unsupported).toHaveLength(1)
    expect(clean.diagnostics.unsupported[0]).toContain('Exact replay')
    expect(clean.diagnostics.reportPrivacy).toEqual({ runtimeStateRedacted: true })
  })

  it('bounds nested values and rejects unexpected scheduler modes', () => {
    const snapshot = makeSnapshot()
    const custom = snapshot.simulation.transformers![0]!.custom!
    let nested: Record<string, unknown> = { value: 1 }
    for (let i = 0; i < 20; i++) nested = { child: nested }
    custom.state = { nested }
    custom.scheduler.mode = 'private text'
    const clean = sanitizeGameTesterReportSnapshot(snapshot)
    expect(clean.simulation.transformers![0]!.custom!.scheduler.mode).toBe('')
    expect(JSON.stringify(clean.simulation.transformers![0]!.custom!.state)).toContain('null')
    expect(clean.diagnostics.unsupported).toHaveLength(1)
  })

  it('leaves safe numeric state and entity references intact without a warning', () => {
    const snapshot = makeSnapshot()
    snapshot.simulation.scripts = null
    snapshot.simulation.transformers = []
    expect(sanitizeGameTesterReportSnapshot(snapshot)).toEqual({ ...snapshot, diagnostics: { ...snapshot.diagnostics, reportPrivacy: { runtimeStateRedacted: false } } })
  })

  it('does not mark safe runtime values as redacted when only diagnostic wording changes', () => {
    const snapshot = makeSnapshot()
    snapshot.simulation.scripts!.contexts = [{ entityId: 'car', scriptId: 'script', values: { health: 9, target: 'car' } }]
    snapshot.simulation.transformers = []
    snapshot.diagnostics.unsupported = ['Uncaptured physics state']
    const clean = sanitizeGameTesterReportSnapshot(snapshot)
    expect(clean.diagnostics).toEqual({
      unsupported: ['Some runtime state is unsupported or could not be captured.'],
      reportPrivacy: { runtimeStateRedacted: false },
    })
    expect(clean.simulation.scripts?.contexts).toEqual(snapshot.simulation.scripts!.contexts)
  })

  it('replaces raw unsupported warnings with generic notices and preserves privacy notices', () => {
    const snapshot = makeSnapshot()
    snapshot.simulation.scripts!.contexts = []
    snapshot.simulation.transformers = []
    snapshot.simulation.scripts!.unsupported = ['Secret field for user@example.test', 'Another secret']
    snapshot.diagnostics.unsupported = [
      'Transformer private-id failed',
      'Report privacy filtering removed script or transformer values. Exact replay may be unavailable.',
    ]
    const clean = sanitizeGameTesterReportSnapshot(snapshot)
    expect(clean.simulation.scripts?.unsupported).toEqual(['Some script state is unsupported or could not be captured.'])
    expect(clean.diagnostics.unsupported).toEqual([
      'Some runtime state is unsupported or could not be captured.',
      'Report privacy filtering removed script or transformer values. Exact replay may be unavailable.',
    ])
    expect(JSON.stringify(clean)).not.toMatch(/user@example|private-id|Another secret/)
    expect(snapshot.simulation.scripts?.unsupported).toHaveLength(2)
    expect(sanitizeGameTesterReportSnapshot(clean)).toEqual(clean)
  })
})
