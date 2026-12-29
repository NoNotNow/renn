// @vitest-environment node
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { LogicVerificationHost } from '@/agent/logicVerificationHost'
import { captureBrowserSnapshot, restoreBrowserSnapshot } from '@/gameTester/runtime/browserState'
import { sanitizeGameTesterReportSnapshot } from '@/gameTester/reports/privacy'
import { buildGameTesterReportArchive, readGameTesterReportArchive } from '@/gameTester/reports/archive'
import { collectGameTesterDiagnostics } from '@/gameTester/reports/diagnostics'
import type { GameTesterReport } from '@/gameTester/reports/types'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import type { RennWorld } from '@/types/world'
import { captureGameTesterHeadless, restoreGameTesterHeadless } from './gameTesterHeadless'

function grabWorld(kinematic: boolean): RennWorld {
  const shape = { type: 'box' as const, width: 0.3, height: 0.3, depth: 0.3 }
  return {
    version: '1.0', world: { gravity: [0, 0, 0] },
    entities: [
      { id: 'owner', bodyType: 'kinematic', shape, position: [0, 0, 0] },
      { id: 'target', bodyType: kinematic ? 'kinematic' : 'dynamic', shape,
        position: [2, 0, 0], ...(kinematic ? { characterController: {} } : {}) },
    ],
  }
}

function browserHandles(host: LogicVerificationHost): SceneRuntimeHandleBag {
  const { world, registry, physicsWorld } = host.getLiveSceneConfig()
  return {
    registryRef: { current: registry }, physicsRef: { current: physicsWorld }, worldRef: { current: world },
    rawKeyboardRef: { current: null }, rawWheelRef: { current: null }, touchDriveRef: { current: null },
    timeRef: { current: host.getSimTime() }, gameTesterTickRef: { current: host.getStepCount() },
    avatarSessionRef: { current: null }, scriptRunnerRef: { current: null }, cameraCtrlRef: { current: null },
    activeDebugForcesRef: { current: [] },
  } as unknown as SceneRuntimeHandleBag
}

function moveSocket(host: LogicVerificationHost, y: number) {
  const { physicsWorld } = host.getLiveSceneConfig()
  physicsWorld.updateGrab('owner', {
    targetId: 'target', localPoint: new THREE.Vector3(2, y, 0),
    reach: 5, preserveContact: true, allowKinematic: true,
  })
  host.runSteps(1)
}

describe('Game Tester socket grab restoration', () => {
  it.each([false, true])('continues a moving grab into fresh hosts (kinematic target %s)', async (kinematic) => {
    const original = await LogicVerificationHost.create({ world: grabWorld(kinematic) })
    let headless: LogicVerificationHost | null = null
    let browser: LogicVerificationHost | null = null
    try {
      for (let frame = 0; frame < 24; frame++) moveSocket(original, frame / 30)
      const snapshot = structuredClone(captureGameTesterHeadless(original))
      const browserSnapshot = captureBrowserSnapshot(browserHandles(original), null)!
      expect(snapshot.simulation.grabs).toHaveLength(1)
      expect(snapshot.simulation.grabs?.[0]).toMatchObject({ ownerId: 'owner', targetId: 'target' })
      expect(browserSnapshot.simulation.grabs).toEqual(snapshot.simulation.grabs)

      const result = await restoreGameTesterHeadless({
        world: original.getWorld(), assets: new Map(), snapshot: browserSnapshot,
      })
      headless = result.host
      expect(result.ok, result.warnings.join('; ')).toBe(true)
      expect(headless).not.toBeNull()
      browser = await LogicVerificationHost.create({ world: original.getWorld() })
      const handles = browserHandles(browser)
      expect(restoreBrowserSnapshot(handles, null, snapshot).ok).toBe(true)
      // Restoring the same save twice must replace the joint, not duplicate it.
      expect(restoreBrowserSnapshot(handles, null, snapshot).ok).toBe(true)

      for (const host of [headless!, browser]) {
        const { physicsWorld } = host.getLiveSceneConfig()
        expect(physicsWorld.getGrabbedEntityId('owner')).toBe('target')
        expect(physicsWorld.getBody('target')!.isDynamic()).toBe(true)
        for (let frame = 24; frame < 45; frame++) moveSocket(host, frame / 30)
      }
      moveSocket(original, 24 / 30)
      for (let frame = 25; frame < 45; frame++) moveSocket(original, frame / 30)
      const reference = original.getLiveSceneConfig().physicsWorld.getBody('target')!.translation()
      for (const host of [headless!, browser]) {
        const { physicsWorld } = host.getLiveSceneConfig()
        const actual = physicsWorld.getBody('target')!.translation()
        expect(actual.y).toBeCloseTo(reference.y, 1)
        physicsWorld.updateGrab('owner')
        expect(physicsWorld.getGrabbedEntityId('owner')).toBeUndefined()
        expect(physicsWorld.getBody('target')!.isKinematic()).toBe(kinematic)
        if (kinematic) {
          expect(physicsWorld.captureCharacterControllerMotion('target')!.velocity[1]).toBeGreaterThan(0.5)
        }
      }
    } finally { browser?.dispose(); headless?.dispose(); original.dispose() }
  })

  it('clears a live grab when restoring a legacy snapshot without grab state', async () => {
    const host = await LogicVerificationHost.create({ world: grabWorld(true) })
    try {
      const legacy = structuredClone(captureGameTesterHeadless(host))
      delete legacy.simulation.grabs
      moveSocket(host, 0)
      const { physicsWorld } = host.getLiveSceneConfig()
      expect(physicsWorld.getGrabbedEntityId('owner')).toBe('target')
      const result = restoreBrowserSnapshot(browserHandles(host), null, legacy)
      expect(result.ok, result.warnings.join('; ')).toBe(true)
      expect(physicsWorld.getGrabbedEntityId('owner')).toBeUndefined()
      expect(physicsWorld.getBody('target')!.isKinematic()).toBe(true)
    } finally { host.dispose() }
  })

  it('restores rotated joint frames and preserves measured motion on immediate release', async () => {
    const world = grabWorld(true)
    const yaw = 0.8
    world.entities[0]!.rotation = [0, yaw, 0]
    world.entities[1]!.position = [2 * Math.cos(yaw), 0, -2 * Math.sin(yaw)]
    world.entities[1]!.rotation = [0, -0.5, 0]
    const original = await LogicVerificationHost.create({ world })
    let restored: LogicVerificationHost | null = null
    try {
      const { physicsWorld } = original.getLiveSceneConfig()
      for (let frame = 0; frame < 20; frame++) {
        physicsWorld.setNextKinematicPose('owner', 0, 0, 0, [0, yaw + frame * 0.01, 0])
        physicsWorld.updateGrab('owner', {
          targetId: 'target', localPoint: new THREE.Vector3(2, frame * 0.02, 0),
          reach: 5, preserveContact: true, allowKinematic: true,
        })
        original.runSteps(1)
      }
      const snapshot = structuredClone(captureGameTesterHeadless(original))
      const saved = snapshot.simulation.grabs![0]!
      expect(saved.motion).toBeDefined()
      expect(Math.hypot(...saved.motion!.velocity)).toBeGreaterThan(0.5)
      expect(Math.hypot(...saved.motion!.angularVelocity)).toBeGreaterThan(0.1)
      const result = await restoreGameTesterHeadless({ world, assets: new Map(), snapshot })
      restored = result.host
      expect(result.ok, result.warnings.join('; ')).toBe(true)
      const restoredPhysics = restored!.getLiveSceneConfig().physicsWorld
      const actual = restoredPhysics.captureGameTesterGrabs()[0]!
      for (const key of ['anchor1', 'anchor2', 'frame1', 'frame2'] as const) {
        actual[key].forEach((value, i) => expect(value).toBeCloseTo(saved[key][i]!, 4))
      }
      physicsWorld.updateGrab('owner')
      restoredPhysics.updateGrab('owner')
      const expectedMotion = physicsWorld.captureCharacterControllerMotion('target')!
      const actualMotion = restoredPhysics.captureCharacterControllerMotion('target')!
      expect(restoredPhysics.getBody('target')!.isKinematic()).toBe(true)
      for (const key of ['velocity', 'angularVelocity'] as const) {
        actualMotion[key]!.forEach((value, i) => expect(value).toBeCloseTo(expectedMotion[key]![i]!, 4))
      }
    } finally { restored?.dispose(); original.dispose() }
  })

  it('rejects malformed, duplicate and unknown grab references in both runtimes', async () => {
    const host = await LogicVerificationHost.create({ world: grabWorld(true) })
    try {
      moveSocket(host, 0)
      const snapshot = captureGameTesterHeadless(host)
      const grab = snapshot.simulation.grabs![0]!
      for (const grabs of [
        [{ ...grab, targetId: 'missing' }],
        [{ ...grab, anchor1: [NaN, 0, 0] as [number, number, number] }],
        [grab, structuredClone(grab)],
      ]) {
        const invalid = structuredClone(snapshot)
        invalid.simulation.grabs = grabs
        const browser = restoreBrowserSnapshot(browserHandles(host), null, invalid)
        expect(browser).toMatchObject({ ok: false, fatal: true })
        expect(browser.warnings).toContain('Invalid socket grab state')
        expect(host.getLiveSceneConfig().physicsWorld.getGrabbedEntityId('owner')).toBe('target')
        expect(host.getLiveSceneConfig().physicsWorld.captureGameTesterGrabs()).toEqual([grab])
        const headless = await restoreGameTesterHeadless({ world: host.getWorld(), assets: new Map(), snapshot: invalid })
        expect(headless.ok).toBe(false)
        expect(headless.host).toBeNull()
        expect(headless.warnings).toContain('Invalid socket grab state')
      }
    } finally { host.dispose() }
  })

  it('preserves socket frames through report privacy filtering and archive round trip', async () => {
    const host = await LogicVerificationHost.create({ world: grabWorld(true) })
    try {
      for (let frame = 0; frame < 5; frame++) moveSocket(host, frame / 30)
      const snapshot = captureGameTesterHeadless(host, { worldId: 'project:grab' })
      const sanitized = sanitizeGameTesterReportSnapshot(snapshot)
      expect(sanitized.simulation.grabs).toEqual(snapshot.simulation.grabs)
      const world = host.getWorld()
      const report: GameTesterReport = {
        id: 'report', type: 'bug', description: 'Socket movement', status: 'open',
        worldId: sanitized.worldId, worldHash: sanitized.worldHash, buildId: sanitized.buildId,
        captureIds: ['capture'], createdAt: sanitized.capturedAt, updatedAt: sanitized.capturedAt,
      }
      const { blob } = await buildGameTesterReportArchive(report, [{
        id: 'capture', reportId: report.id, tick: sanitized.simulation.tick, capturedAt: sanitized.capturedAt,
        payload: { world, assets: new Map(), snapshot: sanitized }, screenshot: null,
        diagnostics: collectGameTesterDiagnostics({ worldId: sanitized.worldId, worldHash: sanitized.worldHash }),
      }])
      const archive = await readGameTesterReportArchive(blob)
      expect(archive.captures[0]!.payload.snapshot.simulation.grabs).toEqual(snapshot.simulation.grabs)
      const restored = await restoreGameTesterHeadless(archive.captures[0]!.payload)
      try {
        expect(restored.ok, restored.warnings.join('; ')).toBe(true)
        expect(restored.host!.getLiveSceneConfig().physicsWorld.getGrabbedEntityId('owner')).toBe('target')
      } finally { restored.host?.dispose() }
    } finally { host.dispose() }
  })
})
