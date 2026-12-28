import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { type MutableRefObject } from 'react'
import { ProjectProvider } from './ProjectContext'
import { useProjectContext } from '@/hooks/useProjectContext'
import type { RennWorld, Vec3, Rotation } from '@/types/world'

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
