import { afterEach, describe, expect, it, vi } from 'vitest'
import { LogicVerificationHost } from '@/agent/logicVerificationHost'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import type { RennWorld } from '@/types/world'
import * as entities from './runtime/entityState'
import * as transformers from './runtime/transformerState'
import { restoreBrowserSnapshot } from './runtime/browserState'
import { restoreGameTesterHeadless } from './headless/gameTesterHeadless'
import { gameTesterWorldHash, type GameTesterSnapshot } from './snapshot'

const world: RennWorld = { version: '1.0', world: { gravity: [0, 0, 0] }, entities: [] }
function snapshot(): GameTesterSnapshot {
  return {
    version: 1, worldId: null, worldHash: gameTesterWorldHash(world), buildId: null,
    capturedAt: '2026-01-01T00:00:00Z', camera: null, diagnostics: { unsupported: [] },
    simulation: {
      tick: 12, time: 0.2, entities: [], activeAvatarId: null,
      scripts: { score: 0, damage: 0, timers: [] }, transformers: [],
    },
  }
}

function setup(scriptWarnings: string[] = [], transformerWarnings: string[] = []) {
  const events: string[] = []
  const registry = {}
  const restoreScripts = vi.fn(() => { events.push('scripts'); return scriptWarnings })
  const dispose = vi.fn(() => { events.push('dispose') })
  const host = {
    getLiveSceneConfig: () => ({ registry, physicsWorld: null }),
    restoreGameTesterClock: () => { events.push('clock') },
    restoreGameTesterScripts: restoreScripts,
    dispose,
  }
  vi.spyOn(LogicVerificationHost, 'create').mockResolvedValue(host as unknown as LogicVerificationHost)
  vi.spyOn(entities, 'restoreSnapshotEntities').mockImplementation(() => {
    events.push('entities')
    return { ok: true, warnings: [] }
  })
  vi.spyOn(transformers, 'restoreGameTesterTransformerState').mockImplementation(() => {
    events.push('transformers')
    return transformerWarnings
  })
  const handles = {
    registryRef: { current: registry }, physicsRef: { current: null },
    avatarSessionRef: { current: null }, scriptRunnerRef: { current: { restoreGameTesterState: restoreScripts } },
    timeRef: { current: 0 }, rawKeyboardRef: { current: null }, rawWheelRef: { current: null },
    activeDebugForcesRef: { current: [] },
  } as unknown as SceneRuntimeHandleBag
  return { events, handles, dispose, restoreScripts }
}

afterEach(() => vi.restoreAllMocks())

describe('ordered snapshot restoration', () => {
  it.each(['browser', 'headless'] as const)('reapplies entity poses after script animation sampling in %s', async mode => {
    const { events, handles, dispose } = setup()
    const saved = snapshot()
    const result = mode === 'browser'
      ? restoreBrowserSnapshot(handles, null, saved)
      : await restoreGameTesterHeadless({ world, assets: new Map(), snapshot: saved })
    expect(result.ok, result.warnings.join(', ')).toBe(true)
    expect(events.filter(event => event !== 'clock')).toEqual(['entities', 'scripts', 'entities', 'transformers'])
    expect(dispose).not.toHaveBeenCalled()
  })

  it('disposes the headless host before restoring transformers on a script failure', async () => {
    const { events } = setup(['script failure'])
    const result = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot: snapshot() })
    expect(result).toMatchObject({ ok: false, host: null, warnings: expect.arrayContaining(['script failure']) })
    expect(events.filter(event => event !== 'clock')).toEqual(['entities', 'scripts', 'dispose'])
  })

  it('continues the browser partial restore after a script warning', () => {
    const { events, handles } = setup(['script failure'])
    const result = restoreBrowserSnapshot(handles, null, snapshot())
    expect(result).toMatchObject({ ok: false, warnings: expect.arrayContaining(['script failure']) })
    expect(events).toEqual(['entities', 'scripts', 'entities', 'transformers'])
    expect(handles.timeRef.current).toBe(0.2)
  })

  it('disposes the headless host when transformer restoration fails', async () => {
    const { events } = setup([], ['transformer failure'])
    const result = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot: snapshot() })
    expect(result).toMatchObject({ ok: false, host: null, warnings: expect.arrayContaining(['transformer failure']) })
    expect(events.filter(event => event !== 'clock')).toEqual(['entities', 'scripts', 'entities', 'transformers', 'dispose'])
  })
})
