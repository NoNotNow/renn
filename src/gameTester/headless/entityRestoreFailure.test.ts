import { describe, expect, it } from 'vitest'
import { LogicVerificationHost } from '@/agent/logicVerificationHost'
import { restoreBrowserSnapshot } from '@/gameTester/runtime/browserState'
import type { SnapshotEntity } from '@/gameTester/snapshot'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import type { RennWorld } from '@/types/world'
import { captureGameTesterHeadless, restoreGameTesterHeadless } from './gameTesterHeadless'

const world: RennWorld = {
  version: '1.0', world: { gravity: [0, 0, 0] },
  entities: [{ id: 'box', bodyType: 'static', shape: { type: 'box', width: 1, height: 1, depth: 1 }, position: [1, 2, 3] }],
}

function browserHandles(host: LogicVerificationHost): SceneRuntimeHandleBag {
  const { world, registry, physicsWorld } = host.getLiveSceneConfig()
  return {
    registryRef: { current: registry }, physicsRef: { current: physicsWorld }, worldRef: { current: world },
    rawKeyboardRef: { current: null }, rawWheelRef: { current: null }, avatarSessionRef: { current: null },
    scriptRunnerRef: { current: null }, cameraCtrlRef: { current: null }, timeRef: { current: 0 },
    activeDebugForcesRef: { current: [] },
  } as unknown as SceneRuntimeHandleBag
}

describe('entity restore failures', () => {
  const cases: { label: string; patch: Partial<SnapshotEntity>; warning: string }[] = [
    { label: 'invalid get-up state', patch: { characterGetUp: { phase: 'waiting', time: -1, weight: 1 } }, warning: 'Invalid get-up state for box' },
    { label: 'missing character animation', patch: { characterGetUp: { phase: 'waiting', time: 0, weight: 1 } }, warning: 'Character animation unavailable for box' },
    { label: 'invalid controller motion', patch: { characterControllerMotion: { velocity: [NaN, 0, 0], grounded: false, jumpHeld: false } }, warning: 'Invalid character controller motion for box' },
    { label: 'missing character controller', patch: { characterControllerMotion: { velocity: [0, 0, 0], grounded: false, jumpHeld: false } }, warning: 'Character controller unavailable for box' },
    { label: 'pose or velocity mismatch', patch: { sleeping: true }, warning: 'Pose or velocity mismatch for box' },
  ]

  it.each(cases)('rejects $label headlessly while preserving the browser partial result', async ({ patch, warning }) => {
    const host = await LogicVerificationHost.create({ world })
    let restored: LogicVerificationHost | null = null
    try {
      const snapshot = captureGameTesterHeadless(host)
      Object.assign(snapshot.simulation.entities[0]!, patch)
      const result = await restoreGameTesterHeadless({ world: host.getWorld(), assets: new Map(), snapshot })
      restored = result.host
      expect(result.ok).toBe(false)
      expect(restored).toBeNull()
      expect(result.warnings).toContain(warning)

      const browser = restoreBrowserSnapshot(browserHandles(host), null, snapshot)
      expect(browser).toMatchObject({ ok: false, warnings: expect.arrayContaining([warning]) })
      expect(browser.fatal).toBeUndefined()
    } finally { restored?.dispose(); host.dispose() }
  })

  it('rejects missing and unexpected runtime entities headlessly', async () => {
    const host = await LogicVerificationHost.create({ world })
    try {
      const snapshot = captureGameTesterHeadless(host)
      snapshot.simulation.entities[0]!.id = 'missing'
      const result = await restoreGameTesterHeadless({ world: host.getWorld(), assets: new Map(), snapshot })
      try {
        expect(result.ok).toBe(false)
        expect(result.host).toBeNull()
        expect(result.warnings).toEqual(expect.arrayContaining(['Missing entity missing', 'Unexpected runtime entity box']))
      } finally { result.host?.dispose() }
    } finally { host.dispose() }
  })
})
