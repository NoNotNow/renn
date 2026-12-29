import { forwardRef, useImperativeHandle, useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Builder from '@/pages/Builder'
import { ProjectProvider } from '@/contexts/ProjectContext'
import { sampleWorld } from '@/data/sampleWorld'
import { gameTesterWorldHash, type GameTesterSavePayload, type GameTesterSnapshot } from '@/gameTester/snapshot'
import { captureGameTesterDocument } from '@/gameTester/captureDocument'
import type { RennWorld } from '@/types/world'

/** SceneView handle stub: the tester handles record what the session asks the runtime to do. */
const sceneHandle = vi.hoisted(() => ({
  captureGameTesterSnapshot: vi.fn(),
  captureGameTesterMoment: vi.fn(),
  restoreGameTesterCamera: vi.fn(() => true),
  stepGameTesterTick: vi.fn(() => true),
  getAllPoses: vi.fn(() => new Map()),
  getCameraPose: vi.fn(() => ({ position: [0, 0, 0], forward: [0, 0, -1], fovRadians: Math.PI / 3, aspect: 16 / 9 })),
  resetCamera: vi.fn(),
  applyDebugForce: vi.fn(),
  updateEntityPose: vi.fn(),
  cycleActiveAvatar: vi.fn(),
  syncWorldEntities: vi.fn(() => Promise.resolve()),
  getAvatarFocusSnapshot: vi.fn(() => null),
}))

/** Latest SceneView props: the tester wiring is asserted here. */
const sceneViewProps: Record<string, unknown> = {}

vi.mock('@/components/SceneView', () => ({
  default: forwardRef(function MockSceneView(props: Record<string, unknown>, ref) {
    useImperativeHandle(ref, () => sceneHandle)
    Object.assign(sceneViewProps, props)
    return <div data-testid="scene-view" />
  }),
}))

vi.mock('@/components/PropertySidebar', () => ({
  VALID_RIGHT_TABS: new Set(['properties', 'code', 'assets', 'presets', 'training']),
  default: () => null,
}))

/** The tester's world (the saved source world) is loaded through this stub. */
const loadTarget = vi.hoisted(() => ({ payload: null as GameTesterSavePayload | null }))

vi.mock('@/components/gameTester/GameTesterSaves', () => ({
  default: function MockSaves({ restore }: { restore: (payload: GameTesterSavePayload, paused: boolean) => Promise<unknown> }) {
    const [message, setMessage] = useState('')
    return <div>
      <button type="button" onClick={() => {
        void restore(loadTarget.payload!, true)
          .then(() => setMessage('geladen'))
          .catch((error: Error) => setMessage(error.message))
      }}>Stub laden</button>
      <div data-testid="stub-load-message">{message}</div>
    </div>
  },
}))

vi.mock('@/components/gameTester/GameTesterReportEditor', () => ({
  default: ({ reportId }: { reportId: string }) => <div>Entwurf {reportId}</div>,
}))

const reportStore = vi.hoisted(() => ({
  list: vi.fn(async () => []),
  createDraft: vi.fn(async () => ({ id: 'draft-1' })),
  addCapture: vi.fn(async () => ({ id: 'draft-1' })),
}))
vi.mock('@/gameTester/reports/store', () => ({ gameTesterReportStore: reportStore }))

vi.mock('@/persistence/indexedDb', () => ({
  createIndexedDbPersistence: () => ({
    listProjects: vi.fn().mockResolvedValue([]),
    loadProject: vi.fn(),
    saveProject: vi.fn(),
    deleteProject: vi.fn(),
    exportProject: vi.fn(),
    importProject: vi.fn(),
    savePlaySessionWorld: vi.fn().mockResolvedValue(undefined),
    loadPlaySessionWorld: vi.fn().mockResolvedValue(null),
    loadAllAssets: vi.fn().mockResolvedValue(new Map()),
  }),
}))

function renderBuilder() {
  return render(
    <MemoryRouter>
      <ProjectProvider>
        <Builder />
      </ProjectProvider>
    </MemoryRouter>
  )
}

/** A world document that differs from the editor document, plus its matching snapshot. */
function savedSave(): GameTesterSavePayload {
  const world = {
    ...sampleWorld,
    entities: sampleWorld.entities.map((entity) =>
      entity.id === 'car' ? { ...entity, position: [4, 0.5, 2] as [number, number, number] } : entity),
  } as RennWorld
  const snapshot = {
    version: 1,
    worldId: null,
    worldHash: gameTesterWorldHash(world),
    buildId: 'build-1',
    capturedAt: new Date(0).toISOString(),
    simulation: { tick: 12, time: 0.2, entities: [{ id: 'car', position: [4, 0.5, 2] }], activeAvatarId: 'car', scripts: null },
    camera: null,
    diagnostics: { unsupported: [] },
  } as unknown as GameTesterSnapshot
  return { world, assets: new Map(), snapshot }
}

function moment() {
  const live = (sceneViewProps.gameTesterSourceWorld ?? sceneViewProps.world) as RennWorld
  return {
    snapshot: {
      version: 1, worldId: null, worldHash: gameTesterWorldHash(live), buildId: 'build-1',
      capturedAt: new Date(0).toISOString(),
      simulation: { tick: 5, time: 0.08, entities: [], activeAvatarId: null, scripts: null },
      camera: null, diagnostics: { unsupported: [] },
    } as unknown as GameTesterSnapshot,
    document: captureGameTesterDocument(live, sceneViewProps.assets as Map<string, Blob>),
    screenshot: null, fps: 60, frameTimesMs: [16], logs: [], hud: null,
  }
}

async function flush() {
  await act(async () => { await Promise.resolve() })
}

describe('Builder game tester (edit mode)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.keys(sceneViewProps).forEach((key) => delete sceneViewProps[key])
    loadTarget.payload = savedSave()
    sceneHandle.captureGameTesterMoment.mockImplementation(async () => moment())
    sceneHandle.captureGameTesterSnapshot.mockImplementation(() => moment().snapshot)
    if (typeof localStorage?.removeItem === 'function') {
      localStorage.removeItem('builderShowGameHud')
      localStorage.removeItem('gameHudVisibility')
      localStorage.removeItem('builderEditNavigationMode')
      localStorage.removeItem('builderRightSidebarTab')
    }
  })

  afterEach(() => {
    document.cookie = 'rennGameTesterLayout=; max-age=0; path=/'
  })

  it('starts closed: the launcher is the only addition and the scene keeps its plain wiring', async () => {
    renderBuilder()
    await flush()
    expect(screen.queryByTestId('game-tester-panel')).toBeNull()
    expect(screen.getByRole('button', { name: 'Spieltester' })).toBeInTheDocument()
    expect(sceneViewProps.runPhysics).toBe(true)
    expect(sceneViewProps.runScripts).toBe(true)
    expect(sceneViewProps.gameTesterRestore).toBeNull()
    expect(sceneViewProps.gameTesterPaused).toBe(false)
    expect(sceneViewProps.gameTesterSpeed).toBe(1)
    expect(sceneViewProps.gameTesterSourceWorld).toBe(sceneViewProps.world)
    expect(sceneHandle.stepGameTesterTick).not.toHaveBeenCalled()
  })

  it('opens and closes with the launcher and with Alt+Shift+T', async () => {
    renderBuilder()
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester' }))
    expect(await screen.findByTestId('game-tester-panel')).toBeInTheDocument()
    fireEvent.keyDown(window, { code: 'KeyT', altKey: true, shiftKey: true })
    await waitFor(() => expect(screen.queryByTestId('game-tester-panel')).toBeNull())
    fireEvent.keyDown(window, { code: 'KeyT', altKey: true, shiftKey: true })
    expect(await screen.findByTestId('game-tester-panel')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester ausblenden' }))
    await waitFor(() => expect(screen.queryByTestId('game-tester-panel')).toBeNull())
  })

  it('captures a report with Alt+Shift+R, freezes the editor and wires pause, Schritt and Zeitlupe', async () => {
    renderBuilder()
    await flush()
    fireEvent.keyDown(window, { code: 'KeyR', altKey: true, shiftKey: true })
    await waitFor(() => expect(reportStore.createDraft).toHaveBeenCalledOnce())
    expect(await screen.findByText('Entwurf draft-1')).toBeInTheDocument()
    // "Danach pausieren" is on: the tester pauses, which is the editor's "Spiel einfrieren".
    await waitFor(() => expect(sceneViewProps.gameTesterPaused).toBe(true))
    // While the panel is open the runtime keeps physics so a single step is possible.
    expect(sceneViewProps.runPhysics).toBe(true)
    expect(sceneViewProps.runScripts).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Schritt' }))
    expect(sceneHandle.stepGameTesterTick).toHaveBeenCalledOnce()

    fireEvent.change(screen.getByRole('combobox', { name: 'Zeitlupe' }), { target: { value: '0.5' } })
    await waitFor(() => expect(sceneViewProps.gameTesterSpeed).toBe(0.5))

    // Closing the panel returns the scene to the editor's own freeze wiring.
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester ausblenden' }))
    await waitFor(() => expect(screen.queryByTestId('game-tester-panel')).toBeNull())
    expect(sceneViewProps.gameTesterPaused).toBe(false)
    expect(sceneViewProps.runPhysics).toBe(false)
    expect(sceneViewProps.gameTesterSpeed).toBe(1)
    expect(screen.getByRole('button', { name: 'Spieltester · Pausiert' })).toBeInTheDocument()
  })

  it('loads a save only after confirming that the editor world is replaced', async () => {
    renderBuilder()
    await flush()
    const editorWorld = sceneViewProps.world as RennWorld
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester' }))
    await screen.findByTestId('game-tester-panel')

    fireEvent.click(screen.getByRole('tab', { name: 'Spielstände' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stub laden' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText(/Die Welt im Editor wird durch den gespeicherten Stand ersetzt/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Welt ersetzen und laden' }))
    await waitFor(() => expect(sceneViewProps.world).toBe(loadTarget.payload!.world))
    expect(sceneViewProps.gameTesterRestore).toBe(loadTarget.payload!.snapshot)
    expect(sceneViewProps.gameTesterSourceWorld).toBe(loadTarget.payload!.world)
    expect(sceneViewProps.gameTesterPaused).toBe(true)
    expect(sceneViewProps.runPhysics).toBe(true)
    expect(sceneViewProps.world).not.toBe(editorWorld)

    // The scene reports the applied snapshot: the pending restore resolves and stops being replayed.
    act(() => {
      ;(sceneViewProps.onGameTesterRestored as (result: { ok: boolean; warnings: string[] }) => void)({ ok: true, warnings: [] })
    })
    await waitFor(() => expect(sceneViewProps.gameTesterRestore).toBeNull())
    await waitFor(() => expect(screen.getByTestId('stub-load-message')).toHaveTextContent('geladen'))
    expect(sceneViewProps.world).toBe(loadTarget.payload!.world)
    expect(sceneViewProps.gameTesterPaused).toBe(true)
  })

  it('applies nothing when the replacement is cancelled', async () => {
    renderBuilder()
    await flush()
    const editorWorld = sceneViewProps.world
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester' }))
    await screen.findByTestId('game-tester-panel')

    fireEvent.click(screen.getByRole('tab', { name: 'Spielstände' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stub laden' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    await waitFor(() => expect(screen.getByTestId('stub-load-message')).toHaveTextContent(
      'Das Laden wurde abgebrochen. Die Welt im Editor bleibt unverändert.'))
    expect(sceneViewProps.world).toBe(editorWorld)
    expect(sceneViewProps.gameTesterRestore).toBeNull()
    expect(sceneViewProps.gameTesterPaused).toBe(false)
    expect(sceneHandle.captureGameTesterSnapshot).not.toHaveBeenCalled()
  })
})
