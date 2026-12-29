import { describe, expect, it } from 'vitest'
import { LogicVerificationHost } from '@/agent/logicVerificationHost'
import { captureBrowserSnapshot, restoreBrowserSnapshot } from '@/gameTester/runtime/browserState'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import type { RennWorld } from '@/types/world'
import { captureGameTesterHeadless, restoreGameTesterHeadless } from './gameTesterHeadless'

const dt = 1 / 60
const world: RennWorld = {
  version: '1.0', world: { gravity: [0, 0, 0] },
  entities: [{ id: 'box', bodyType: 'dynamic', mass: 1, shape: { type: 'box', width: 1, height: 1, depth: 1 },
    position: [0, 0, 0], transformers: ['counter'] }],
  transformers: { counter: {
    type: 'custom', scheduling: { tickEveryFrame: 4 },
    code: 'function transform(input, dt, params, state) { state.count = (state.count ?? 0) + 1; state.frame = input.frameIndex; state.dt = dt; return {}; }',
  } },
}

function browserHandles(host: LogicVerificationHost): SceneRuntimeHandleBag {
  const { world, registry, physicsWorld } = host.getLiveSceneConfig()
  return {
    registryRef: { current: registry }, physicsRef: { current: physicsWorld }, worldRef: { current: world },
    rawKeyboardRef: { current: null }, rawWheelRef: { current: null }, avatarSessionRef: { current: null },
    scriptRunnerRef: { current: null }, cameraCtrlRef: { current: null }, timeRef: { current: 0 },
    gameTesterTickRef: { current: 0 }, gameTesterNextTransformerFrameRef: { current: 1 },
    activeDebugForcesRef: { current: [] },
  } as unknown as SceneRuntimeHandleBag
}

function browserFrame(handles: SceneRuntimeHandleBag, steps: number): void {
  const frame = handles.gameTesterNextTransformerFrameRef!.current++
  const registry = handles.registryRef.current!
  const physics = handles.physicsRef.current!
  for (let step = 0; step < steps; step++) {
    registry.executeTransformers(dt, undefined, frame)
    physics.step(dt)
    registry.syncFromPhysics(dt)
    handles.timeRef.current += dt
    handles.gameTesterTickRef!.current += 1
  }
}

describe('frame-scheduled transformer checkpoints', () => {
  it.each([1, 5, 8, 11])('continues the same headless schedule after %s ticks', async (checkpointTick) => {
    const original = await LogicVerificationHost.create({ world, dt })
    let restored: LogicVerificationHost | null = null
    try {
      original.runSteps(checkpointTick)
      const snapshot = structuredClone(captureGameTesterHeadless(original))
      expect(snapshot.simulation.nextTransformerFrameIndex).toBe(checkpointTick)
      const result = await restoreGameTesterHeadless({ world: original.getWorld(), assets: new Map(), snapshot })
      restored = result.host
      expect(result.ok, result.warnings.join(', ')).toBe(true)
      expect(restored).not.toBeNull()
      const counts: number[] = []
      for (let step = 0; step < 20; step++) {
        original.runSteps(1)
        restored!.runSteps(1)
        const expected = captureGameTesterHeadless(original).simulation
        const actual = captureGameTesterHeadless(restored!).simulation
        expect(actual.nextTransformerFrameIndex).toBe(expected.nextTransformerFrameIndex)
        expect(actual.transformers).toEqual(expected.transformers)
        counts.push(expected.transformers![0]!.custom!.state.count as number)
      }
      expect(new Set(counts).size).toBeGreaterThan(3)
      expect(counts.some((count, index) => index > 0 && count === counts[index - 1])).toBe(true)
    } finally { restored?.dispose(); original.dispose() }
  })

  it('continues explicit browser frame indices across skipped frames, multiple steps and repeated restore', async () => {
    const original = await LogicVerificationHost.create({ world, dt })
    const destination = await LogicVerificationHost.create({ world, dt })
    try {
      const source = browserHandles(original)
      const dest = browserHandles(destination)
      for (const steps of [1, 1, 0, 0, 2, 1]) browserFrame(source, steps)
      const snapshot = structuredClone(captureBrowserSnapshot(source, null)!)
      expect(snapshot.simulation.nextTransformerFrameIndex).toBe(7)
      expect(restoreBrowserSnapshot(dest, null, snapshot).ok).toBe(true)
      for (const steps of [0, 1, 2, 0, 1, 1, 0, 0, 2]) {
        browserFrame(source, steps)
        browserFrame(dest, steps)
        const expected = captureBrowserSnapshot(source, null)!.simulation
        const actual = captureBrowserSnapshot(dest, null)!.simulation
        expect(actual.nextTransformerFrameIndex).toBe(expected.nextTransformerFrameIndex)
        expect(actual.transformers).toEqual(expected.transformers)
      }
      // Reusing a checkpoint also replaces the destination's advanced frame clock.
      expect(restoreBrowserSnapshot(dest, null, snapshot).ok).toBe(true)
      expect(restoreBrowserSnapshot(source, null, snapshot).ok).toBe(true)
      expect(dest.gameTesterNextTransformerFrameRef!.current).toBe(7)
      for (const steps of [1, 0, 0, 2, 1]) {
        browserFrame(source, steps)
        browserFrame(dest, steps)
        expect(captureBrowserSnapshot(dest, null)!.simulation.transformers)
          .toEqual(captureBrowserSnapshot(source, null)!.simulation.transformers)
      }
      const legacy = structuredClone(snapshot)
      delete legacy.simulation.nextTransformerFrameIndex
      dest.gameTesterNextTransformerFrameRef!.current = 42
      expect(restoreBrowserSnapshot(dest, null, legacy).ok).toBe(true)
      expect(dest.gameTesterNextTransformerFrameRef!.current).toBe(42)
      browserFrame(dest, 1)
      expect(dest.gameTesterNextTransformerFrameRef!.current).toBe(43)
    } finally { destination.dispose(); original.dispose() }
  })

  it('continues a browser checkpoint on a headless host after skipped render frames', async () => {
    const original = await LogicVerificationHost.create({ world, dt })
    let restored: LogicVerificationHost | null = null
    try {
      const source = browserHandles(original)
      for (const steps of [1, 0, 0, 2, 0, 1]) browserFrame(source, steps)
      const snapshot = structuredClone(captureBrowserSnapshot(source, null)!)
      const result = await restoreGameTesterHeadless({ world: original.getWorld(), assets: new Map(), snapshot })
      restored = result.host
      expect(result.ok, result.warnings.join(', ')).toBe(true)
      for (let frame = 0; frame < 16; frame++) {
        browserFrame(source, 1)
        restored!.runSteps(1)
        const expected = captureBrowserSnapshot(source, null)!.simulation
        const actual = captureGameTesterHeadless(restored!).simulation
        expect(actual.nextTransformerFrameIndex).toBe(expected.nextTransformerFrameIndex)
        expect(actual.transformers).toEqual(expected.transformers)
      }
    } finally { restored?.dispose(); original.dispose() }
  })

  it('continues a headless checkpoint with explicit browser frame indices', async () => {
    const original = await LogicVerificationHost.create({ world, dt })
    const destination = await LogicVerificationHost.create({ world, dt })
    try {
      original.runSteps(5)
      const snapshot = structuredClone(captureGameTesterHeadless(original))
      const dest = browserHandles(destination)
      expect(restoreBrowserSnapshot(dest, null, snapshot).ok).toBe(true)
      for (let frame = 0; frame < 16; frame++) {
        original.runSteps(1)
        browserFrame(dest, 1)
        const expected = captureGameTesterHeadless(original).simulation
        const actual = captureBrowserSnapshot(dest, null)!.simulation
        expect(actual.nextTransformerFrameIndex).toBe(expected.nextTransformerFrameIndex)
        expect(actual.transformers).toEqual(expected.transformers)
      }
    } finally { destination.dispose(); original.dispose() }
  })

  it('continues to load legacy snapshots without a frame index', async () => {
    const original = await LogicVerificationHost.create({ world, dt })
    let restored: LogicVerificationHost | null = null
    try {
      original.runSteps(5)
      const snapshot = captureGameTesterHeadless(original)
      delete snapshot.simulation.nextTransformerFrameIndex
      const result = await restoreGameTesterHeadless({ world: original.getWorld(), assets: new Map(), snapshot })
      restored = result.host
      expect(result.ok, result.warnings.join(', ')).toBe(true)
      restored!.runSteps(8)
      expect(restored!.getStepCount()).toBe(13)
      expect(captureGameTesterHeadless(restored!).simulation.transformers?.[0]?.custom?.state.count).toBeGreaterThan(1)
    } finally { restored?.dispose(); original.dispose() }
  })
})
