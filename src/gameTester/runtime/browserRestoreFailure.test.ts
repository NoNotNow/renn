import { describe, expect, it, vi } from 'vitest'
import { PerspectiveCamera } from 'three'
import type { SceneRuntimeHandleBag } from '@/runtime/sceneRuntimeSession'
import type { GameTesterSnapshot } from '../snapshot'
import { restoreBrowserSnapshot } from './browserState'

const snapshot: GameTesterSnapshot = {
  version: 1, worldId: null, worldHash: 'fixture', buildId: null, capturedAt: '2026-01-01T00:00:00Z',
  simulation: { tick: 20, time: 1 / 3, entities: [], activeAvatarId: null, scripts: null },
  camera: { position: [1, 2, 3], quaternion: [0, 0, 0, 1], up: [0, 1, 0], fov: 60, aspect: 1.5, focus: null },
  diagnostics: { unsupported: [] },
}

describe('browser restore preflight', () => {
  it('reports an unavailable registry as fatal', () => {
    const handles = { registryRef: { current: null } } as unknown as SceneRuntimeHandleBag
    expect(restoreBrowserSnapshot(handles, null, snapshot)).toEqual({ ok: false, fatal: true, warnings: ['Runtime is still initializing'] })
  })

  it('rejects invalid camera data before modifying simulation state', () => {
    const get = vi.fn()
    const handles = {
      registryRef: { current: { get } }, physicsRef: { current: null }, timeRef: { current: 123 },
      gameTesterTickRef: { current: 42 }, activeDebugForcesRef: { current: ['force'] },
    } as unknown as SceneRuntimeHandleBag
    const camera = new PerspectiveCamera()
    camera.position.set(7, 8, 9)
    const invalid = structuredClone(snapshot)
    invalid.camera!.up = [0, 0, 0]
    expect(restoreBrowserSnapshot(handles, camera, invalid)).toEqual({ ok: false, fatal: true, warnings: ['Invalid camera snapshot'] })
    expect(get).not.toHaveBeenCalled()
    expect(handles.timeRef.current).toBe(123)
    expect(handles.gameTesterTickRef?.current).toBe(42)
    expect(handles.activeDebugForcesRef.current).toEqual(['force'])
    expect(camera.position.toArray()).toEqual([7, 8, 9])
  })

  it('reports an invalid snapshot structure as fatal before applying poses', () => {
    const getAllPoses = vi.fn()
    const handles = { registryRef: { current: { getAllPoses } } } as unknown as SceneRuntimeHandleBag
    const invalid = structuredClone(snapshot)
    invalid.simulation.tick = -1
    expect(restoreBrowserSnapshot(handles, null, invalid)).toEqual({ ok: false, fatal: true, warnings: ['Invalid game tester snapshot'] })
    expect(getAllPoses).not.toHaveBeenCalled()
  })

  it('reports an exception during application as fatal', () => {
    const getAllPoses = vi.fn(() => { throw new Error('Registry unavailable') })
    const handles = { registryRef: { current: { getAllPoses } }, physicsRef: { current: null } } as unknown as SceneRuntimeHandleBag
    expect(restoreBrowserSnapshot(handles, null, { ...snapshot, camera: null })).toEqual({
      ok: false, fatal: true, warnings: ['Could not apply game tester snapshot: Registry unavailable'],
    })
    expect(getAllPoses).toHaveBeenCalledOnce()
  })

  it('reports a missing camera runtime before applying poses', () => {
    const getAllPoses = vi.fn()
    const handles = { registryRef: { current: { getAllPoses } } } as unknown as SceneRuntimeHandleBag
    expect(restoreBrowserSnapshot(handles, null, snapshot)).toEqual({ ok: false, fatal: true, warnings: ['Camera runtime unavailable'] })
    expect(getAllPoses).not.toHaveBeenCalled()
  })
})
