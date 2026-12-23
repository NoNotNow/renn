import type { TransformerScheduling } from '@/types/transformer'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react'
import type { Entity, RennWorld } from '@/types/world'
import type { PipeNavPathSegment, PipeTreeNode, TreeDropPosition } from '@/types/pipeNav'
import { theme } from '@/config/theme'
import { clamp } from '@/utils/numberUtils'
import { pipeNavButtonStyle } from './pipeNavStyles'
import PipeNavTree from './PipeNavTree'
import type { PipeTreeContextTarget } from '@/utils/pipeNavTreeHelpers'
import { readPipeNavWidth } from './transformerPipeNavStorage'

const SIDEBAR_MIN_PX = 200
const SIDEBAR_MAX_PX = 420
const HANDLE_PX = 5
const WIDTH_KEY = 'rennTransformerPipeNavWidthPx'

export interface TransformerPipeNavSidebarProps {
  world: RennWorld
  entity: Entity
  focusPath: PipeNavPathSegment[]
  selectedIndex: number
  focusedPipeName: string
  canGoUp: boolean
  siblingCount: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onPathChange: (path: PipeNavPathSegment[], index: number, stageId?: string) => void
  onGoUp: () => void
  onGoLeft: () => void
  onGoRight: () => void
  onRenamePipe?: (name: string) => void
  onTreeDelete?: (node: PipeTreeNode) => void
  onTreeContext?: (
    action: 'add_before' | 'add_after' | 'add_child' | 'delete',
    target: PipeTreeContextTarget,
  ) => void
  onTreeDrop?: (drag: PipeTreeNode, drop: PipeTreeNode, position?: TreeDropPosition) => void
  drawerPortalTarget?: RefObject<HTMLDivElement | null>
  onPipeControlToggle?: (opts: {
    pipeId: string
    stackIndex?: number
    memberParentPipeId?: string
    memberIndex?: number
  }) => void
  onPipeParamChange?: (opts: {
    pipeId: string
    stackIndex?: number
    scopePath?: PipeNavPathSegment[]
    key: string
    value: unknown
  }) => void
  onPipeSchedulingChange?: (path: PipeNavPathSegment[], scheduling: TransformerScheduling) => void
  onPipeParamsReplace?: (opts: {
    pipeId: string
    stackIndex?: number
    scopePath?: PipeNavPathSegment[]
    params: Record<string, unknown>
  }) => void
  onDecouplePipeBinding?: (stackIndex: number) => void
  onConfigureStage?: (path: PipeNavPathSegment[], index: number, stageId: string) => void
  onToggleStageEnabled?: (stageId: string) => void
  onAddPipe?: () => void
  onWrapAll?: () => void
  selectedStageId?: string | null
}

export default function TransformerPipeNavSidebar({
  world,
  entity,
  focusPath,
  selectedIndex,
  focusedPipeName,
  canGoUp,
  siblingCount,
  open,
  onOpenChange,
  onPathChange,
  onGoUp,
  onGoLeft,
  onGoRight,
  onRenamePipe,
  onTreeDelete,
  onTreeContext,
  onTreeDrop,
  drawerPortalTarget,
  onPipeControlToggle,
  onPipeParamChange,
  onPipeParamsReplace,
  onPipeSchedulingChange,
  onDecouplePipeBinding,
  onConfigureStage,
  onToggleStageEnabled,
  onAddPipe,
  onWrapAll,
  selectedStageId,
}: TransformerPipeNavSidebarProps) {
  const [widthPx, setWidthPx] = useState(readPipeNavWidth)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState(focusedPipeName)
  const dragRef = useRef<{ startX: number; startW: number } | null>(null)

  useEffect(() => {
    setTitleDraft(focusedPipeName)
  }, [focusedPipeName])

  useEffect(() => {
    try {
      localStorage.setItem(WIDTH_KEY, String(widthPx))
    } catch {
      /* ignore */
    }
  }, [widthPx])

  const onResizePointerDown = useCallback((e: ReactMouseEvent) => {
    e.preventDefault()
    dragRef.current = { startX: e.clientX, startW: widthPx }
    const onMove = (ev: PointerEvent) => {
      const d = dragRef.current
      if (!d) return
      const next = clamp(d.startW + (ev.clientX - d.startX), SIDEBAR_MIN_PX, SIDEBAR_MAX_PX)
      setWidthPx(next)
    }
    const onUp = () => {
      dragRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }, [widthPx])

  if (!open) return null

  return (
    <div
      data-testid="pipe-nav-sidebar"
      style={{
        width: widthPx,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        background: theme.pipeNav.sidebarBg,
        borderRight: `1px solid ${theme.pipeNav.accentMuted}`,
        position: 'relative',
      }}
    >
      <div style={{ padding: '10px 10px 8px', borderBottom: `1px solid ${theme.pipeNav.accentMuted}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <button type="button" title="Collapse sidebar" onClick={() => onOpenChange(false)} style={collapseBtn}>
            «
          </button>
          {editingTitle ?
            <input
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                setEditingTitle(false)
                if (titleDraft.trim() && titleDraft !== focusedPipeName) onRenamePipe?.(titleDraft.trim())
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setEditingTitle(false)
                  if (titleDraft.trim()) onRenamePipe?.(titleDraft.trim())
                }
                if (e.key === 'Escape') {
                  setEditingTitle(false)
                  setTitleDraft(focusedPipeName)
                }
              }}
              style={titleInputStyle}
            />
          : <button
              type="button"
              title="Rename pipe"
              onClick={() => onRenamePipe && setEditingTitle(true)}
              style={titleBtnStyle}
            >
              <span style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {focusedPipeName}
              </span>
              {onRenamePipe ?
                <span style={{ color: theme.pipeNav.accent, fontSize: 12 }}>✎</span>
              : null}
            </button>
          }
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            title="Up one level"
            disabled={!canGoUp}
            onClick={onGoUp}
            style={pipeNavButtonStyle(!canGoUp)}
          >
            ↑
          </button>
          <button
            type="button"
            title="Previous sibling"
            disabled={siblingCount <= 1}
            onClick={onGoLeft}
            style={pipeNavButtonStyle(siblingCount <= 1)}
          >
            ←
          </button>
          <button
            type="button"
            title="Next sibling"
            disabled={siblingCount <= 1}
            onClick={onGoRight}
            style={pipeNavButtonStyle(siblingCount <= 1)}
          >
            →
          </button>
        </div>
      </div>
      <PipeNavTree
        world={world}
        entity={entity}
        focusPath={focusPath}
        selectedIndex={selectedIndex}
        onSelectPath={onPathChange}
        onDeleteNode={onTreeDelete}
        onContextAction={onTreeContext}
        onTreeDrop={onTreeDrop}
        drawerPortalTarget={drawerPortalTarget}
        onPipeControlToggle={onPipeControlToggle}
        onPipeParamChange={onPipeParamChange}
        onPipeParamsReplace={onPipeParamsReplace}
        onPipeSchedulingChange={onPipeSchedulingChange}
        onDecouplePipeBinding={onDecouplePipeBinding}
        onConfigureStage={onConfigureStage}
        onToggleStageEnabled={onToggleStageEnabled}
        onAddPipe={onAddPipe}
        onWrapAll={onWrapAll}
        selectedStageId={selectedStageId}
      />
      <div
        role="separator"
        aria-orientation="vertical"
        onPointerDown={onResizePointerDown}
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          width: HANDLE_PX,
          height: '100%',
          cursor: 'col-resize',
          zIndex: 2,
        }}
      />
    </div>
  )
}

const collapseBtn: CSSProperties = {
  width: 24,
  height: 24,
  padding: 0,
  border: `1px solid ${theme.pipeNav.accentMuted}`,
  borderRadius: 4,
  background: 'transparent',
  color: theme.pipeNav.accent,
  cursor: 'pointer',
  flexShrink: 0,
}

const titleBtnStyle: CSSProperties = {
  flex: 1,
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  padding: '4px 8px',
  border: `1px solid ${theme.pipeNav.accentBorder}`,
  borderRadius: 6,
  background: theme.pipeNav.levelBg[0],
  color: theme.text.primary,
  fontSize: 12,
  fontWeight: 700,
  cursor: 'pointer',
  minWidth: 0,
}

const titleInputStyle: CSSProperties = {
  flex: 1,
  padding: '4px 8px',
  border: `1px solid ${theme.pipeNav.accent}`,
  borderRadius: 6,
  background: theme.bg.input,
  color: theme.text.primary,
  fontSize: 12,
  fontWeight: 700,
}

export { readPipeNavOpen, writePipeNavOpen } from './transformerPipeNavStorage'
