import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useBuilderPoseSyncSave } from '@/hooks/useBuilderPoseSyncSave'
import type { SceneViewHandle } from '@/components/SceneView'
import type { RefObject } from 'react'

function makePoses() {
  return new Map([
    [
      'e1',
      {
        position: [0, 1, 0] as const,
        rotation: [0, 0, 0, 1] as const,
        scale: [1, 1, 1] as const,
      },
    ],
  ])
}

function makeParams(overrides: Partial<Parameters<typeof useBuilderPoseSyncSave>[0]> = {}) {
  const poses = makePoses()
  const getAllPoses = vi.fn(() => poses)
  const sceneViewRef: RefObject<SceneViewHandle | null> = {
    current: {
      getAllPoses,
    } as unknown as SceneViewHandle,
  }

  const fileShortcutHandlersRef = {
    current: {
      onSave: () => {},
      onSaveAs: () => {},
      onNew: () => {},
    },
  }

  return {
    sceneViewRef,
    fileShortcutHandlersRef,
    currentProject: { id: 'proj-1', name: 'My World', isDirty: false },
    projects: [{ id: 'proj-1', name: 'My World', updatedAt: 0 }],
    saveProject: vi.fn().mockResolvedValue(true),
    saveProjectAs: vi.fn().mockResolvedValue(true),
    saveToProject: vi.fn().mockResolvedValue(true),
    syncPosesFromScene: vi.fn(),
    newProject: vi.fn(),
    loadProject: vi.fn(),
    reloadWorld: vi.fn().mockResolvedValue(true),
    loadExampleWorld: vi.fn(),
    ...overrides,
  }
}

describe('useBuilderPoseSyncSave', () => {
  beforeEach(() => {
    vi.stubGlobal('confirm', vi.fn(() => true))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('flushes live poses before saving when poses exist', async () => {
    const params = makeParams()
    const order: string[] = []
    vi.mocked(params.syncPosesFromScene).mockImplementation(() => {
      order.push('scene')
    })
    vi.mocked(params.saveProject).mockImplementation(async () => {
      order.push('io')
      return true
    })

    const { result } = renderHook(() => useBuilderPoseSyncSave(params))

    await act(async () => {
      await result.current.handleSave()
    })

    expect(order).toEqual(['scene', 'io'])
    expect(params.syncPosesFromScene).toHaveBeenCalledTimes(1)
    expect(params.saveProject).toHaveBeenCalledTimes(1)
  })

  it.each(['handleSave', 'handleSaveDialogSaveNew', 'handleSaveDialogOverwrite'] as const)(
    '%s does not reapply captured poses after delayed save completion', async (handler) => {
      const params = makeParams()
      let completeSave!: (saved: boolean) => void
      const delayedSave = new Promise<boolean>((resolve) => { completeSave = resolve })
      vi.mocked(params.saveProject).mockReturnValue(delayedSave)
      vi.mocked(params.saveProjectAs).mockReturnValue(delayedSave)
      vi.mocked(params.saveToProject).mockReturnValue(delayedSave)
      const { result } = renderHook(() => useBuilderPoseSyncSave(params))
      let pending!: Promise<void>
      act(() => { pending = result.current[handler]('project-2') })
      expect(params.syncPosesFromScene).toHaveBeenCalledTimes(1)

      // A newer scene edit (or replacement document) can arrive while storage is pending.
      vi.mocked(params.syncPosesFromScene).mockClear()
      await act(async () => { completeSave(true); await pending })
      expect(params.syncPosesFromScene).not.toHaveBeenCalled()
    },
  )

  it('save skips pose sync when getAllPoses returns null', async () => {
    const params = makeParams({
      sceneViewRef: {
        current: {
          getAllPoses: vi.fn(() => null),
        } as unknown as SceneViewHandle,
      },
    })

    const { result } = renderHook(() => useBuilderPoseSyncSave(params))

    await act(async () => {
      await result.current.handleSave()
    })

    expect(params.syncPosesFromScene).not.toHaveBeenCalled()
    expect(params.saveProject).toHaveBeenCalledTimes(1)
  })

  it('opens save dialog when project has no id', async () => {
    const params = makeParams({
      currentProject: { id: null, name: 'Untitled', isDirty: false },
    })
    const { result } = renderHook(() => useBuilderPoseSyncSave(params))

    expect(result.current.showSaveDialog).toBe(false)
    await act(async () => {
      await result.current.handleSave()
    })
    expect(result.current.showSaveDialog).toBe(true)
    expect(params.saveProject).not.toHaveBeenCalled()
  })

  it('saves a synced repository project with no IndexedDB id and flushes poses before IO', async () => {
    const params = makeParams({
      currentProject: { id: null, name: 'repo_world', repositoryWorldId: 'repo_world', isDirty: true },
    })
    const order: string[] = []
    vi.mocked(params.syncPosesFromScene).mockImplementation(() => { order.push('scene') })
    vi.mocked(params.saveProject).mockImplementation(async () => { order.push('io'); return true })
    const { result } = renderHook(() => useBuilderPoseSyncSave(params))

    await act(async () => { await result.current.handleSave() })

    expect(order).toEqual(['scene', 'io'])
    expect(result.current.showSaveDialog).toBe(false)
    expect(result.current.saveSnackbarMessage).toBe('Saved to repository')
  })

  it('does not open a synced world when the user cancels the dirty confirmation', () => {
    vi.stubGlobal('confirm', vi.fn(() => false))
    const params = makeParams({ currentProject: { id: null, name: 'Untitled', isDirty: true } })
    const { result } = renderHook(() => useBuilderPoseSyncSave(params))
    const world = { version: '1.0', world: { gravity: [0, -9.81, 0] as [number, number, number] }, entities: [] }

    expect(result.current.handleOpenExampleWorld(world, 'repo_world', undefined, { syncToRepository: true })).toBe(false)
    expect(params.loadExampleWorld).not.toHaveBeenCalled()
  })

  it('forwards file shortcut handlers on each render', async () => {
    const params = makeParams()
    renderHook(() => useBuilderPoseSyncSave(params))

    await waitFor(() => {
      expect(params.fileShortcutHandlersRef.current.onSave).not.toBe(params.fileShortcutHandlersRef.current.onNew)
    })

    await act(async () => {
      params.fileShortcutHandlersRef.current.onSave()
    })
    expect(params.saveProject).toHaveBeenCalled()
  })

  it('handleNew respects dirty confirm', () => {
    const confirmMock = vi.fn(() => false)
    vi.stubGlobal('confirm', confirmMock)
    const params = makeParams({
      currentProject: { id: 'p', name: 'X', isDirty: true },
    })
    const { result } = renderHook(() => useBuilderPoseSyncSave(params))

    act(() => {
      result.current.handleNew()
    })

    expect(confirmMock).toHaveBeenCalled()
    expect(params.newProject).not.toHaveBeenCalled()
  })

  it('handleReload calls reloadWorld (saved and example worlds)', () => {
    const params = makeParams({
      currentProject: { id: null, name: 'example_world', isDirty: false },
    })
    const { result } = renderHook(() => useBuilderPoseSyncSave(params))

    act(() => {
      result.current.handleReload()
    })

    expect(params.reloadWorld).toHaveBeenCalledTimes(1)
  })

  it('registers beforeunload when project is dirty', () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const params = makeParams({
      currentProject: { id: 'p', name: 'X', isDirty: true },
    })
    renderHook(() => useBuilderPoseSyncSave(params))

    expect(addSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function))
    addSpy.mockRestore()
  })
})
