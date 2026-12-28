import { describe, expect, it } from 'vitest'
import type { RawInput, RawKeyboardState } from '@/types/transformer'
import { collectGameTesterDiagnostics, GameTesterEventBuffer } from './diagnostics'

const buildScriptedRawInput = (keys: Partial<RawKeyboardState>): RawInput => ({
  keys: { w: false, a: false, s: false, d: false, space: false, shift: false, arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false, ...keys },
  wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
})

describe('game tester diagnostics', () => {
  it('retains only allowlisted fields and strips user text and URLs', () => {
    const raw = buildScriptedRawInput({ w: true })
    Object.assign(raw.keys, { password: 'secret' })
    Object.assign(raw, { text: 'secret' })
    const log = { tick: 7, level: 'warning', system: 'physics', event: 'collision', message: 'secret', url: 'https://example.test' }
    const result = collectGameTesterDiagnostics({
      worldId: 'world-1', gameId: 'https://example.test', buildId: 'abc123', worldHash: 'fnv1a32:1234abcd',
      userAgent: 'Mozilla/5.0 Chrome/123.0.1.2 Safari/537.36 secret', logs: [log, { ...log, event: 'secret' }], input: raw,
    })
    expect(result.identity).toEqual({ worldId: 'world-1', gameId: null, buildId: 'abc123', worldHash: 'fnv1a32:1234abcd' })
    expect(result.browser).toEqual({ family: 'Chrome', version: '123.0.1.2' })
    expect(result.logs).toEqual([{ tick: 7, level: 'warning', system: 'physics', event: 'collision' }])
    expect(result.input?.keys.w).toBe(true)
    expect(JSON.stringify(result)).not.toMatch(/secret|https:\/\//)
  })

  it('bounds history and numeric values and discards non-finite values', () => {
    const raw = buildScriptedRawInput({})
    raw.wheel.deltaX = Infinity
    raw.wheel.deltaY = 1e9
    raw.touch = { steer: -5, drive: 5 }
    const result = collectGameTesterDiagnostics({
      fps: 5000, activeEntityCount: 3.8, seed: NaN, input: raw,
      frameTimesMs: Array.from({ length: 200 }, (_, i) => i),
      logs: Array.from({ length: 100 }, (_, tick) => ({ tick, level: 'info', system: 'runtime', event: 'spawn' })),
    })
    expect(result.frameTimesMs).toHaveLength(120)
    expect(result.frameTimesMs[0]).toBe(80)
    expect(result.logs).toHaveLength(50)
    expect(result.logs[0]?.tick).toBe(50)
    expect(result.fps).toBe(1000)
    expect(result.activeEntityCount).toBe(3)
    expect(result.seed).toBeNull()
    expect(result.input?.wheel.deltaX).toBe(0)
    expect(result.input?.wheel.deltaY).toBe(10000)
    expect(result.input?.touch).toEqual({ steer: -1, drive: 1 })
  })

  it('recognizes Edge before Chrome and never retains unrecognized agents', () => {
    expect(collectGameTesterDiagnostics({ userAgent: 'Chrome/123.0 Edg/124.0' }).browser).toEqual({ family: 'Edge', version: '124.0' })
    expect(collectGameTesterDiagnostics({ userAgent: 'private text' }).browser).toEqual({ family: 'Unknown', version: null })
  })

  it('accepts known identity prefixes and rejects other schemes and paths', () => {
    expect(collectGameTesterDiagnostics({ worldId: 'example:world-1', gameId: 'project:demo', buildId: 'document:abc' }).identity)
      .toEqual({ worldId: 'example:world-1', gameId: 'project:demo', buildId: 'document:abc', worldHash: null })
    expect(collectGameTesterDiagnostics({ worldId: 'https:secret', gameId: 'project:../secret' }).identity.worldId).toBeNull()
    expect(collectGameTesterDiagnostics({ gameId: 'project:../secret' }).identity.gameId).toBeNull()
  })

  it('buffers only structured events, evicts old entries and returns copies', () => {
    const buffer = new GameTesterEventBuffer(2)
    const event = { tick: 1, level: 'info', system: 'physics', event: 'collision', message: 'private' }
    expect(buffer.push(event)).toBe(true)
    expect(buffer.push({ ...event, event: 'private' })).toBe(false)
    expect(buffer.push({ ...event, tick: -1 })).toBe(false)
    buffer.push({ ...event, tick: 2 })
    buffer.push({ ...event, tick: 3 })
    const entries = buffer.getEntries()
    expect(entries).toEqual([
      { tick: 2, level: 'info', system: 'physics', event: 'collision' },
      { tick: 3, level: 'info', system: 'physics', event: 'collision' },
    ])
    entries[0]!.tick = 99
    expect(buffer.getEntries()[0]?.tick).toBe(2)
    buffer.clear()
    expect(buffer.getEntries()).toEqual([])
  })
})
