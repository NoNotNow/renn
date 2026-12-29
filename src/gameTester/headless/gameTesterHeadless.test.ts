import { describe, expect, it } from 'vitest'
import { LogicVerificationHost, buildScriptedRawInput } from '@/agent/logicVerificationHost'
import { loadAgentVerificationCarWorld } from '@/agent/fixtures/agentVerificationCarWorld'
import { captureSnapshotEntities } from '@/gameTester/runtime/entityState'
import { gameTesterWorldHash } from '@/gameTester/snapshot'
import type { RennWorld } from '@/types/world'
import { captureGameTesterHeadless, restoreGameTesterHeadless } from './gameTesterHeadless'

describe('headless game tester checkpoints', () => {
  it('continues custom transformer state on a fresh host', async () => {
    const world = loadAgentVerificationCarWorld()
    world.transformers = { counter: { type: 'custom', code: 'state.count = (state.count ?? 0) + 1; return {};' } }
    world.entities.find(({ id }) => id === 'car')!.transformers = ['counter']
    const host = await LogicVerificationHost.create({ world, dt: 1 / 50 })
    let restored: LogicVerificationHost | null = null
    try {
      host.runSteps(4)
      const snapshot = captureGameTesterHeadless(host)
      const result = await restoreGameTesterHeadless({ world: host.getWorld(), assets: new Map(), snapshot })
      restored = result.host
      expect(result.ok, result.warnings.join('; ')).toBe(true)
      expect(restored!.getLiveSceneConfig().dt).toBe(1 / 50)
      const count = snapshot.simulation.transformers?.find(stage => stage.type === 'custom')?.custom?.state.count as number
      expect(count).toBeGreaterThan(0)
      host.getLiveSceneConfig().physicsWorld.wakeDynamicAndRefreshTransformCache('car')
      restored!.getLiveSceneConfig().physicsWorld.wakeDynamicAndRefreshTransformCache('car')
      host.runSteps(1); restored!.runSteps(1)
      const expected = captureGameTesterHeadless(host).simulation.transformers
      const actual = captureGameTesterHeadless(restored!).simulation.transformers
      expect(actual).toEqual(expected)
      expect(actual?.find(stage => stage.type === 'custom')?.custom?.state.count).toBe(count + 1)
    } finally { restored?.dispose(); host.dispose() }
  })

  it('rebuilds the world and restores the shared browser physics state and clock', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    let restored: LogicVerificationHost | null = null
    try {
      host.runSteps(3, () => buildScriptedRawInput({ w: true }))
      const { physicsWorld, registry } = host.getLiveSceneConfig()
      physicsWorld.setLinearVelocity('car', 3, 1, -2)
      physicsWorld.setAngularVelocity('car', 0.1, 0.2, 0.3)
      const browserEntities = captureSnapshotEntities(registry, physicsWorld)
      const snapshot = captureGameTesterHeadless(host, { worldId: 'test' })
      expect(snapshot.simulation.entities).toEqual(browserEntities)
      const result = await restoreGameTesterHeadless({ world: host.getWorld(), assets: new Map(), snapshot })
      restored = result.host
      expect(result.ok, result.warnings.join(', ')).toBe(true)
      expect(restored).not.toBeNull()
      const actual = captureGameTesterHeadless(restored!)
      expect(actual.simulation.tick).toBe(3)
      expect(actual.simulation.time).toBeCloseTo(snapshot.simulation.time, 10)
      expect(actual.simulation.input?.keys.w).toBe(true)
      const car = actual.simulation.entities.find(e => e.id === 'car')!
      const expected = browserEntities.find(e => e.id === 'car')!
      for (const key of ['position', 'quaternion', 'scale', 'linearVelocity', 'angularVelocity'] as const) {
        expect(car[key]).not.toBeNull()
        car[key]!.forEach((value, i) => expect(value).toBeCloseTo(expected[key]![i]!, 4))
      }
      restored!.runSteps(1)
      expect(restored!.getStepCount()).toBe(4)
      expect(restored!.getGameTesterInput().keys.w).toBe(true)
      expect(() => restored!.restoreGameTesterClock(0, 0)).toThrow('fresh')
    } finally {
      restored?.dispose()
      host.dispose()
    }
  })

  it('rejects mismatched documents before creating a runtime', async () => {
    const host = await LogicVerificationHost.create({ world: loadAgentVerificationCarWorld() })
    try {
      const snapshot = captureGameTesterHeadless(host)
      const world = structuredClone(host.getWorld())
      world.entities[0]!.position = [999, 999, 999]
      const result = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot })
      expect(result).toEqual({ ok: false, warnings: ['World content differs from the snapshot'], host: null })
    } finally {
      host.dispose()
    }
  })

  it('accepts the original document after host preparation but rejects different content', async () => {
    const world: RennWorld = {
      version: '1.0', world: { gravity: [0, 0, 0] },
      entities: [{ id: 'box', bodyType: 'dynamic', shape: { type: 'box', width: 1, height: 1, depth: 1 }, position: [0, 0, 0] }],
    }
    const original = structuredClone(world)
    const host = await LogicVerificationHost.create({ world })
    let restored: LogicVerificationHost | null = null
    try {
      const snapshot = captureGameTesterHeadless(host)
      expect(gameTesterWorldHash(world)).not.toBe(snapshot.worldHash)
      const result = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot })
      restored = result.host
      expect(result.ok, result.warnings.join('; ')).toBe(true)
      expect(restored).not.toBeNull()
      expect(world).toEqual(original)

      const changed = structuredClone(world)
      changed.entities[0]!.position = [9, 0, 0]
      const rejected = await restoreGameTesterHeadless({ world: changed, assets: new Map(), snapshot })
      expect(rejected).toEqual({ ok: false, warnings: ['World content differs from the snapshot'], host: null })
    } finally { restored?.dispose(); host.dispose() }
  })

  it.each([false, true])('keeps the document separate from runtime poses and patches (assets %s)', async (withAssets) => {
    const world: RennWorld = {
      version: '1.0', world: { gravity: [0, 0, 0] },
      entities: [{ id: 'box', bodyType: 'dynamic', shape: { type: 'box', width: 1, height: 1, depth: 1 }, position: [0, 0, 0] }],
    }
    const assets = withAssets ? new Map([['unused', new Blob(['unused'])]]) : new Map<string, Blob>()
    const host = await LogicVerificationHost.create({ world, assets })
    let restored: LogicVerificationHost | null = null
    try {
      const source = structuredClone(host.getWorld())
      const { registry } = host.getLiveSceneConfig()
      registry.setPosition('box', [4, 5, 6])
      registry.setRotation('box', [0, 1, 0])
      expect(host.getWorld()).toEqual(source)
      const snapshot = captureGameTesterHeadless(host)
      expect(snapshot.worldHash).toBe(gameTesterWorldHash(source))
      const result = await restoreGameTesterHeadless({ world: host.getWorld(), assets, snapshot })
      restored = result.host
      expect(result.ok, result.warnings.join('; ')).toBe(true)
      expect(restored!.getWorld()).toEqual(source)

      const patch = await host.applyWorldPatch({ entities: { update: { box: { name: 'Renamed' } } } })
      expect(patch.ok).toBe(true)
      const patched = structuredClone(host.getWorld())
      expect(patched.entities[0]!.name).toBe('Renamed')
      registry.setPosition('box', [7, 8, 9])
      expect(host.getWorld()).toEqual(patched)

      const added = await host.applyWorldPatch({ allowSceneRebuild: true, entities: { add: [
        { id: 'added', bodyType: 'dynamic', shape: { type: 'box', width: 1, height: 1, depth: 1 }, position: [2, 0, 0] },
      ] } })
      expect(added.ok).toBe(true)
      const withAdded = structuredClone(host.getWorld())
      registry.setPosition('added', [3, 0, 0])
      expect(host.getWorld()).toEqual(withAdded)
    } finally { restored?.dispose(); host.dispose() }
  })
})
