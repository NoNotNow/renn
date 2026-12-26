import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { forwardRef, useImperativeHandle } from 'react'
import Builder from '@/pages/Builder'
import { ProjectProvider } from '@/contexts/ProjectContext'
import { updateEntityPosition } from '@/utils/worldUtils'
import { sampleWorld } from '@/data/sampleWorld'
import type { RennWorld, Vec3, CameraMode } from '@/types/world'
import { cycleCameraMode } from '@/types/world'

/** Minimal SceneViewHandle stub so Builder ref calls do not throw in tests. */
const sceneViewRefMocks = vi.hoisted(() => ({
  setViewPreset: vi.fn(),
  updateEntityPose: vi.fn(),
  updateEntityPhysics: vi.fn(),
  updateEntityShape: vi.fn(() => false),
  updateEntityMaterial: vi.fn(() => Promise.resolve()),
  updateEntityModelTransform: vi.fn(),
  refreshEntityAppearance: vi.fn(),
  syncEntityTransformers: vi.fn(),
  setWorldPipeRegistry: vi.fn(),
  getAllPoses: vi.fn(() => new Map()),
  getCameraPose: vi.fn(() => ({ position: [0, 0, 0], forward: [0, 0, -1], fovRadians: Math.PI / 3, aspect: 16 / 9 })),
  resetCamera: vi.fn(),
  applyDebugForce: vi.fn(),
  getMeshForEntity: vi.fn(() => null),
  getEntityTriangleCount: vi.fn(() => null),
  getAvatarFocusSnapshot: vi.fn(() => null),
  cycleActiveAvatar: vi.fn(),
  syncWorldEntities: vi.fn(() => Promise.resolve()),
}))

const builderWorldChangeCapture = vi.hoisted(() => ({
  onWorldChange: null as ((world: RennWorld) => void) | null,
}))

/** Latest PropertySidebar props (mock) — the File → "Training…" test reads the tab/drawer state here. */
const propertySidebarProps = vi.hoisted(() => ({
  latest: null as Record<string, unknown> | null,
}))

const sceneViewProps: Record<string, unknown> = {}
vi.mock('@/components/SceneView', () => ({
  default: forwardRef(function MockSceneView(props: Record<string, unknown>, ref) {
    useImperativeHandle(ref, () => sceneViewRefMocks)
    Object.assign(sceneViewProps, props)
    return <div data-testid="scene-view" />
  }),
}))

vi.mock('@/components/PropertySidebar', () => ({
  VALID_RIGHT_TABS: new Set(['properties', 'code', 'assets', 'presets', 'training']),
  default: function MockPropertySidebar(props: { onWorldChange?: (world: RennWorld) => void } & Record<string, unknown>) {
    builderWorldChangeCapture.onWorldChange = props.onWorldChange ?? null
    propertySidebarProps.latest = props
    return null
  },
}))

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

async function openEntitiesTab(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(
    () => expect(screen.getByRole('button', { name: 'Entities' })).toBeInTheDocument(),
    { timeout: 3000 }
  )
  const entitiesButton = screen.getByRole('button', { name: 'Entities' })
  await user.click(entitiesButton)
}

async function openWorldTab(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(
    () => expect(screen.getByRole('button', { name: /world/i })).toBeInTheDocument(),
    { timeout: 3000 },
  )
  await user.click(screen.getByRole('button', { name: /world/i }))
}

/** Global shortcuts are suppressed while a SELECT/input is focused; blur before synthetic key events. */
function dispatchBuilderKey(code: string) {
  const active = document.activeElement
  if (active instanceof HTMLElement) active.blur()
  window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }))
}

describe('updateEntityPosition', () => {
  it('updates the target entity position and leaves others unchanged', () => {
    const world: RennWorld = {
      ...sampleWorld,
      entities: [
        { id: 'a', position: [0, 0, 0] },
        { id: 'b', position: [1, 1, 1] },
      ],
    }
    const newPos: Vec3 = [5, 10, 15]
    const result = updateEntityPosition(world, 'b', newPos)
    expect(result.entities[0].position).toEqual([0, 0, 0])
    expect(result.entities[1].position).toEqual(newPos)
  })

  it('returns a new world reference (immutable)', () => {
    const worldWithBall: RennWorld = {
      version: '1.0',
      world: {},
      entities: [
        { id: 'ball', position: [0, 2, 0] },
        { id: 'other', position: [1, 1, 1] },
      ],
    }
    const result = updateEntityPosition(worldWithBall, 'ball', [0, 3, 0])
    expect(result).not.toBe(worldWithBall)
    expect(result.entities).not.toBe(worldWithBall.entities)
    expect(result.entities.find((e) => e.id === 'ball')?.position).toEqual([0, 3, 0])
    expect(worldWithBall.entities.find((e) => e.id === 'ball')?.position).toEqual([0, 2, 0])
  })

  it('leaves world unchanged when entityId is not found', () => {
    const result = updateEntityPosition(sampleWorld, 'nonexistent', [1, 2, 3])
    expect(result.entities).toHaveLength(sampleWorld.entities.length)
    result.entities.forEach((e, i) => {
      expect(e.id).toBe(sampleWorld.entities[i].id)
      expect(e.position).toEqual(sampleWorld.entities[i].position)
    })
  })
})

describe('Builder', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })
  beforeEach(() => {
    vi.clearAllMocks()
    builderWorldChangeCapture.onWorldChange = null
    propertySidebarProps.latest = null
    Object.keys(sceneViewProps).forEach((k) => delete sceneViewProps[k])
    if (typeof localStorage?.removeItem === 'function') {
      localStorage.removeItem('builderShowGameHud')
      localStorage.removeItem('gameHudVisibility')
      localStorage.removeItem('builderEditNavigationMode')
      localStorage.removeItem('builderRightSidebarTab')
    }
  })

  it('renders add entity dropdown and entity list', async () => {
    const user = userEvent.setup({ delay: null })
    renderBuilder()
    await act(async () => {
      await Promise.resolve()
    })
    await openEntitiesTab(user)
    expect(screen.getByTitle('Add entity')).toBeInTheDocument()
    const entityList = screen.getByRole('tree', { name: 'Entity explorer' })
    expect(entityList).toBeInTheDocument()
    expect(entityList.children).toHaveLength(sampleWorld.entities.length)
  })

  it(
    'adds entity when selecting "Add box" and selects the new entity',
    async () => {
      const user = userEvent.setup({ delay: null })
      renderBuilder()
      await openEntitiesTab(user)
      const entityList = screen.getByRole('tree', { name: 'Entity explorer' })
      const initialCount = entityList.children.length

      const addSelect = screen.getByTitle('Add entity')
      await user.selectOptions(addSelect, 'box')

      await waitFor(() => {
        expect(entityList.children).toHaveLength(initialCount + 1)
      })
      const newEntityButton = within(entityList).getByRole('button', { name: /^box [a-z]+ \d+$/ })
      expect(newEntityButton).toBeInTheDocument()
      expect(newEntityButton).toHaveStyle({ background: '#2b3550' })
    },
    15_000,
  )

  it(
    'passes editor props to SceneView: selectedEntityIds, onSelectEntity, onEntityPoseCommit, gizmoMode',
    async () => {
      const user = userEvent.setup({ delay: null })
      renderBuilder()
      await act(async () => {
        await Promise.resolve()
      })
      expect(sceneViewProps.selectedEntityIds).toEqual([])
      expect(typeof sceneViewProps.onSelectEntity).toBe('function')
      expect(typeof sceneViewProps.onEntityPoseCommit).toBe('function')
      expect(typeof sceneViewProps.onTexturePaintStrokeEnd).toBe('function')
      expect(typeof sceneViewProps.pushUndoBeforePaintStroke).toBe('function')
      expect(typeof sceneViewProps.getPaintTargetAssetId).toBe('function')
      expect(sceneViewProps.textureBrushRgb).toEqual([0.12, 0.12, 0.14])
      expect(sceneViewProps.textureBrushRadiusPx).toBe(6)
      expect(sceneViewProps.gizmoMode).toBe('translate')
      expect((sceneViewProps.world as RennWorld).world.shadowsEnabled).not.toBe(false)
      expect(sceneViewProps.showGameHud).toBe(false)
      expect(screen.getByRole('group', { name: 'Gizmo mode' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Rotate gizmo' }))
      expect(sceneViewProps.gizmoMode).toBe('rotate')
      await user.click(screen.getByRole('button', { name: 'Scale gizmo' }))
      expect(sceneViewProps.gizmoMode).toBe('scale')
    },
    15_000,
  )

  it('restores edit navigation mode from localStorage on mount', async () => {
    if (typeof localStorage?.setItem !== 'function') return
    localStorage.setItem('builderEditNavigationMode', 'true')
    renderBuilder()
    await act(async () => {
      await Promise.resolve()
    })
    expect(sceneViewProps.editNavigationMode).toBe(true)
    expect(screen.getByRole('status', { name: 'Edit-Modus aktiv' })).toBeInTheDocument()
  })

  it('persists edit navigation mode when toggled via View → Edit-Modus', async () => {
    const user = userEvent.setup({ delay: null })
    renderBuilder()
    await act(async () => {
      await Promise.resolve()
    })
    expect(sceneViewProps.editNavigationMode).toBe(false)
    await user.click(screen.getByRole('button', { name: 'View' }))
    await user.click(screen.getByRole('menuitem', { name: /edit-modus/i }))
    await waitFor(() => {
      expect(sceneViewProps.editNavigationMode).toBe(true)
    })
    if (typeof localStorage?.getItem === 'function') {
      expect(localStorage.getItem('builderEditNavigationMode')).toBe('true')
    }
  })

  it('passes showGameHud true to SceneView after View → HUD → Game HUD', async () => {
    const user = userEvent.setup({ delay: null })
    renderBuilder()
    await act(async () => {
      await Promise.resolve()
    })
    expect(sceneViewProps.showGameHud).toBe(false)
    await user.click(screen.getByRole('button', { name: 'View' }))
    await user.click(screen.getByRole('menuitem', { name: 'HUD' }))
    await user.click(screen.getByRole('menuitem', { name: /game hud/i }))
    await waitFor(() => {
      expect(sceneViewProps.showGameHud).toBe(true)
    })
  })

  it('persists individual HUD toggles and keeps the submenu open', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    })
    const user = userEvent.setup({ delay: null })
    renderBuilder()
    await user.click(screen.getByRole('button', { name: 'View' }))
    await user.click(screen.getByRole('menuitem', { name: 'HUD' }))
    await user.click(screen.getByRole('menuitem', { name: 'Rear-view mirror' }))
    expect(sceneViewProps.hudVisibility).toMatchObject({ rearViewMirror: false, speedometer: true })
    await user.click(screen.getByRole('menuitem', { name: 'Speedometer' }))
    expect(sceneViewProps.hudVisibility).toMatchObject({ rearViewMirror: false, speedometer: false })
    expect(JSON.parse(localStorage.getItem('gameHudVisibility') ?? '{}')).toMatchObject({
      rearViewMirror: false, speedometer: false,
    })
  })

  it('File → Training… opens the right sidebar on the training tab (no floating dialog)', async () => {
    const user = userEvent.setup({ delay: null })
    renderBuilder()
    await act(async () => {
      await Promise.resolve()
    })
    // default: the right sidebar shows the properties tab
    expect(propertySidebarProps.latest?.activeTab).toBe('properties')
    await user.click(screen.getByRole('button', { name: 'File' }))
    await user.click(screen.getByRole('menuitem', { name: 'Training…' }))
    // the menu entry focuses the sidebar's training section: tab switched, drawer open, panel node passed
    await waitFor(() => {
      expect(propertySidebarProps.latest?.activeTab).toBe('training')
    })
    expect(propertySidebarProps.latest?.isOpen).toBe(true)
    expect(propertySidebarProps.latest?.trainingPanel).not.toBeNull()
    // the tab choice persists for the next session
    if (typeof localStorage?.getItem === 'function') {
      expect(localStorage.getItem('builderRightSidebarTab')).toBe('"training"')
    }
  })

  it('persists shadowsEnabled false on world when Shadows is toggled off in World panel', async () => {
    const user = userEvent.setup({ delay: null })
    renderBuilder()
    await act(async () => {
      await Promise.resolve()
    })
    await openWorldTab(user)
    const shadowsCheckbox = screen.getByLabelText('Shadows')
    await user.click(shadowsCheckbox)
    await waitFor(() => {
      expect((sceneViewProps.world as RennWorld).world.shadowsEnabled).toBe(false)
    })
  })

  it('passes selected entity id to SceneView when an entity is selected', async () => {
    const user = userEvent.setup({ delay: null })
    renderBuilder()
    await act(async () => {
      await Promise.resolve()
    })
    await openEntitiesTab(user)
    const carButton = screen.getByRole('button', { name: 'Player Car' })
    await user.click(carButton)
    expect(sceneViewProps.selectedEntityIds).toEqual(['car'])
  })

  it('renders and opens the Sound tab in the left sidebar', async () => {
    const user = userEvent.setup({ delay: null })
    renderBuilder()
    await act(async () => {
      await Promise.resolve()
    })
    const soundTab = screen.getByRole('button', { name: /sound/i })
    expect(soundTab).toBeInTheDocument()
    await user.click(soundTab)
    expect(screen.getByText('Background Sound')).toBeInTheDocument()
    expect(screen.getByLabelText('Audio')).toBeInTheDocument()
  })

  it('cycles camera mode when Digit0 is pressed (Camera tab, follow control)', async () => {
    renderBuilder()
    await act(async () => {
      await Promise.resolve()
    })
    const modeSelect = screen.getByLabelText('Mode') as HTMLSelectElement
    const initial = modeSelect.value as CameraMode

    await act(async () => {
      dispatchBuilderKey('Digit0')
    })
    // cycleCameraMode cycles through: follow -> thirdPerson -> tracking -> fluid -> firstPerson -> follow...
    // With initial being 'thirdPerson' (from sampleWorld), one cycle should give 'tracking'
    await waitFor(() => {
      expect(modeSelect.value).toBe(cycleCameraMode(initial))
    })

    await act(async () => {
      dispatchBuilderKey('Numpad0')
    })
    // Two cycles from 'thirdPerson': thirdPerson -> tracking -> fluid
    await waitFor(() => {
      expect(modeSelect.value).toBe(cycleCameraMode(cycleCameraMode(initial)))
    })
  })

  it('classifies second same-tick world edit against first edit result', async () => {
    renderBuilder()
    await act(async () => {
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(builderWorldChangeCapture.onWorldChange).toBeTypeOf('function')
    })
    const onWorldChange = builderWorldChangeCapture.onWorldChange!
    const base = sceneViewProps.world as RennWorld
    const car = base.entities.find((e) => e.id === 'car')
    expect(car?.scripts?.length).toBeGreaterThan(0)

    act(() => {
      const withoutScripts: RennWorld = {
        ...base,
        entities: base.entities.map((e) =>
          e.id === 'car' ? { ...e, scripts: undefined } : e,
        ),
      }
      onWorldChange(withoutScripts)

      const renamed: RennWorld = {
        ...withoutScripts,
        entities: withoutScripts.entities.map((e) =>
          e.id === 'car' ? { ...e, name: 'Renamed Car' } : e,
        ),
      }
      onWorldChange(renamed)
    })

    expect(sceneViewRefMocks.getAllPoses).toHaveBeenCalledTimes(1)
    expect(sceneViewRefMocks.syncWorldEntities).toHaveBeenCalledTimes(1)
  })

  it('calls SceneView cycleActiveAvatar when Digit1 or Numpad1 is pressed', async () => {
    sceneViewRefMocks.cycleActiveAvatar.mockReturnValue(true)
    renderBuilder()
    await act(async () => {
      await Promise.resolve()
    })

    await act(async () => {
      dispatchBuilderKey('Digit1')
    })
    expect(sceneViewRefMocks.cycleActiveAvatar).toHaveBeenCalledTimes(1)

    await act(async () => {
      dispatchBuilderKey('Numpad1')
    })
    expect(sceneViewRefMocks.cycleActiveAvatar).toHaveBeenCalledTimes(2)
  })
})
