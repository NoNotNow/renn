import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { type MutableRefObject, type ChangeEvent } from 'react'
import { ProjectProvider } from './ProjectContext'
import { useProjectContext } from '@/hooks/useProjectContext'
import type { RennWorld, Vec3, Rotation } from '@/types/world'
import * as exampleWorldLoader from '@/utils/loadExampleWorldFromPublicBase'

// ------------------------------------------------------------------
// Mock persistence
// vi.mock factory is hoisted before variable declarations, so we use
// vi.hoisted() to ensure the mock functions are available in the factory.
// ------------------------------------------------------------------

const {
  mockSaveProject,
  mockListProjects,
  mockLoadProject,
  mockLoadAllAssets,
  mockListModelPresets,
  mockSavePlaySessionWorld,
} = vi.hoisted(() => ({
  mockSaveProject: vi.fn().mockResolvedValue(undefined),
  mockListProjects: vi.fn().mockResolvedValue([]),
  mockLoadProject: vi.fn(),
  mockLoadAllAssets: vi.fn().mockResolvedValue(new Map()),
  mockListModelPresets: vi.fn().mockResolvedValue([]),
  mockSavePlaySessionWorld: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/persistence/indexedDb', () => ({
  createIndexedDbPersistence: () => ({
    listProjects: mockListProjects,
    loadProject: mockLoadProject,
    saveProject: mockSaveProject,
    deleteProject: vi.fn().mockResolvedValue(undefined),
    exportProject: vi.fn(),
    importProject: vi.fn(),
    savePlaySessionWorld: mockSavePlaySessionWorld,
    loadPlaySessionWorld: vi.fn().mockResolvedValue(null),
    saveAsset: vi.fn().mockResolvedValue(undefined),
    deleteAsset: vi.fn(),
    listAllAssets: vi.fn().mockResolvedValue([]),
    loadAllAssets: mockLoadAllAssets,
    loadAssetPreview: vi.fn().mockResolvedValue(null),
    listModelPresets: mockListModelPresets,
    saveModelPreset: vi.fn().mockResolvedValue(undefined),
    deleteModelPreset: vi.fn().mockResolvedValue(undefined),
  }),
}))

const mockSyncExampleWorld = vi.hoisted(() => vi.fn<(exampleWorldId: string, world: RennWorld, assets: Map<string, Blob>) => Promise<void>>().mockResolvedValue(undefined))
vi.mock('@/agent/syncExampleWorldToDisk', () => ({ syncExampleWorldToDisk: mockSyncExampleWorld }))

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

type ContextValue = ReturnType<typeof useProjectContext>

function ContextCapture({
  capture,
}: {
  capture: MutableRefObject<ContextValue | null>
}) {
  capture.current = useProjectContext()
  return null
}

function renderContext(): MutableRefObject<ContextValue | null> {
  const captured: MutableRefObject<ContextValue | null> = { current: null }
  render(
    <MemoryRouter>
      <ProjectProvider>
        <ContextCapture capture={captured} />
      </ProjectProvider>
    </MemoryRouter>
  )
  return captured
}

async function flushEffects() {
  await act(async () => {
    await Promise.resolve()
  })
}

function createLocalStorageMock(initial?: Record<string, string>) {
  const storage = new Map<string, string>(Object.entries(initial ?? {}))
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value)
    },
    removeItem: (key: string) => {
      storage.delete(key)
    },
  })
  return storage
}

// sampleWorld uses 'car' as the primary dynamic entity (id: 'car', position: [0, 2, 0])
const CAR_ID = 'car'
const UPDATED_POSITION: Vec3 = [10, 20, 30]
const UNCHANGED_ROTATION: Rotation = [0, 0, 0]
const UNCHANGED_SCALE: Vec3 = [1, 1, 1]

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------

describe('ProjectContext – save includes synced poses', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockListProjects.mockResolvedValue([])
    mockLoadAllAssets.mockResolvedValue(new Map())
    if (typeof localStorage?.removeItem === 'function') {
      localStorage.removeItem('renn-last-project-id')
    }
  })

  it('saveProjectAs persists synced poses, not the stale pre-sync world', async () => {
    const captured = renderContext()
    await flushEffects()

    const ctx = captured.current!

    // Simulate the scene reporting an updated car position
    const poses = new Map<string, { position: Vec3; rotation: Rotation; scale: Vec3 }>([
      [CAR_ID, { position: UPDATED_POSITION, rotation: UNCHANGED_ROTATION, scale: UNCHANGED_SCALE }],
    ])

    act(() => {
      ctx.syncPosesFromScene(poses)
    })

    await act(async () => {
      await ctx.saveProjectAs('My World')
    })

    expect(mockSaveProject).toHaveBeenCalledOnce()
    const savedWorld = mockSaveProject.mock.calls[0][2].world
    const savedCar = savedWorld.entities.find((e: { id: string }) => e.id === CAR_ID)
    expect(savedCar?.position).toEqual(UPDATED_POSITION)
  })

  it('saveProject persists synced poses when the project already has an id', async () => {
    const projectId = 'existing-proj'
    const savedWorldData = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] as Vec3 },
      entities: [
        { id: CAR_ID, bodyType: 'dynamic' as const, shape: { type: 'box' as const, width: 2, height: 1, depth: 4 }, position: [0, 2, 0] as Vec3 },
      ],
    }

    mockListProjects.mockResolvedValue([{ id: projectId, name: 'Existing', updatedAt: Date.now() }])
    mockLoadProject.mockResolvedValue({ world: savedWorldData, assets: new Map(), entityWorkHistory: [] })

    const captured = renderContext()
    await flushEffects()

    // Load the project so currentProject.id is set
    await act(async () => {
      await captured.current!.loadProject(projectId)
    })

    const ctx = captured.current!
    expect(ctx.currentProject.id).toBe(projectId)

    // Sync updated poses
    const poses = new Map<string, { position: Vec3; rotation: Rotation; scale: Vec3 }>([
      [CAR_ID, { position: UPDATED_POSITION, rotation: UNCHANGED_ROTATION, scale: UNCHANGED_SCALE }],
    ])

    act(() => {
      ctx.syncPosesFromScene(poses)
    })

    await act(async () => {
      await ctx.saveProject()
    })

    // Find the last saveProject call (there may be calls from earlier setup)
    const saveCalls = mockSaveProject.mock.calls
    expect(saveCalls.length).toBeGreaterThanOrEqual(1)
    const lastSavedWorld = saveCalls[saveCalls.length - 1][2].world
    const savedCar = lastSavedWorld.entities.find((e: { id: string }) => e.id === CAR_ID)
    expect(savedCar?.position).toEqual(UPDATED_POSITION)
  })

  it('saveToProject persists synced poses when overwriting an existing project', async () => {
    const targetId = 'target-proj'
    mockListProjects.mockResolvedValue([{ id: targetId, name: 'Target', updatedAt: Date.now() }])

    const captured = renderContext()
    await flushEffects()

    const ctx = captured.current!

    // Sync updated poses into the default world
    const poses = new Map<string, { position: Vec3; rotation: Rotation; scale: Vec3 }>([
      [CAR_ID, { position: UPDATED_POSITION, rotation: UNCHANGED_ROTATION, scale: UNCHANGED_SCALE }],
    ])

    act(() => {
      ctx.syncPosesFromScene(poses)
    })

    await act(async () => {
      await ctx.saveToProject(targetId)
    })

    expect(mockSaveProject).toHaveBeenCalledOnce()
    const savedWorld = mockSaveProject.mock.calls[0][2].world
    const savedCar = savedWorld.entities.find((e: { id: string }) => e.id === CAR_ID)
    expect(savedCar?.position).toEqual(UPDATED_POSITION)
  })
})


describe('ProjectContext – browser save lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockListProjects.mockResolvedValue([])
    mockLoadAllAssets.mockResolvedValue(new Map())
    createLocalStorageMock()
  })

  afterEach(() => vi.unstubAllGlobals())

  it('keeps edits made during an existing project save dirty', async () => {
    const captured = renderContext()
    await flushEffects()
    const context = () => captured.current!
    await act(async () => { expect(await context().saveProjectAs('Original')).toBe(true) })
    const projectId = context().currentProject.id
    let complete!: () => void
    mockSaveProject.mockImplementationOnce(() => new Promise<void>((resolve) => { complete = resolve }))
    let pending!: Promise<boolean>
    await act(async () => { pending = context().saveProject() })
    act(() => context().updateWorld((world) => ({ ...world, world: { ...world.world, gravity: [0, -4, 0] } })))
    await act(async () => { complete(); expect(await pending).toBe(true) })
    expect(context().currentProject).toMatchObject({ id: projectId, name: 'Original', isDirty: true })
    expect(context().world.world.gravity).toEqual([0, -4, 0])
  })
  it.each(['save', 'save as', 'save to'] as const)('does not adopt the old identity when a document is replaced during %s', async (operation) => {
    mockListProjects.mockResolvedValue([{ id: 'target', name: 'Target', updatedAt: 1 }])
    const captured = renderContext()
    await flushEffects()
    const context = () => captured.current!
    let complete!: () => void
    mockSaveProject.mockImplementationOnce(() => new Promise<void>((resolve) => { complete = resolve }))
    let pending!: Promise<boolean>
    await act(async () => {
      pending = operation === 'save' ? context().saveProject()
        : operation === 'save as' ? context().saveProjectAs('Old World')
        : context().saveToProject('target')
    })
    act(() => {
      context().loadExampleWorld(context().world, 'replacement')
      context().updateWorld((world) => ({ ...world, world: { ...world.world, gravity: [0, -6, 0] } }))
    })
    await act(async () => { complete(); expect(await pending).toBe(true) })
    expect(context().currentProject).toEqual({ id: null, name: 'replacement', exampleWorldId: 'replacement', isDirty: true })
    expect(context().world.world.gravity).toEqual([0, -6, 0])
    expect(localStorage.getItem('renn-last-project-id')).toBeNull()
  })

  it.each(['save as', 'save to'] as const)('adopts the destination and keeps later edits dirty during %s', async (operation) => {
    mockListProjects.mockResolvedValue([{ id: 'target', name: 'Target', updatedAt: 1 }])
    const captured = renderContext()
    await flushEffects()
    const context = () => captured.current!
    let complete!: () => void
    mockSaveProject.mockImplementationOnce(() => new Promise<void>((resolve) => { complete = resolve }))
    let pending!: Promise<boolean>
    await act(async () => {
      pending = operation === 'save as' ? context().saveProjectAs('Copy') : context().saveToProject('target')
    })
    act(() => context().recordEntityWorkHistory(CAR_ID))
    await act(async () => { complete(); expect(await pending).toBe(true) })
    const destinationId = operation === 'save as' ? mockSaveProject.mock.calls[0][0] : 'target'
    const destinationName = operation === 'save as' ? 'Copy' : 'Target'
    expect(context().currentProject).toEqual({ id: destinationId, name: destinationName, isDirty: true })
    expect(context().entityWorkHistory).toEqual([CAR_ID])
    expect(localStorage.getItem('renn-last-project-id')).toBe(destinationId)
  })

  it('saves a coherent world, asset map and history from the invocation during save to', async () => {
    mockListProjects.mockResolvedValue([{ id: 'target', name: 'Target', updatedAt: 1 }])
    const captured = renderContext()
    await flushEffects()
    const context = () => captured.current!
    const blob = new Blob(['initial'])
    act(() => { context().updateAssets(() => new Map([['initial', blob]])) })
    const initialGravity = context().world.world.gravity
    let resolveList!: (projects: Array<{ id: string; name: string; updatedAt: number }>) => void
    mockListProjects.mockImplementationOnce(() => new Promise((resolve) => { resolveList = resolve }))
    let pending!: Promise<boolean>
    await act(async () => { pending = context().saveToProject('target') })
    act(() => {
      context().updateWorld((world) => ({ ...world, world: { ...world.world, gravity: [0, -4, 0] } }))
      context().updateAssets(() => new Map([['later', new Blob(['later'])]]))
      context().recordEntityWorkHistory(CAR_ID)
    })
    await act(async () => {
      resolveList([{ id: 'target', name: 'Target', updatedAt: 1 }])
      expect(await pending).toBe(true)
    })
    expect(mockSaveProject).toHaveBeenCalledOnce()
    expect(mockSaveProject.mock.calls[0][2]).toMatchObject({
      world: { world: { gravity: initialGravity } },
      assets: new Map([['initial', blob]]),
      entityWorkHistory: [],
    })
    expect(context().currentProject).toEqual({ id: 'target', name: 'Target', isDirty: true })
  })

  it('captures same-tick camera and asset changes before saving', async () => {
    const captured = renderContext()
    await flushEffects()
    const blob = new Blob(['same tick'])
    let saving!: Promise<boolean>
    await act(async () => {
      captured.current!.setCameraControl('follow')
      captured.current!.setCameraTarget('car')
      captured.current!.updateAssets(() => new Map([['same-tick', blob]]))
      saving = captured.current!.saveProjectAs('Snapshot')
      expect(await saving).toBe(true)
    })
    expect(mockSaveProject.mock.calls[0][2]).toMatchObject({
      world: { world: { camera: { control: 'follow', target: 'car' } } },
      assets: new Map([['same-tick', blob]]),
    })
  })

  it('persists overlapping saves to the same project in request order', async () => {
    const captured = renderContext()
    await flushEffects()
    const context = () => captured.current!
    let complete!: () => void
    mockSaveProject.mockImplementationOnce(() => new Promise<void>((resolve) => { complete = resolve }))
    let first!: Promise<boolean>
    let second!: Promise<boolean>
    await act(async () => { first = context().saveToProject('target') })
    act(() => context().updateWorld((world) => ({ ...world, world: { ...world.world, gravity: [0, -3, 0] } })))
    await act(async () => { second = context().saveToProject('target') })
    expect(mockSaveProject).toHaveBeenCalledTimes(1)
    await act(async () => {
      complete()
      expect(await first).toBe(true)
      expect(await second).toBe(true)
    })
    expect(mockSaveProject).toHaveBeenCalledTimes(2)
    expect(mockSaveProject.mock.calls[1][2].world.world.gravity).toEqual([0, -3, 0])
    expect(context().currentProject).toMatchObject({ id: 'target', isDirty: false })
  })

  it('keeps camera changes made during a save dirty', async () => {
    const captured = renderContext()
    await flushEffects()
    let complete!: () => void
    mockSaveProject.mockImplementationOnce(() => new Promise<void>((resolve) => { complete = resolve }))
    let saving!: Promise<boolean>
    await act(async () => { saving = captured.current!.saveProjectAs('Camera') })
    act(() => captured.current!.setCameraTarget('another-target'))
    await act(async () => { complete(); expect(await saving).toBe(true) })
    expect(captured.current!.currentProject.isDirty).toBe(true)
  })

})

describe('ProjectContext – repository sync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockListProjects.mockResolvedValue([])
    mockSyncExampleWorld.mockResolvedValue(undefined)
    vi.stubEnv('DEV', true)
    createLocalStorageMock()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('saves the live world and asset map to the repository without creating a browser project', async () => {
    const captured = renderContext()
    await flushEffects()
    const assets = new Map([['texture', new Blob(['image'])]])
    act(() => captured.current!.loadExampleWorld(captured.current!.world, 'repo_world', assets, { syncToRepository: true }))
    const poses = new Map([[CAR_ID, { position: UPDATED_POSITION, rotation: UNCHANGED_ROTATION }]])
    act(() => captured.current!.syncPosesFromScene(poses))
    act(() => captured.current!.updateWorld((world) => ({ ...world })))
    await act(async () => { expect(await captured.current!.saveProject()).toBe(true) })
    expect(mockSyncExampleWorld).toHaveBeenCalledOnce()
    expect(mockSyncExampleWorld.mock.calls[0][0]).toBe('repo_world')
    expect(mockSyncExampleWorld.mock.calls[0][1].entities.find((entity) => entity.id === CAR_ID)?.position).toEqual(UPDATED_POSITION)
    expect(mockSyncExampleWorld.mock.calls[0][2]).toEqual(assets)
    expect(mockSaveProject).not.toHaveBeenCalled()
    expect(captured.current!.currentProject).toMatchObject({ id: null, repositoryWorldId: 'repo_world', isDirty: false })
  })

  it('remains dirty if edits are made during the repository save', async () => {
    const captured = renderContext()
    await flushEffects()
    let complete!: () => void
    mockSyncExampleWorld.mockImplementationOnce(() => new Promise<void>((resolve) => { complete = resolve }))
    act(() => captured.current!.loadExampleWorld(captured.current!.world, 'repo_world', undefined, { syncToRepository: true }))
    let pending!: Promise<boolean>
    await act(async () => { pending = captured.current!.saveProject() })
    act(() => captured.current!.updateWorld((world) => ({ ...world })))
    await act(async () => { complete(); await pending })
    expect(captured.current!.currentProject.isDirty).toBe(true)
  })

  it('leaves repository mode when opening an ordinary project', async () => {
    const captured = renderContext()
    await flushEffects()
    act(() => captured.current!.loadExampleWorld(captured.current!.world, 'repo_world', undefined, { syncToRepository: true }))
    act(() => captured.current!.newProject())
    expect(captured.current!.currentProject.repositoryWorldId).toBeUndefined()
  })
})

describe('ProjectContext – model persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockListProjects.mockResolvedValue([])
    mockLoadAllAssets.mockResolvedValue(new Map())
    if (typeof localStorage?.removeItem === 'function') {
      localStorage.removeItem('renn-last-project-id')
    }
  })

  it('loadProject populates world.entities model and assets map', async () => {
    const projectId = 'model-proj'
    const modelId = 'car.glb'
    const savedWorldData = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] as Vec3 },
      entities: [
        {
          id: CAR_ID,
          bodyType: 'dynamic' as const,
          shape: { type: 'box' as const, width: 2, height: 1, depth: 4 },
          model: modelId,
        },
      ],
      assets: {
        [modelId]: { path: `assets/${modelId}`, type: 'model' as const },
      },
    }

    const modelBlob = new Blob(['model-bytes'], { type: 'model/gltf-binary' })
    mockListProjects.mockResolvedValue([{ id: projectId, name: 'Model Project', updatedAt: Date.now() }])
    mockLoadProject.mockResolvedValue({
      world: savedWorldData,
      assets: new Map([[modelId, modelBlob]]),
      entityWorkHistory: [],
    })

    const captured = renderContext()
    await flushEffects()

    await act(async () => {
      await captured.current!.loadProject(projectId)
    })

    const ctx = captured.current!
    const loadedEntity = ctx.world.entities.find((e) => e.id === CAR_ID)
    expect(loadedEntity?.model).toBe(modelId)
    expect(ctx.assets.has(modelId)).toBe(true)
  })

  it('saveProject preserves entity.model and world.assets', async () => {
    const projectId = 'model-proj-save'
    const modelId = 'car.glb'
    const savedWorldData = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] as Vec3 },
      entities: [
        {
          id: CAR_ID,
          bodyType: 'dynamic' as const,
          shape: { type: 'box' as const, width: 2, height: 1, depth: 4 },
          model: modelId,
        },
      ],
      assets: {
        [modelId]: { path: `assets/${modelId}`, type: 'model' as const },
      },
    }

    const modelBlob = new Blob(['model-bytes'], { type: 'model/gltf-binary' })
    mockListProjects.mockResolvedValue([{ id: projectId, name: 'Model Project', updatedAt: Date.now() }])
    mockLoadProject.mockResolvedValue({
      world: savedWorldData,
      assets: new Map([[modelId, modelBlob]]),
      entityWorkHistory: [],
    })

    const captured = renderContext()
    await flushEffects()

    // Load project first so currentProject.id is set and world/assets populated
    await act(async () => {
      await captured.current!.loadProject(projectId)
    })

    const ctx = captured.current!

    await act(async () => {
      await ctx.saveProject()
    })

    const saveCalls = mockSaveProject.mock.calls
    expect(saveCalls.length).toBeGreaterThanOrEqual(1)
    const lastArgs = saveCalls[saveCalls.length - 1]
    const savedWorld = lastArgs[2].world as { entities: Array<{ id: string; model?: string }>; assets?: Record<string, { path: string; type: string }> }
    const savedEntity = savedWorld.entities.find((e) => e.id === CAR_ID)
    expect(savedEntity?.model).toBe(modelId)
    expect(savedWorld.assets && savedWorld.assets[modelId]).toBeDefined()
  })
})

describe('ProjectContext – restore last project on reload', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockLoadAllAssets.mockResolvedValue(new Map())
    createLocalStorageMock()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reopens the last saved project from localStorage on mount', async () => {
    const projectId = 'last-open-proj'
    const savedWorldData = {
      version: '1.0',
      world: { gravity: [0, -9.81, 0] as Vec3 },
      entities: [
        { id: CAR_ID, bodyType: 'dynamic' as const, shape: { type: 'box' as const, width: 2, height: 1, depth: 4 }, position: [5, 2, 0] as Vec3 },
      ],
    }

    mockListProjects.mockResolvedValue([{ id: projectId, name: 'Last Open', updatedAt: Date.now() }])
    mockLoadProject.mockResolvedValue({ world: savedWorldData, assets: new Map(), entityWorkHistory: [] })
    createLocalStorageMock({ 'renn-last-project-id': projectId })

    const captured = renderContext()
    await flushEffects()

    const ctx = captured.current!
    expect(mockLoadProject).toHaveBeenCalledWith(projectId)
    expect(ctx.currentProject.id).toBe(projectId)
    expect(ctx.currentProject.name).toBe('Last Open')
    expect(ctx.world.entities.find((e) => e.id === CAR_ID)?.position).toEqual([5, 2, 0])
  })

  it('falls back to a fresh project when the stored project cannot be loaded', async () => {
    mockListProjects.mockResolvedValue([])
    mockLoadProject.mockRejectedValue(new Error('Project not found'))
    const storage = createLocalStorageMock({ 'renn-last-project-id': 'missing-proj' })

    const captured = renderContext()
    await flushEffects()

    const ctx = captured.current!
    expect(mockLoadProject).toHaveBeenCalledWith('missing-proj')
    expect(ctx.currentProject.id).toBeNull()
    expect(ctx.currentProject.name).toBe('Untitled')
    expect(storage.has('renn-last-project-id')).toBe(false)
  })

  it('newProject clears the stored last project id', async () => {
    mockListProjects.mockResolvedValue([])
    const storage = createLocalStorageMock({ 'renn-last-project-id': 'stale-proj' })

    const captured = renderContext()
    await flushEffects()

    act(() => {
      captured.current!.newProject()
    })

    expect(storage.has('renn-last-project-id')).toBe(false)
  })
})

describe('ProjectContext – document replacement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockListProjects.mockResolvedValue([])
    mockLoadAllAssets.mockResolvedValue(new Map())
    createLocalStorageMock()
    vi.stubGlobal('confirm', vi.fn(() => true))
    vi.stubGlobal('alert', vi.fn())
  })

  afterEach(() => vi.unstubAllGlobals())

  it('keeps the most recently requested project when an earlier load finishes later', async () => {
    const captured = renderContext()
    await flushEffects()
    const context = () => captured.current!
    const base = context().world
    const olderWorld: RennWorld = { ...base, world: { ...base.world, gravity: [0, -3, 0] } }
    const newerWorld: RennWorld = { ...base, world: { ...base.world, gravity: [0, -7, 0] } }
    let finishOlder!: (value: { world: RennWorld; assets: Map<string, Blob> }) => void
    mockLoadProject
      .mockImplementationOnce(() => new Promise((resolve) => { finishOlder = resolve }))
      .mockResolvedValueOnce({ world: newerWorld, assets: new Map() })
    mockListProjects.mockResolvedValue([
      { id: 'older', name: 'Older', updatedAt: 1 },
      { id: 'newer', name: 'Newer', updatedAt: 2 },
    ])

    let olderLoad!: Promise<boolean>
    act(() => { olderLoad = context().loadProject('older') })
    await act(async () => { expect(await context().loadProject('newer')).toBe(true) })
    await act(async () => {
      finishOlder({ world: olderWorld, assets: new Map() })
      expect(await olderLoad).toBe(false)
    })

    expect(context().currentProject).toEqual({ id: 'newer', name: 'Newer', isDirty: false })
    expect(context().world.world.gravity).toEqual([0, -7, 0])
    expect(localStorage.getItem('renn-last-project-id')).toBe('newer')
  })

  it('keeps a new project and its edits when a previously requested load finishes', async () => {
    const captured = renderContext()
    await flushEffects()
    const context = () => captured.current!
    const olderWorld = context().world
    let finishOlder!: (value: { world: RennWorld; assets: Map<string, Blob> }) => void
    mockLoadProject.mockImplementationOnce(() => new Promise((resolve) => { finishOlder = resolve }))
    mockListProjects.mockResolvedValue([{ id: 'older', name: 'Older', updatedAt: 1 }])

    let olderLoad!: Promise<boolean>
    act(() => {
      olderLoad = context().loadProject('older')
      context().newProject()
      context().updateWorld((world) => ({ ...world, world: { ...world.world, gravity: [0, -4, 0] } }))
    })
    await act(async () => {
      finishOlder({ world: olderWorld, assets: new Map() })
      expect(await olderLoad).toBe(false)
    })

    expect(context().currentProject).toEqual({ id: null, name: 'Untitled', isDirty: true })
    expect(context().world.world.gravity).toEqual([0, -4, 0])
    expect(localStorage.getItem('renn-last-project-id')).toBeNull()
  })

  it('keeps edits made to the current document while another project loads', async () => {
    const captured = renderContext()
    await flushEffects()
    const context = () => captured.current!
    const olderWorld = context().world
    let finishOlder!: (value: { world: RennWorld; assets: Map<string, Blob> }) => void
    mockLoadProject.mockImplementationOnce(() => new Promise((resolve) => { finishOlder = resolve }))
    mockListProjects.mockResolvedValue([{ id: 'older', name: 'Older', updatedAt: 1 }])
    let loading!: Promise<boolean>
    act(() => {
      loading = context().loadProject('older')
      context().updateWorld((world) => ({ ...world, world: { ...world.world, gravity: [0, -4, 0] } }))
    })
    await act(async () => {
      finishOlder({ world: olderWorld, assets: new Map() })
      expect(await loading).toBe(false)
    })
    expect(context().currentProject).toEqual({ id: null, name: 'Untitled', isDirty: true })
    expect(context().world.world.gravity).toEqual([0, -4, 0])
    expect(alert).toHaveBeenCalledOnce()
  })

  it.each(['new project', 'current document'] as const)('ignores a JSON import after edits to the %s', async (replacement) => {
    const captured = renderContext()
    await flushEffects()
    const context = () => captured.current!
    const importedWorld = context().world
    let reader!: { result: string | null; onload: (() => void) | null }
    class ControlledFileReader {
      result: string | null = null
      onload: (() => void) | null = null
      readAsText() { reader = this }
    }
    vi.stubGlobal('FileReader', ControlledFileReader)
    const input = document.createElement('input')
    Object.defineProperty(input, 'files', { value: [new File(['{}'], 'world.json')] })

    act(() => {
      context().onFileChange({ target: input } as ChangeEvent<HTMLInputElement>)
      if (replacement === 'new project') context().newProject()
      context().updateWorld((world) => ({ ...world, world: { ...world.world, gravity: [0, -4, 0] } }))
    })
    act(() => { reader.result = JSON.stringify(importedWorld); reader.onload?.() })

    expect(context().currentProject).toEqual({ id: null, name: 'Untitled', isDirty: true })
    expect(context().world.world.gravity).toEqual([0, -4, 0])
    expect(alert).toHaveBeenCalledTimes(replacement === 'current document' ? 1 : 0)
  })

  it.each(['another document opens', 'the current document is edited'] as const)('ignores a repository reload after %s', async (change) => {
    const captured = renderContext()
    await flushEffects()
    const context = () => captured.current!
    const repositoryWorld = context().world
    const load = vi.spyOn(exampleWorldLoader, 'loadExampleWorldFromPublicBase')
    let finishReload!: (value: exampleWorldLoader.LoadedExampleWorldFromPublic) => void
    load.mockImplementationOnce(() => new Promise((resolve) => { finishReload = resolve }))
    act(() => context().loadExampleWorld(repositoryWorld, 'repo_world', undefined, { syncToRepository: true }))
    let reloading!: Promise<boolean>
    act(() => {
      reloading = context().reloadWorld()
      if (change === 'another document opens') context().loadExampleWorld(repositoryWorld, 'replacement')
      context().updateWorld((world) => ({ ...world, world: { ...world.world, gravity: [0, -4, 0] } }))
    })
    let reloaded!: boolean
    await act(async () => {
      finishReload({ exampleWorldId: 'repo_world', world: repositoryWorld, assets: new Map() })
      reloaded = await reloading
    })
    load.mockRestore()

    expect(reloaded).toBe(false)
    const name = change === 'another document opens' ? 'replacement' : 'repo_world'
    expect(context().currentProject).toMatchObject({ id: null, name, exampleWorldId: name, isDirty: true })
    expect(context().world.world.gravity).toEqual([0, -4, 0])
    expect(alert).toHaveBeenCalledTimes(change === 'the current document is edited' ? 1 : 0)
  })

  it('preserves the per-source asset, history, camera, identity and scene reset policies', async () => {
    const captured = renderContext()
    await flushEffects()
    const context = () => captured.current!
    const baseline: RennWorld = {
      version: '1.0',
      world: {
        gravity: [0, -9.81, 0],
        camera: {
          control: 'free',
          mode: 'thirdPerson',
          target: CAR_ID,
          editorFreePose: { position: [1, 2, 3], quaternion: [0, 0, 0, 1] },
        },
      },
      entities: [{ id: CAR_ID, bodyType: 'dynamic', shape: { type: 'box', width: 2, height: 1, depth: 4 } }],
    }
    const globalBlob = new Blob(['global'])
    const oldBlob = new Blob(['old'])
    const loadedBlob = new Blob(['loaded'])
    const exampleBlob = new Blob(['example'])
    const initialEpoch = context().documentEpoch
    const initialVersion = context().version

    act(() => {
      context().updateAssets(() => new Map([['global', globalBlob], ['shared', oldBlob]]))
      context().recordEntityWorkHistory(CAR_ID)
      context().newProject()
    })
    expect(context().assets).toEqual(new Map([['global', globalBlob], ['shared', oldBlob]]))
    expect(context().entityWorkHistory).toEqual([])
    expect(context().editorFreePoseRef.current).toBeNull()
    expect(context().currentProject).toEqual({ id: null, name: 'Untitled', isDirty: false })

    mockLoadProject.mockResolvedValue({
      world: baseline,
      assets: new Map([['shared', loadedBlob]]),
      entityWorkHistory: [CAR_ID, 'missing'],
    })
    mockListProjects.mockResolvedValue([{ id: 'saved', name: 'Saved', updatedAt: 1 }])
    await act(async () => { expect(await context().loadProject('saved')).toBe(true) })
    expect(context().assets).toEqual(new Map([['global', globalBlob], ['shared', loadedBlob]]))
    expect(context().assets.get('shared')).toBe(loadedBlob)
    expect(context().entityWorkHistory).toEqual([CAR_ID])
    expect(context().cameraControl).toBe('free')
    expect(context().editorFreePoseRef.current).toEqual(baseline.world.camera?.editorFreePose)
    expect(context().currentProject).toEqual({ id: 'saved', name: 'Saved', isDirty: false })
    expect(localStorage.getItem('renn-last-project-id')).toBe('saved')

    const exampleAssets = new Map([['example', exampleBlob]])
    act(() => context().loadExampleWorld(baseline, 'example', exampleAssets))
    expect(context().assets).toEqual(exampleAssets)
    expect(context().assets).not.toBe(exampleAssets)
    expect(context().entityWorkHistory).toEqual([])
    expect(context().currentProject).toEqual({ id: null, name: 'example', isDirty: false, exampleWorldId: 'example' })
    expect(localStorage.getItem('renn-last-project-id')).toBeNull()

    act(() => {
      context().updateAssets(() => new Map([['updated', loadedBlob]]))
      context().recordEntityWorkHistory(CAR_ID)
      context().setCameraControl('top')
      context().editorFreePoseRef.current = null
      context().updateWorld((world) => ({ ...world, world: { ...world.world, gravity: [0, -5, 0] } }))
    })
    await act(async () => { expect(await context().reloadWorld()).toBe(true) })
    expect(context().assets).toEqual(new Map([['updated', loadedBlob]]))
    expect(context().entityWorkHistory).toEqual([])
    expect(context().world.world.gravity).toEqual(baseline.world.gravity)
    expect(context().cameraControl).toBe('free')
    expect(context().editorFreePoseRef.current).toEqual(baseline.world.camera?.editorFreePose)
    expect(context().currentProject).toEqual({ id: null, name: 'example', isDirty: false, exampleWorldId: 'example' })

    const input = document.createElement('input')
    const file = new File([JSON.stringify(baseline)], 'world.json', { type: 'application/json' })
    Object.defineProperty(input, 'files', { value: [file] })
    act(() => context().onFileChange({ target: input } as ChangeEvent<HTMLInputElement>))
    await waitFor(() => expect(context().documentEpoch).toBe(initialEpoch + 5))
    expect(context().assets.size).toBe(0)
    expect(context().entityWorkHistory).toEqual([])
    expect(context().currentProject).toEqual({ id: null, name: 'Untitled', isDirty: false })
    expect(context().editorFreePoseRef.current).toEqual(baseline.world.camera?.editorFreePose)
    expect(context().version).toBe(initialVersion + 5)
    expect(localStorage.getItem('renn-last-project-id')).toBeNull()
  })
})

describe('ProjectContext – reload world', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockListProjects.mockResolvedValue([])
    mockLoadAllAssets.mockResolvedValue(new Map())
    createLocalStorageMock()
    vi.stubGlobal('confirm', vi.fn(() => true))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('restores example world baseline and bumps scene version (unsaved project)', async () => {
    const exampleWorld = {
      version: '1.0',
      world: { gravity: [0, -100, 0] as Vec3 },
      entities: [
        {
          id: CAR_ID,
          bodyType: 'dynamic' as const,
          shape: { type: 'box' as const, width: 2, height: 1, depth: 4 },
          position: [0, 0.55, 3] as Vec3,
          rotation: [0, 0, 0] as Rotation,
        },
      ],
    }

    const captured = renderContext()
    await flushEffects()

    const ctx = captured.current!
    const versionBefore = ctx.version

    act(() => {
      ctx.loadExampleWorld(exampleWorld, 'example_world')
    })

    act(() => {
      ctx.updateWorld((prev) => ({
        ...prev,
        entities: prev.entities.map((e) =>
          e.id === CAR_ID ? { ...e, position: [0, 0.55, -20] as Vec3 } : e,
        ),
      }))
    })

    expect(captured.current!.world.entities.find((e) => e.id === CAR_ID)?.position?.[2]).toBe(-20)

    await act(async () => {
      await ctx.reloadWorld()
    })

    expect(captured.current!.world.entities.find((e) => e.id === CAR_ID)?.position?.[2]).toBe(3)
    expect(captured.current!.version).toBeGreaterThan(versionBefore)
    expect(captured.current!.currentProject.isDirty).toBe(false)
  })
})


describe('ProjectContext – Play world identity', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockListProjects.mockResolvedValue([])
    mockLoadAllAssets.mockResolvedValue(new Map())
    // Observe the handoff before navigation, which is not supported in jsdom.
    mockSavePlaySessionWorld.mockImplementation(() => new Promise<void>(() => {}))
    createLocalStorageMock()
  })

  afterEach(() => { vi.unstubAllGlobals(); mockSavePlaySessionWorld.mockResolvedValue(undefined) })


  it('distinguishes untitled worlds, example worlds without repository sync, and saved projects', async () => {
    const captured = renderContext()
    await flushEffects()
    act(() => captured.current!.handlePlay())
    expect(mockSavePlaySessionWorld).toHaveBeenLastCalledWith(expect.anything(), expect.any(Map), { id: null, name: 'Untitled' })

    act(() => captured.current!.loadExampleWorld(captured.current!.world, 'maze'))
    expect(captured.current!.currentProject.repositoryWorldId).toBeUndefined()
    act(() => captured.current!.handlePlay())
    expect(mockSavePlaySessionWorld).toHaveBeenLastCalledWith(expect.anything(), expect.any(Map), { id: 'example:maze', name: 'maze' })

    mockLoadProject.mockResolvedValue({ world: captured.current!.world, assets: new Map() })
    mockListProjects.mockResolvedValue([{ id: 'project123', name: 'Saved Maze', updatedAt: 1 }])
    await act(async () => { await captured.current!.loadProject('project123') })
    act(() => captured.current!.handlePlay())
    expect(mockSavePlaySessionWorld).toHaveBeenLastCalledWith(expect.anything(), expect.any(Map), { id: 'project:project123', name: 'Saved Maze' })
  })
})
