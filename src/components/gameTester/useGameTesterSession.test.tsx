import { useState, type RefObject } from 'react'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useGameTesterSession, type GameTesterSessionOptions } from './useGameTesterSession'
import type { SceneViewHandle } from '@/components/SceneView'
import { gameTesterWorldHash, type GameTesterSavePayload, type GameTesterSnapshot } from '@/gameTester/snapshot'
import { captureGameTesterDocument } from '@/gameTester/captureDocument'
import type { RennWorld } from '@/types/world'

const editorWorld = {
  version: '1.0',
  world: {},
  entities: [{ id: 'car', material: { map: 'tex-editor' } }],
} as unknown as RennWorld

const savedWorld = {
  version: '1.0',
  world: {},
  entities: [{ id: 'car', material: { map: 'tex-saved' } }, { id: 'extra' }],
} as unknown as RennWorld

const editorAssets = new Map<string, Blob>([
  ['tex-editor', new Blob(['editor'])],
  ['tex-unused', new Blob(['unused'])],
])
const savedAssets = new Map<string, Blob>([['tex-saved', new Blob(['saved'])]])

function snapshotOf(world: RennWorld, worldId: string | null = null): GameTesterSnapshot {
  return {
    version: 1,
    worldId,
    worldHash: gameTesterWorldHash(world),
    buildId: 'build-1',
    capturedAt: new Date(0).toISOString(),
    simulation: { tick: 7, time: 0.12, entities: [{ id: 'car', position: [1, 2, 3] }], activeAvatarId: 'car', scripts: null },
    camera: null,
    diagnostics: { unsupported: [] },
  } as unknown as GameTesterSnapshot
}

const savedSnapshot = snapshotOf(savedWorld, 'project:p1')
const savedPayload: GameTesterSavePayload = { world: savedWorld, assets: savedAssets, snapshot: savedSnapshot }

interface Handles {
  captureGameTesterSnapshot: ReturnType<typeof vi.fn>
  captureGameTesterMoment: ReturnType<typeof vi.fn>
  restoreGameTesterCamera: ReturnType<typeof vi.fn>
  stepGameTesterTick: ReturnType<typeof vi.fn>
}

function createSceneHandle(ready = true): Handles {
  return {
    captureGameTesterSnapshot: vi.fn(() => snapshotOf(editorWorld)),
    captureGameTesterMoment: vi.fn(async () => (ready ? {
      snapshot: snapshotOf(editorWorld), document: captureGameTesterDocument(editorWorld, editorAssets), screenshot: null, fps: 60, frameTimesMs: [16, 17], logs: [],
      hud: { score: 3, damage: 0, speedMs: 2, wheelAngle: 0.4, visibility: {} },
    } : null)),
    restoreGameTesterCamera: vi.fn(() => true),
    stepGameTesterTick: vi.fn(() => true),
  }
}

function renderSession(options: Partial<GameTesterSessionOptions> = {}, ready = true) {
  const handle = createSceneHandle(ready)
  const sceneRef = { current: handle } as unknown as RefObject<SceneViewHandle>
  const onPausedChange = vi.fn()
  const applyDocument = vi.fn()
  const view = renderHook(() => {
    const [paused, setPaused] = useState(false)
    return useGameTesterSession({
      sceneRef,
      world: options.world ?? editorWorld,
      assets: options.assets ?? editorAssets,
      worldId: options.worldId === undefined ? 'project:p1' : options.worldId,
      paused,
      onPausedChange: (next: boolean) => { onPausedChange(next); setPaused(next) },
      applyDocument,
      ...options,
    })
  })
  return { ...view, handle, onPausedChange, applyDocument }
}

describe('useGameTesterSession', () => {
  it('starts closed, toggles and releases pointer lock', () => {
    const exit = vi.fn()
    const descriptor = Object.getOwnPropertyDescriptor(document, 'pointerLockElement')
    const exitDescriptor = Object.getOwnPropertyDescriptor(document, 'exitPointerLock')
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: document.body })
    Object.defineProperty(document, 'exitPointerLock', { configurable: true, value: exit })
    try {
      const { result } = renderSession()
      expect(result.current.open).toBe(false)
      expect(result.current.snapshot).toBeNull()
      expect(result.current.generation).toBe(0)
      act(() => result.current.toggle())
      expect(result.current.open).toBe(true)
      expect(exit).toHaveBeenCalledOnce()
      act(() => result.current.setOpen(false))
      expect(result.current.open).toBe(false)
    } finally {
      if (descriptor) Object.defineProperty(document, 'pointerLockElement', descriptor)
      else Reflect.deleteProperty(document, 'pointerLockElement')
      if (exitDescriptor) Object.defineProperty(document, 'exitPointerLock', exitDescriptor)
      else Reflect.deleteProperty(document, 'exitPointerLock')
    }
  })

  it('tags captures without a world id with the content hash and keeps only referenced assets', async () => {
    const { result, handle } = renderSession({ world: editorWorld, assets: editorAssets })
    expect(result.current.captureSnapshot()?.worldId).toBe(`document:${gameTesterWorldHash(editorWorld)}`)
    expect(handle.captureGameTesterSnapshot).toHaveBeenCalledWith('project:p1')

    const { payload, preview } = await result.current.captureWithPreview()
    expect(preview).toBeNull()
    expect(payload.snapshot.worldId).toBe(`document:${gameTesterWorldHash(editorWorld)}`)
    expect([...payload.assets.keys()]).toEqual(['tex-editor'])

    const moment = await result.current.captureMoment()
    expect(moment.payload.snapshot.worldId).toBe(`document:${gameTesterWorldHash(editorWorld)}`)
    expect(moment.hud).toMatchObject({ score: 3, speedMs: 2 })
    expect(moment.screenshot).toBeNull()
    expect(moment.payload.snapshot.diagnostics.unsupported).toContain('The game canvas screenshot was unavailable.')
  })

  it('keeps the captured source document independent of later edits', async () => {
    const world = structuredClone(editorWorld)
    const { result, handle } = renderSession({ world })
    handle.captureGameTesterMoment.mockResolvedValue({
      snapshot: snapshotOf(world), document: captureGameTesterDocument(world, editorAssets), screenshot: null, fps: 60, frameTimesMs: [], logs: [],
    })
    const { payload } = await result.current.captureWithPreview()
    world.entities[0]!.id = 'changed'
    expect(payload.world.entities[0]!.id).toBe('car')
    expect(gameTesterWorldHash(payload.world)).toBe(payload.snapshot.worldHash)
  })

  it('uses the rendered document and preserves its identity for saves and reports', async () => {
    const { result, handle } = renderSession({ world: editorWorld, assets: editorAssets })
    const saveSnapshot = snapshotOf(savedWorld)
    const reportSnapshot = snapshotOf(savedWorld)
    const sceneHash = reportSnapshot.worldHash
    const document = captureGameTesterDocument(savedWorld, savedAssets)
    handle.captureGameTesterMoment
      .mockResolvedValueOnce({ snapshot: saveSnapshot, document, screenshot: null })
      .mockResolvedValueOnce({ snapshot: reportSnapshot, document, screenshot: null })

    const { payload: save } = await result.current.captureWithPreview()
    const { payload: report } = await result.current.captureMoment()

    for (const payload of [save, report]) {
      expect(payload.snapshot.worldId).toBe(`document:${sceneHash}`)
      expect(payload.snapshot.worldHash).toBe(sceneHash)
      expect(payload.world).toEqual(savedWorld)
      expect(payload.world).not.toBe(savedWorld)
      expect([...payload.assets.keys()]).toEqual(['tex-saved'])
      expect(payload.assets.get('tex-saved')).toBe(savedAssets.get('tex-saved'))
    }
    expect(save.snapshot).toBe(saveSnapshot)
    expect(report.snapshot).not.toBe(reportSnapshot)
    expect(reportSnapshot.worldId).toBe(`document:${sceneHash}`)
    expect(reportSnapshot.worldHash).toBe(sceneHash)
    expect(reportSnapshot.diagnostics.unsupported).toEqual([])
    expect(report.snapshot.diagnostics.reportPrivacy).toEqual({ runtimeStateRedacted: false })
    expect(report.snapshot.diagnostics.unsupported).toContain('The game canvas screenshot was unavailable.')
  })

  it('rejects a mismatched rendered document rather than rewriting the snapshot hash', async () => {
    const { result, handle } = renderSession()
    handle.captureGameTesterMoment.mockResolvedValue({
      snapshot: snapshotOf(savedWorld), document: captureGameTesterDocument(editorWorld, editorAssets), screenshot: null,
    })
    await expect(result.current.captureWithPreview()).rejects.toThrow()
    await expect(result.current.captureMoment()).rejects.toThrow()
  })

  it('reports a missing capture and delegates the camera and the step to the scene', async () => {
    const { result, handle } = renderSession({}, false)
    await expect(result.current.captureWithPreview()).rejects.toThrow('The game is not ready to save.')
    await expect(result.current.captureMoment()).rejects.toThrow('The game is not ready to capture.')
    expect(result.current.restoreCamera({ position: [0, 0, 0] } as never)).toBe(true)
    expect(result.current.step()).toBe(true)
    expect(handle.stepGameTesterTick).toHaveBeenCalledOnce()
  })

  it('applies a save through the host document and pauses until the scene reports the restore', async () => {
    const { result, applyDocument, onPausedChange, handle } = renderSession()
    let restorePromise: Promise<unknown> = Promise.resolve()
    await act(async () => {
      restorePromise = result.current.restore(savedPayload, true)
      await Promise.resolve()
    })
    expect(applyDocument).toHaveBeenCalledWith({ world: savedWorld, assets: savedAssets })
    expect(onPausedChange).toHaveBeenCalledWith(true)
    expect(result.current.restoring).toBe(true)
    expect(result.current.snapshot).toBe(savedSnapshot)
    expect(result.current.generation).toBe(1)
    expect(result.current.worldId).toBe('project:p1')

    let restoreResult: unknown = null
    await act(async () => {
      result.current.onSceneRestored({ ok: true, warnings: [] })
      restoreResult = await restorePromise
    })
    expect(restoreResult).toEqual({ ok: true, warnings: [] })
    expect(result.current.restoring).toBe(false)
    expect(result.current.snapshot).toBeNull()
    expect(result.current.paused).toBe(true)
    expect(handle.captureGameTesterSnapshot).not.toHaveBeenCalled()
  })

  it('keeps the host document untouched when the confirmation is declined', async () => {
    const confirmRestore = vi.fn(async () => false)
    const { result, applyDocument, onPausedChange } = renderSession({ confirmRestore })
    const failures: Error[] = []
    await act(async () => {
      await result.current.restore(savedPayload, true).catch((error: Error) => { failures.push(error) })
    })
    expect(confirmRestore).toHaveBeenCalledOnce()
    expect(applyDocument).not.toHaveBeenCalled()
    expect(onPausedChange).not.toHaveBeenCalled()
    expect(result.current.restoring).toBe(false)
    expect(result.current.snapshot).toBeNull()
    expect(result.current.generation).toBe(0)
    expect(failures[0]?.message).toBe('Das Laden wurde abgebrochen. Die Welt im Editor bleibt unverändert.')
  })

  it('attempts to restore even when the saved world hash differs', async () => {
    const { result, applyDocument } = renderSession()
    const foreign: GameTesterSavePayload = { ...savedPayload, snapshot: { ...savedSnapshot, worldHash: 'different' } }
    let restored!: Promise<import('@/gameTester/snapshot').GameTesterRestoreResult>
    await act(async () => {
      restored = result.current.restore(foreign, true)
      await Promise.resolve()
    })
    expect(applyDocument).toHaveBeenCalledWith({ world: savedWorld, assets: savedAssets })
    await act(async () => {
      result.current.onSceneRestored({ ok: false, warnings: ['Missing entity'] })
      expect(await restored).toEqual({ ok: true, warnings: ['Missing entity'] })
    })
  })

  it('owns the restored document itself when the host applies nothing', async () => {
    const { result } = renderSession({ applyDocument: undefined, confirmRestore: undefined })
    let restorePromise: Promise<unknown> = Promise.resolve()
    await act(async () => {
      restorePromise = result.current.restore(savedPayload, false)
      await Promise.resolve()
    })
    expect(result.current.world).toBe(savedWorld)
    expect(result.current.assets).toBe(savedAssets)
    expect(result.current.worldId).toBe('project:p1')
    await act(async () => {
      result.current.onSceneRestored({ ok: true, warnings: [] })
      await restorePromise
    })
    expect(result.current.paused).toBe(false)
    expect(result.current.snapshot).toBeNull()
    expect(result.current.world).toBe(savedWorld)
  })

  it('keeps the partially restored world and returns warnings', async () => {
    // Hook-owned document (Play): the failed restore keeps the stored source world and clears the snapshot.
    const { result, onPausedChange } = renderSession({ applyDocument: undefined })
    let restorePromise: Promise<unknown> = Promise.resolve()
    await act(async () => {
      restorePromise = result.current.restore(savedPayload, false)
      await Promise.resolve()
    })
    await act(async () => {
      result.current.onSceneRestored({ ok: false, warnings: ['Missing entity extra'] })
      expect(await restorePromise).toEqual({ ok: true, warnings: ['Missing entity extra'] })
    })
    expect(result.current.restoring).toBe(false)
    expect(result.current.snapshot).toBeNull()
    expect(result.current.generation).toBe(1)
    expect(onPausedChange).toHaveBeenLastCalledWith(false)
    expect(result.current.world).toBe(savedWorld)
  })

  it('blocks a second restore while one is still loading', async () => {
    const { result } = renderSession()
    await act(async () => {
      void result.current.restore(savedPayload, true).catch(() => undefined)
      await Promise.resolve()
    })
    await expect(result.current.restore(savedPayload, true)).rejects.toThrow('Ein Spielstand wird bereits geladen.')
  })

  it('reserves the restore while awaiting host confirmation', async () => {
    let confirm!: (accepted: boolean) => void
    const confirmRestore = vi.fn(() => new Promise<boolean>((resolve) => { confirm = resolve }))
    const { result, applyDocument } = renderSession({ confirmRestore })
    const restore = result.current.restore(savedPayload, true)
    expect(applyDocument).not.toHaveBeenCalled()
    const duplicate = result.current.restore(savedPayload, true)
    const duplicateResult = duplicate.catch((error: Error) => error)
    await act(async () => {
      confirm(true)
      await Promise.resolve()
    })
    expect(confirmRestore).toHaveBeenCalledOnce()
    expect(await duplicateResult).toEqual(new Error('Ein Spielstand wird bereits geladen.'))
    expect(applyDocument).toHaveBeenCalledOnce()
    await act(async () => {
      result.current.onSceneRestored({ ok: true, warnings: [] })
      await restore
    })
  })

  it('allows another restore after confirmation is declined or rejects', async () => {
    const confirmRestore = vi.fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('Confirmation failed'))
      .mockResolvedValueOnce(true)
    const { result, applyDocument } = renderSession({ confirmRestore })
    await expect(result.current.restore(savedPayload, true)).rejects.toThrow('Das Laden wurde abgebrochen.')
    await expect(result.current.restore(savedPayload, true)).rejects.toThrow('Confirmation failed')
    expect(applyDocument).not.toHaveBeenCalled()
    let restore!: ReturnType<typeof result.current.restore>
    await act(async () => {
      restore = result.current.restore(savedPayload, true)
      await Promise.resolve()
    })
    expect(applyDocument).toHaveBeenCalledOnce()
    await act(async () => {
      result.current.onSceneRestored({ ok: true, warnings: [] })
      await expect(restore).resolves.toEqual({ ok: true, warnings: [] })
    })
  })

  it('cancels a pending confirmation when the session unmounts', async () => {
    let confirm!: (accepted: boolean) => void
    const confirmRestore = () => new Promise<boolean>((resolve) => { confirm = resolve })
    const { result, applyDocument, onPausedChange, unmount } = renderSession({ confirmRestore })
    const restore = result.current.restore(savedPayload, true)
    const rejected = vi.fn()
    const failure = restore.catch((error: Error) => { rejected(error); return error })
    unmount()
    await act(async () => { await Promise.resolve() })
    expect(rejected).toHaveBeenCalledWith(new Error('The game tester was closed.'))
    confirm(true)
    await Promise.resolve()
    expect(applyDocument).not.toHaveBeenCalled()
    expect(onPausedChange).not.toHaveBeenCalled()
    expect(await failure).toEqual(new Error('The game tester was closed.'))
  })

  it('clears the restore when the host cannot apply the document and accepts a retry', async () => {
    vi.useFakeTimers()
    try {
      const applyDocument = vi.fn().mockImplementationOnce(() => { throw new Error('Host failed') })
      const { result } = renderSession({ applyDocument })
      await act(async () => {
        await expect(result.current.restore(savedPayload, true)).rejects.toThrow('Host failed')
      })
      expect(result.current.restoring).toBe(false)
      expect(result.current.snapshot).toBeNull()
      let restore!: ReturnType<typeof result.current.restore>
      await act(async () => {
        restore = result.current.restore(savedPayload, false)
      })
      expect(result.current.restoring).toBe(true)
      await act(async () => {
        result.current.onSceneRestored({ ok: true, warnings: [] })
        await expect(restore).resolves.toEqual({ ok: true, warnings: [] })
      })
      const generation = result.current.generation
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
      expect(result.current.generation).toBe(generation)
      expect(result.current.paused).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears a timed-out restore and ignores an earlier scene callback during a retry', async () => {
    vi.useFakeTimers()
    try {
      const { result } = renderSession()
      let first!: Promise<unknown>
      await act(async () => {
        first = result.current.restore(savedPayload, false).catch((error: Error) => error)
      })
      const staleCallback = result.current.onSceneRestored
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
      expect(await first).toEqual(new Error('Laden dauerte zu lange. Die Ausgangswelt wurde pausiert neu geladen.'))
      expect(result.current.restoring).toBe(false)
      expect(result.current.snapshot).toBeNull()
      expect(result.current.paused).toBe(true)
      let retry!: ReturnType<typeof result.current.restore>
      await act(async () => { retry = result.current.restore(savedPayload, false) })
      act(() => staleCallback({ ok: true, warnings: ['Stale callback'] }))
      expect(result.current.restoring).toBe(true)
      await act(async () => {
        result.current.onSceneRestored({ ok: true, warnings: [] })
        await expect(retry).resolves.toEqual({ ok: true, warnings: [] })
      })
      expect(result.current.paused).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects a fatal bootstrap, remounts paused, and ignores its callback during a retry', async () => {
    const { result, onPausedChange, applyDocument } = renderSession()
    let first!: Promise<unknown>
    await act(async () => {
      first = result.current.restore(savedPayload, false).catch((error: Error) => error)
    })
    const staleCallback = result.current.onSceneRestored
    const generation = result.current.generation
    await act(async () => {
      staleCallback({ ok: false, fatal: true, warnings: ['Physics initialization failed'] })
      expect(await first).toEqual(expect.objectContaining({ message: expect.stringContaining('pausiert neu geladen') }))
    })
    expect(result.current.restoring).toBe(false)
    expect(result.current.snapshot).toBeNull()
    expect(result.current.generation).toBeGreaterThan(generation)
    expect(result.current.paused).toBe(true)
    expect(onPausedChange).toHaveBeenLastCalledWith(true)
    expect(applyDocument).toHaveBeenCalledOnce()

    let retry!: ReturnType<typeof result.current.restore>
    await act(async () => { retry = result.current.restore(savedPayload, false) })
    act(() => staleCallback({ ok: false, fatal: true, warnings: ['Late failure'] }))
    expect(result.current.restoring).toBe(true)
    expect(result.current.snapshot).toBe(savedSnapshot)
    await act(async () => {
      result.current.onSceneRestored({ ok: true, warnings: [] })
      await expect(retry).resolves.toEqual({ ok: true, warnings: [] })
    })
    expect(result.current.paused).toBe(false)
    expect(result.current.restoring).toBe(false)
  })

  it('finishes a partially applied restore with warnings and the requested pause state', async () => {
    const { result, onPausedChange } = renderSession()
    let restore!: ReturnType<typeof result.current.restore>
    await act(async () => { restore = result.current.restore(savedPayload, false) })
    const generation = result.current.generation
    await act(async () => {
      result.current.onSceneRestored({ ok: false, warnings: ['Missing entity'] })
      await expect(restore).resolves.toEqual({ ok: true, warnings: ['Missing entity'] })
    })
    expect(result.current.generation).toBe(generation)
    expect(result.current.snapshot).toBeNull()
    expect(result.current.restoring).toBe(false)
    expect(onPausedChange).toHaveBeenLastCalledWith(false)
  })
})
