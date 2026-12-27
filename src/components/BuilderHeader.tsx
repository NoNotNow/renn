import { useRef, useState, useLayoutEffect, useCallback, useEffect, useSyncExternalStore } from 'react'
import MenuBar from './MenuBar'
import DropdownMenu, { type MenuItemConfig } from './DropdownMenu'
import type { RennWorld, Vec3 } from '@/types/world'
import { getRunningAvVersion, subscribeAvVersion } from '@/globalPipeline/avStackVersion'
import { useProjectContext } from '@/hooks/useProjectContext'
import { uiLogger } from '@/utils/uiLogger'
import {
  TEXTURE_BRUSH_RADIUS_MAX,
  TEXTURE_BRUSH_RADIUS_MIN,
  TEXTURE_PAINT_RADIUS_PX,
  type BuilderGizmoMode,
} from '@/editor/transformGizmoController'
import { theme } from '@/config/theme'
import { GizmoMoveIcon, GizmoBrushIcon, GizmoRotateIcon, GizmoScaleIcon, GizmoTransformIcon, GizmoVisualizeIcon } from '@/components/GizmoModeIcons'
import { BrushToolPopover } from '@/components/BrushToolPopover'
import { entityPanelIconButtonStyle } from '@/components/sharedStyles'
import { formatMenuShortcut } from '@/utils/menuShortcut'
import { getWheelBehavior, setWheelBehavior, type WheelBehavior } from '@/input/wheelGesture'
import { EntityPanelIcons } from './EntityPanelIcons'
import { agentDevExampleWorldsListApiPath } from '@/agent/agentDevBootstrapParams'
import { discoverExampleWorldIdsFromBuild } from '@/utils/discoverExampleWorldIds'
import { loadExampleWorldFromPublicBase, type ExampleWorldLoadProgress } from '@/utils/loadExampleWorldFromPublicBase'
import { ProjectLoadingDialog } from '@/components/ProjectLoadingDialog'
import { MobileBuilderMenu } from '@/components/MobileBuilderMenu'
import './BuilderHeader.css'
import { setExampleWorldUrlParam } from '@/utils/exampleWorldUrlParam'
import { TRAINING_SET_EXAMPLE_WORLD_IDS } from './trainingSets'
import { isWfCandidateWorldId } from '@/policyEvolution/wfCandidates'
import { DEFAULT_HUD_VISIBILITY, type HudVisibility } from '@/runtime/hudVisibility'

const BUILDER_BASE_URL = import.meta.env.BASE_URL || '/'

export interface BuilderHeaderProps {
  onLeftSidebarToggle?: () => void
  onNew: () => void
  onSave: () => void
  onSaveAs: () => void
  onOpen: (id: string) => void
  onReload: () => void
  gizmoMode: BuilderGizmoMode
  onGizmoModeChange: (mode: BuilderGizmoMode) => void
  /** When true, brush tool is inactive (no texture on selection). */
  textureBrushDisabled?: boolean
  /** Shown when `gizmoMode === 'paint'` and brush is enabled. */
  textureBrushColorHex?: string
  onTextureBrushColorHexChange?: (hex: string) => void
  textureBrushRadiusPx?: number
  onTextureBrushRadiusPxChange?: (px: number) => void
  textureBrushAlpha?: number
  onTextureBrushAlphaChange?: (alpha: number) => void
  onResetCamera: () => void
  onApplyDebugForce?: (force: Vec3) => void
  canUndo?: boolean
  canRedo?: boolean
  onUndo?: () => void
  onRedo?: () => void
  editNavigationMode?: boolean
  onEditNavigationModeToggle?: () => void
  /** Score/damage HUD overlay on the canvas (same as Play). */
  showGameHud?: boolean
  onGameHudToggle?: () => void
  hudVisibility?: HudVisibility
  onHudElementToggle?: (key: keyof HudVisibility) => void
  /** Last-frame ms breakdown overlay (profiling). */
  showFrameStats?: boolean
  onFrameStatsToggle?: () => void
  onOpenPerformanceBooster?: () => void
  onOpenAvEvolution?: () => void
  onOpenTransformerDocs?: () => void
  /** Single textured entity: open layered texture editor. */
  onOpenTextureStudio?: () => void
  onOpenWorkspace?: () => void
  selectedEntityCount?: number
  onOpenExampleWorld?: (worldJson: RennWorld, name: string, assets?: Map<string, Blob>, options?: { syncToRepository?: boolean }) => boolean
  /** Opens the training section of the right sidebar (File menu → "Training…"; its tab bar switches the training set: Mazes / Crux / Widen-freeze). */
  onOpenTraining?: () => void
}

export default function BuilderHeader({
  onLeftSidebarToggle,
  onNew,
  onSave,
  onSaveAs,
  onOpen,
  onReload,
  gizmoMode,
  onGizmoModeChange,
  textureBrushDisabled = false,
  textureBrushColorHex = theme.paint.defaultBrushHex,
  onTextureBrushColorHexChange,
  textureBrushRadiusPx = TEXTURE_PAINT_RADIUS_PX,
  onTextureBrushRadiusPxChange,
  textureBrushAlpha = 1,
  onTextureBrushAlphaChange,
  onResetCamera,
  onApplyDebugForce,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  editNavigationMode = false,
  onEditNavigationModeToggle,
  showGameHud = false,
  onGameHudToggle,
  hudVisibility = DEFAULT_HUD_VISIBILITY,
  onHudElementToggle,
  showFrameStats = false,
  onFrameStatsToggle,
  onOpenPerformanceBooster,
  onOpenAvEvolution,
  onOpenTransformerDocs,
  onOpenTextureStudio,
  onOpenWorkspace,
  selectedEntityCount: _selectedEntityCount = 0,
  onOpenExampleWorld,
  onOpenTraining,
}: BuilderHeaderProps) {
  const {
    projects,
    currentProject,
    exportProject,
    copyWorldToClipboard,
    importProject,
    refreshProjects,
    deleteProject,
    handlePlay,
    fileInputRef,
    onFileChange,
  } = useProjectContext()
  const [showProjectSelector, setShowProjectSelector] = useState(false)
  const [wheelBehavior, setWheelBehaviorState] = useState<WheelBehavior>(getWheelBehavior)
  const chooseWheelBehavior = (next: WheelBehavior) => {
    setWheelBehavior(next)
    setWheelBehaviorState(next)
  }
  const [brushPopoverOpen, setBrushPopoverOpen] = useState(false)
  const brushToolButtonRef = useRef<HTMLButtonElement>(null)
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null)
  const brushAnchorRef = useRef<HTMLButtonElement | null>(null)

  useLayoutEffect(() => {
    if (gizmoMode !== 'paint') {
      setBrushPopoverOpen(false)
    }
  }, [gizmoMode])

  const handleBrushToolClick = (): void => {
    if (textureBrushDisabled) return
    brushAnchorRef.current = brushToolButtonRef.current
    if (gizmoMode === 'paint') {
      setBrushPopoverOpen((o) => !o)
      return
    }
    onGizmoModeChange('paint')
    setBrushPopoverOpen(true)
  }

  const recentProjects = projects.slice(0, 5)
  const [exampleWorldIds, setExampleWorldIds] = useState<string[]>(() =>
    import.meta.env.DEV ? [] : discoverExampleWorldIdsFromBuild(),
  )

  useEffect(() => {
    if (!import.meta.env.DEV) return
    let cancelled = false
    void fetch(agentDevExampleWorldsListApiPath())
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        const body = (await res.json()) as { ids?: string[] }
        return body.ids ?? []
      })
      .then((ids) => {
        if (!cancelled) {
          const merged = [...new Set([...ids, ...discoverExampleWorldIdsFromBuild()])].sort()
          setExampleWorldIds(merged)
        }
      })
      .catch(() => {
        if (!cancelled) setExampleWorldIds(discoverExampleWorldIdsFromBuild())
      })
    return () => {
      cancelled = true
    }
  }, [])

  const [exampleLoad, setExampleLoad] = useState<{ name: string; progress: ExampleWorldLoadProgress } | null>(null)
  const exampleLoadController = useRef<AbortController | null>(null)
  useEffect(() => () => exampleLoadController.current?.abort(), [])
  const cancelExampleLoad = useCallback(() => {
    exampleLoadController.current?.abort()
    exampleLoadController.current = null
    setExampleLoad(null)
  }, [])

  const handleOpenExampleWorldClick = useCallback(
    async (worldId: string, syncToRepository = false) => {
      if (!onOpenExampleWorld) return
      exampleLoadController.current?.abort()
      const controller = new AbortController()
      exampleLoadController.current = controller
      setExampleLoad({ name: worldId, progress: { phase: 'download', loaded: 0 } })
      let lastUpdate = 0
      let lastPhase: ExampleWorldLoadProgress['phase'] = 'download'
      try {
        const { world, assets } = await loadExampleWorldFromPublicBase(BUILDER_BASE_URL, worldId, (progress) => {
          if (controller.signal.aborted) return
          const now = performance.now()
          if (progress.phase !== lastPhase || now - lastUpdate >= 100 || progress.loaded === progress.total) {
            lastPhase = progress.phase
            lastUpdate = now
            setExampleLoad({ name: worldId, progress })
          }
        }, controller.signal)
        if (controller.signal.aborted) return
        if (!onOpenExampleWorld(world, worldId, assets, { syncToRepository })) return
        setExampleWorldUrlParam(worldId, syncToRepository)
        uiLogger.select('BuilderHeader', 'Open example world from menu', { worldName: worldId })
      } catch (err) {
        if (controller.signal.aborted) return
        console.error('Failed to load example world:', err)
        alert('Failed to load example world')
      } finally {
        if (exampleLoadController.current === controller) {
          exampleLoadController.current = null
          setExampleLoad(null)
        }
      }
    },
    [onOpenExampleWorld],
  )

  // Pure training worlds (policy_* exports) and every TRAINING-SET world — the maze / crux / wf / schlau and the
  // schlau MAZE worlds (schlau_maze_*) — stay out of the generic Example Worlds submenu: they live in the Training
  // dialog only. The exclusion set is derived from the training sets themselves (TRAINING_SET_EXAMPLE_WORLD_IDS,
  // single source — it cannot drift when a set gains worlds), and because both menu sources (the build glob and
  // the dev agent list) merge into `exampleWorldIds` BEFORE this filter, it covers BOTH.
  // (The schlau EXAMPLE worlds — schlau_open / schlau_box, drivable outside the dialog — are NOT training worlds
  // and stay in the menu.)
  const visibleExampleWorldIds = exampleWorldIds.filter(
    (id) => !id.startsWith('policy_') && !isWfCandidateWorldId(id) && !TRAINING_SET_EXAMPLE_WORLD_IDS.has(id),
  )
  const exampleWorldsMenuItems = (syncToRepository = false): MenuItemConfig[] => visibleExampleWorldIds.map((id) => ({
    type: 'item' as const,
    label: id,
    onClick: () => void handleOpenExampleWorldClick(id, syncToRepository),
  }))

  const fileMenuItems: MenuItemConfig[] = [
    {
      type: 'item',
      label: 'New',
      onClick: onNew,
      shortcut: formatMenuShortcut('Ctrl+N'),
    },
    {
      type: 'submenu',
      label: 'Recent Projects',
      disabled: recentProjects.length === 0,
      items: recentProjects.map((p) => ({
        type: 'item' as const,
        label: p.name,
        onClick: () => onOpen(p.id),
      })),
    },
    {
      type: 'submenu',
      label: 'Example Worlds',
      disabled: visibleExampleWorldIds.length === 0,
      items: exampleWorldsMenuItems(),
    },
    ...(import.meta.env.DEV ? [{
      type: 'submenu' as const,
      label: 'Open Synced World',
      disabled: visibleExampleWorldIds.length === 0,
      items: exampleWorldsMenuItems(true),
    }] : []),
    {
      type: 'item',
      label: 'Training…',
      onClick: onOpenTraining,
      disabled: !onOpenTraining,
    },
    {
      type: 'item',
      label: 'Open...',
      onClick: () => setShowProjectSelector(true),
    },
    {
      type: 'separator',
    },
    {
      type: 'item',
      label: currentProject.repositoryWorldId ? 'Save to Repository' : 'Save',
      onClick: onSave,
      shortcut: formatMenuShortcut('Ctrl+S'),
    },
    {
      type: 'item',
      label: 'Save As...',
      onClick: onSaveAs,
      shortcut: formatMenuShortcut('Ctrl+Shift+S'),
    },
    {
      type: 'separator',
    },
    {
      type: 'item',
      label: 'Export',
      onClick: exportProject,
    },
    {
      type: 'item',
      label: 'Copy to Clipboard',
      onClick: copyWorldToClipboard,
    },
    {
      type: 'item',
      label: 'Import',
      onClick: importProject,
    },
  ]

  const editMenuItems: MenuItemConfig[] = [
    {
      type: 'item',
      label: 'Undo',
      onClick: onUndo,
      disabled: !canUndo,
      shortcut: formatMenuShortcut('Ctrl+Z'),
    },
    {
      type: 'item',
      label: 'Redo',
      onClick: onRedo,
      disabled: !canRedo,
      shortcut: formatMenuShortcut('Ctrl+Shift+Z'),
    },
  ]

  const viewMenuItems: MenuItemConfig[] = [
    {
      type: 'item',
      label: 'Edit-Modus',
      checked: editNavigationMode,
      onClick: onEditNavigationModeToggle,
      disabled: !onEditNavigationModeToggle,
      shortcut: formatMenuShortcut('Ctrl+E'),
    },
    {
      type: 'item',
      label: 'Reset Camera',
      onClick: onResetCamera,
    },
    {
      type: 'submenu',
      label: 'HUD',
      items: [
        { type: 'item', label: 'Game HUD', checked: showGameHud, onClick: onGameHudToggle,
          disabled: !onGameHudToggle, keepOpen: true },
        { type: 'separator' },
        ...([
          ['rearViewMirror', 'Rear-view mirror'],
          ['steeringWheel', 'Steering wheel'],
          ['speedometer', 'Speedometer'],
          ['score', 'Score'],
          ['damage', 'Damage'],
          ['minimap', 'Game Hub minimap'],
        ] as const).map(([key, label]): MenuItemConfig => ({
          type: 'item', label, checked: hudVisibility[key], keepOpen: true,
          disabled: !onHudElementToggle, onClick: () => onHudElementToggle?.(key),
        })),
      ],
    },
    {
      type: 'item',
      label: 'Frame stats',
      checked: showFrameStats,
      onClick: onFrameStatsToggle,
      disabled: !onFrameStatsToggle,
    },
    { type: 'separator' },
    {
      // A plain mouse wheel and a trackpad scroll look alike to the browser; this fixes the guess.
      type: 'submenu',
      label: 'Mouse wheel',
      items: [
        { type: 'item', label: 'Auto (detect device)', checked: wheelBehavior === 'auto', onClick: () => chooseWheelBehavior('auto') },
        { type: 'item', label: 'Always zoom', checked: wheelBehavior === 'zoom', onClick: () => chooseWheelBehavior('zoom') },
        { type: 'item', label: 'Always orbit', checked: wheelBehavior === 'orbit', onClick: () => chooseWheelBehavior('orbit') },
      ],
    },
  ]

  const projectMenuItems: MenuItemConfig[] = [
    {
      type: 'item',
      label: 'Play',
      onClick: handlePlay,
      shortcut: formatMenuShortcut('Ctrl+P'),
    },
    {
      type: 'separator',
    },
    {
      type: 'item',
      label: 'Reload',
      onClick: onReload,
    },
    {
      type: 'item',
      label: 'Refresh List',
      onClick: refreshProjects,
    },
    {
      type: 'item',
      label: 'Delete Project',
      onClick: () => {
        if (currentProject.id) void deleteProject(currentProject.id)
      },
      disabled: !currentProject.id,
    },
  ]

  const toolsMenuItems: MenuItemConfig[] = [
    {
      type: 'item',
      label: 'Performance booster',
      onClick: onOpenPerformanceBooster,
      disabled: !onOpenPerformanceBooster,
    },
    {
      type: 'item',
      label: 'AV evolution',
      onClick: onOpenAvEvolution,
      disabled: !onOpenAvEvolution,
    },
  ]

  const debugMenuItems: MenuItemConfig[] = [
    {
      type: 'submenu',
      label: 'Apply Force',
      disabled: !onApplyDebugForce,
      items: [
        {
          type: 'item',
          label: 'Upward (1s)',
          onClick: () => onApplyDebugForce?.([0, 1000, 0]),
          disabled: !onApplyDebugForce,
        },
        {
          type: 'item',
          label: 'Forward (1s)',
          onClick: () => onApplyDebugForce?.([0, 0, -1000]),
          disabled: !onApplyDebugForce,
        },
        {
          type: 'item',
          label: 'Backward (1s)',
          onClick: () => onApplyDebugForce?.([0, 0, 1000]),
          disabled: !onApplyDebugForce,
        },
        {
          type: 'item',
          label: 'Right (1s)',
          onClick: () => onApplyDebugForce?.([1000, 0, 0]),
          disabled: !onApplyDebugForce,
        },
        {
          type: 'item',
          label: 'Left (1s)',
          onClick: () => onApplyDebugForce?.([-1000, 0, 0]),
          disabled: !onApplyDebugForce,
        },
      ],
    },
  ]

  const helpMenuItems: MenuItemConfig[] = [
    {
      type: 'item',
      label: 'Transformer Coding Docs',
      onClick: onOpenTransformerDocs,
      disabled: !onOpenTransformerDocs,
    },
  ]

  return (
    <header
      id="builder-app-header"
      style={{
        background: theme.bg.errorFallback,
        borderBottom: `1px solid ${theme.border.default}`,
        color: theme.text.primary,
        position: 'relative',
        zIndex: theme.zIndex.header,
      }}
    >
      {exampleLoad && <ProjectLoadingDialog {...exampleLoad} onCancel={cancelExampleLoad} />}
      <div className="builder-header-row">
        <div className="builder-header-leading">
          <div
            className="builder-project-name"
            role="button"
            tabIndex={0}
            onClick={onLeftSidebarToggle}
            onKeyDown={(e) => e.key === 'Enter' && onLeftSidebarToggle?.()}
            style={{
              padding: '6px 12px',
              fontWeight: 'bold',
              fontSize: '14px',
              color: theme.text.primary,
              cursor: onLeftSidebarToggle ? 'pointer' : 'default',
            }}
          >
            {currentProject.name}
            {currentProject.repositoryWorldId && ' · Synced'}
            {currentProject.isDirty && ' *'}
          </div>
          <div className="builder-desktop-menus">
          <MenuBar>
            <DropdownMenu label="File" items={fileMenuItems} />
            <DropdownMenu label="Edit" items={editMenuItems} />
            <DropdownMenu label="View" items={viewMenuItems} />
            <DropdownMenu label="Project" items={projectMenuItems} />
            <DropdownMenu label="Tools" items={toolsMenuItems} />
            <DropdownMenu label="Debug" items={debugMenuItems} />
            <DropdownMenu label="Help" items={helpMenuItems} />
          </MenuBar>
          <BuildVersionBadge />
          </div>
          <MobileBuilderMenu buttonRef={mobileMenuButtonRef} groups={[
            { label: 'File', items: fileMenuItems },
            { label: 'Edit', items: editMenuItems },
            { label: 'View', items: viewMenuItems },
            { label: 'Project', items: projectMenuItems },
            { label: 'Tools', items: toolsMenuItems },
            { label: 'Debug', items: debugMenuItems },
            { label: 'Help', items: helpMenuItems },
            { label: 'Editor tools', items: [
              ...([
                ['transform', 'Transform'], ['translate', 'Move'], ['rotate', 'Rotate'],
                ['scale', 'Scale'], ['visualize', 'Visualize variables'],
              ] as const).map(([mode, label]): MenuItemConfig => ({
                type: 'item', label, checked: gizmoMode === mode, onClick: () => onGizmoModeChange(mode),
              })),
              { type: 'item', label: 'Brush options', disabled: textureBrushDisabled, onClick: () => {
                brushAnchorRef.current = mobileMenuButtonRef.current
                onGizmoModeChange('paint')
                setBrushPopoverOpen(true)
              } },
              { type: 'item', label: 'Behavior workspace', disabled: !onOpenWorkspace, onClick: onOpenWorkspace },
            ] },
          ]} />
        </div>

        <div className="builder-desktop-tools" role="region" aria-label="Editor toolbar" tabIndex={0}
          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px' }}>
          <div
            role="group"
            aria-label="Texture brush"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              paddingRight: 10,
              marginRight: 2,
              borderRight: `1px solid ${theme.border.default}`,
            }}
          >
            <button
              type="button"
              title="Visualize custom transformer variables"
              aria-label="Visualize variables"
              aria-pressed={gizmoMode === 'visualize'}
              onClick={() => onGizmoModeChange('visualize')}
              style={{
                ...entityPanelIconButtonStyle,
                display: 'flex',
                background: gizmoMode === 'visualize' ? theme.button.pick : 'transparent',
                opacity: gizmoMode === 'visualize' ? 1 : 0.85,
              }}
              onMouseEnter={(e) => {
                if (gizmoMode !== 'visualize') e.currentTarget.style.opacity = '1'
              }}
              onMouseLeave={(e) => {
                if (gizmoMode !== 'visualize') e.currentTarget.style.opacity = '0.85'
              }}
            >
              {GizmoVisualizeIcon}
            </button>
            <button
              ref={brushToolButtonRef}
              type="button"
              title="Paint texture (brush)"
              aria-label="Brush tool"
              aria-expanded={brushPopoverOpen}
              aria-haspopup="dialog"
              aria-controls={brushPopoverOpen ? 'builder-brush-toolbar-panel' : undefined}
              aria-pressed={gizmoMode === 'paint'}
              disabled={textureBrushDisabled}
              onClick={handleBrushToolClick}
              style={{
                ...entityPanelIconButtonStyle,
                display: 'flex',
                background: gizmoMode === 'paint' ? theme.button.pick : 'transparent',
                opacity: textureBrushDisabled ? 0.4 : gizmoMode === 'paint' ? 1 : 0.85,
                cursor: textureBrushDisabled ? 'not-allowed' : 'pointer',
              }}
              onMouseEnter={(e) => {
                if (textureBrushDisabled) return
                if (gizmoMode !== 'paint') e.currentTarget.style.opacity = '1'
              }}
              onMouseLeave={(e) => {
                if (textureBrushDisabled) return
                if (gizmoMode !== 'paint') e.currentTarget.style.opacity = '0.85'
              }}
            >
              {GizmoBrushIcon}
            </button>
          </div>
          <div
            role="group"
            aria-label="Gizmo mode"
            style={{ display: 'flex', alignItems: 'center', gap: 4 }}
          >
            <button
              type="button"
              title="Transform — move, rotate, and scale (T)"
              aria-label="Combined transform gizmo"
              aria-pressed={gizmoMode === 'transform'}
              onClick={() => onGizmoModeChange('transform')}
              style={{
                ...entityPanelIconButtonStyle,
                display: 'flex',
                background: gizmoMode === 'transform' ? theme.button.pick : 'transparent',
                opacity: gizmoMode === 'transform' ? 1 : 0.85,
              }}
              onMouseEnter={(e) => {
                if (gizmoMode !== 'transform') e.currentTarget.style.opacity = '1'
              }}
              onMouseLeave={(e) => {
                if (gizmoMode !== 'transform') e.currentTarget.style.opacity = '0.85'
              }}
            >
              {GizmoTransformIcon}
            </button>
            <button
              type="button"
              title="Move (G)"
              aria-label="Move gizmo"
              aria-pressed={gizmoMode === 'translate'}
              onClick={() => onGizmoModeChange('translate')}
              style={{
                ...entityPanelIconButtonStyle,
                display: 'flex',
                background: gizmoMode === 'translate' ? theme.button.pick : 'transparent',
                opacity: gizmoMode === 'translate' ? 1 : 0.85,
              }}
              onMouseEnter={(e) => {
                if (gizmoMode !== 'translate') e.currentTarget.style.opacity = '1'
              }}
              onMouseLeave={(e) => {
                if (gizmoMode !== 'translate') e.currentTarget.style.opacity = '0.85'
              }}
            >
              {GizmoMoveIcon}
            </button>
            <button
              type="button"
              title="Rotate (R)"
              aria-label="Rotate gizmo"
              aria-pressed={gizmoMode === 'rotate'}
              onClick={() => onGizmoModeChange('rotate')}
              style={{
                ...entityPanelIconButtonStyle,
                display: 'flex',
                background: gizmoMode === 'rotate' ? theme.button.pick : 'transparent',
                opacity: gizmoMode === 'rotate' ? 1 : 0.85,
              }}
              onMouseEnter={(e) => {
                if (gizmoMode !== 'rotate') e.currentTarget.style.opacity = '1'
              }}
              onMouseLeave={(e) => {
                if (gizmoMode !== 'rotate') e.currentTarget.style.opacity = '0.85'
              }}
            >
              {GizmoRotateIcon}
            </button>
            <button
              type="button"
              title="Scale (S)"
              aria-label="Scale gizmo"
              aria-pressed={gizmoMode === 'scale'}
              onClick={() => onGizmoModeChange('scale')}
              style={{
                ...entityPanelIconButtonStyle,
                display: 'flex',
                background: gizmoMode === 'scale' ? theme.button.pick : 'transparent',
                opacity: gizmoMode === 'scale' ? 1 : 0.85,
              }}
              onMouseEnter={(e) => {
                if (gizmoMode !== 'scale') e.currentTarget.style.opacity = '1'
              }}
              onMouseLeave={(e) => {
                if (gizmoMode !== 'scale') e.currentTarget.style.opacity = '0.85'
              }}
            >
              {GizmoScaleIcon}
            </button>
          </div>
          {onOpenWorkspace && (
            <div
              role="group"
              aria-label="Workspace"
              style={{
                display: 'flex',
                alignItems: 'center',
                paddingLeft: 10,
                marginLeft: 2,
                borderLeft: `1px solid ${theme.border.default}`,
              }}
            >
              <button
                type="button"
                data-testid="header-open-workspace"
                aria-label="Open behavior workspace"
                onClick={onOpenWorkspace}
                title="Open behavior workspace (full screen)"
                style={{
                  ...entityPanelIconButtonStyle,
                  display: 'flex',
                  opacity: 0.85,
                  cursor: 'pointer',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.opacity = '1'
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.opacity = '0.85'
                }}
              >
                {EntityPanelIcons.code}
              </button>
            </div>
          )}
        </div>
      </div>

      {brushPopoverOpen && !textureBrushDisabled && onTextureBrushColorHexChange ? (
        <BrushToolPopover
          open
          anchorRef={brushAnchorRef}
          onClose={() => setBrushPopoverOpen(false)}
          colorHex={textureBrushColorHex}
          onColorHexChange={onTextureBrushColorHexChange}
          brushAlpha={textureBrushAlpha}
          onBrushAlphaChange={onTextureBrushAlphaChange}
          radiusPx={textureBrushRadiusPx}
          onRadiusPxChange={onTextureBrushRadiusPxChange}
          radiusMin={TEXTURE_BRUSH_RADIUS_MIN}
          radiusMax={TEXTURE_BRUSH_RADIUS_MAX}
          onOpenTextureStudio={onOpenTextureStudio}
        />
      ) : null}

      {/* Hidden file input for import */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".zip,.json"
        style={{ display: 'none' }}
        onChange={onFileChange}
      />

      {/* Project selector modal */}
      {showProjectSelector && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: theme.bg.overlayLight,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: theme.zIndex.save,
          }}
          onClick={() => setShowProjectSelector(false)}
        >
          <div
            style={{
              background: theme.bg.panel,
              padding: '24px',
              borderRadius: '8px',
              minWidth: '400px',
              maxWidth: '600px',
              maxHeight: '80vh',
              overflow: 'auto',
              border: `1px solid ${theme.border.default}`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 style={{ margin: '0 0 16px 0', fontSize: '18px', color: theme.text.primary }}>Open Project</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {projects.length === 0 ? (
                <p style={{ color: theme.text.muted, margin: 0 }}>No saved projects</p>
              ) : (
                projects.map((project) => (
                  <div
                    key={project.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onOpen(project.id)
                        setShowProjectSelector(false)
                      }}
                      style={{
                        flex: 1,
                        padding: '12px',
                        textAlign: 'left',
                        border: `1px solid ${theme.border.default}`,
                        background: currentProject.id === project.id ? theme.button.primary : theme.bg.panel,
                        color: theme.text.primary,
                        cursor: 'pointer',
                        borderRadius: '4px',
                        fontSize: '14px',
                      }}
                    >
                      {project.name}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        void deleteProject(project.id)
                      }}
                      title="Delete project"
                      style={{
                        padding: '8px 12px',
                        background: theme.feedback.destructiveChipBg,
                        border: `1px solid ${theme.feedback.destructiveChipBorder}`,
                        color: theme.text.primary,
                        cursor: 'pointer',
                        borderRadius: '4px',
                        fontSize: '16px',
                        lineHeight: 1,
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowProjectSelector(false)}
              style={{
                marginTop: '16px',
                padding: '8px 16px',
                width: '100%',
                background: theme.bg.input,
                color: theme.text.primary,
                border: `1px solid ${theme.border.default}`,
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </header>
  )
}

/** Build SHA + the AV stack code version the open project runs (compare with the AV lab output). */
function BuildVersionBadge() {
  const av = useSyncExternalStore(subscribeAvVersion, getRunningAvVersion)
  const sha = typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : '?'
  return (
    <span title="Build (git SHA) and AV stack code version (hash of the stage code this project runs)" style={{ fontSize: 10, opacity: 0.55, padding: '0 10px', whiteSpace: 'nowrap' }}>
      build {sha}
      {av && av !== 'none' ? ` · av ${av}` : ''}
    </span>
  )
}
