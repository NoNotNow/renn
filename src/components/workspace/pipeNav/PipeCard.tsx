import { useCallback, useRef, useState, type RefObject } from 'react'
import type { TransformerPipe, TransformerPipeBinding } from '@/types/transformer'
import type { PipeNavPathSegment } from '@/types/pipeNav'
import { theme } from '@/config/theme'
import { countEntitiesLinkingPipe } from '@/utils/commitTransformerConfigsToWorld'
import type { RennWorld } from '@/types/world'
import { normalizePipeMembers } from '@/utils/transformerPipeResolve'
import PipeConfigDrawer from './PipeConfigDrawer'
import type { SchedulingContext } from '@/components/params/SchedulingForm'
import PipeInlineControls from './PipeInlineControls'
import { pipeNavCardStyle } from './pipeNavStyles'
import { summarizePipeTraceBrief, type TransformerTraceStep } from '@/transformers/transformerTrace'

export interface PipeCardProps {
  pipe: TransformerPipe
  schedulingContext?: SchedulingContext
  binding?: TransformerPipeBinding
  scopePath?: PipeNavPathSegment[]
  world: RennWorld
  depth: number
  isSelected: boolean
  enabled?: boolean
  stackIndex?: number
  /** Live trace steps of the stages inside this pipe (IN/OUT lines). */
  traceSteps?: readonly TransformerTraceStep[]
  drawerPortalTarget?: RefObject<HTMLDivElement | null>
  /** Horizontal scroll offset of the parent container for proper drawer positioning. */
  scrollLeft?: number
  onSelect: () => void
  onDrillIn: () => void
  onToggleEnabled?: () => void
  onParamChange?: (key: string, value: unknown) => void
  onParamsReplace?: (params: Record<string, unknown>) => void
  onDecoupleBinding?: () => void
  decoupleDisabledReason?: string
  /** × in the header: delete this pipe (asks for confirmation). */
  onRemove?: () => void
}

export default function PipeCard({
  pipe,
  schedulingContext,
  binding,
  scopePath,
  world,
  depth,
  isSelected,
  enabled = true,
  stackIndex,
  traceSteps,
  drawerPortalTarget,
  scrollLeft = 0,
  onSelect,
  onDrillIn,
  onToggleEnabled,
  onParamChange,
  onParamsReplace,
  onDecoupleBinding,
  decoupleDisabledReason,
  onRemove,
}: PipeCardProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const [toolsExpanded, setToolsExpanded] = useState(true)
  const [configOpen, setConfigOpen] = useState(false)

  const members = normalizePipeMembers(pipe)
  const stageCount = members.filter((m) => m.kind === 'stage').length
  const childPipeCount = members.filter((m) => m.kind === 'pipe').length
  const linkCount = countEntitiesLinkingPipe(world, pipe.id)
  const canDecouple =
    stackIndex !== undefined && binding?.mode !== 'copy' && linkCount > 1 && Boolean(onDecoupleBinding)
  const closeConfig = useCallback(() => setConfigOpen(false), [])

  return (
    <div
      ref={cardRef}
      role="button"
      tabIndex={0}
      data-testid={`pipe-card-${pipe.id}`}
      onClick={onSelect}
      onDoubleClick={onDrillIn}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onDrillIn()
      }}
      style={{
        ...pipeNavCardStyle(depth, isSelected),
        position: 'relative',
        minWidth: 160,
        maxWidth: 220,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        cursor: 'pointer',
        opacity: enabled ? 1 : 0.45,
        overflow: 'visible',
      }}
    >
      <div
        // the whole header row is the drag handle (the strip's slot reorders on its dragstart)
        draggable
        data-strip-drag-handle
        title="Drag the header to reorder"
        style={{
          cursor: 'grab',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: theme.bg.thumbnailHeader,
          borderBottom: `1px solid ${theme.pipeNav.accentMuted}`,
          padding: '2px 6px',
          minHeight: 22,
          borderTopLeftRadius: 6,
          borderTopRightRadius: 6,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <PipeInlineControls
          toolsExpanded={toolsExpanded}
          onToolsExpandedChange={setToolsExpanded}
          enabled={enabled}
          onToggleEnabled={onToggleEnabled}
          linkCount={linkCount}
          onDecouple={canDecouple ? onDecoupleBinding : undefined}
          decoupleDisabledReason={decoupleDisabledReason}
          configOpen={configOpen}
          onConfigToggle={() => setConfigOpen((o) => !o)}
        />
        {onRemove ?
          <button
            type="button"
            data-testid="pipe-card-remove"
            title="Remove pipe"
            onClick={(e) => {
              e.stopPropagation()
              onRemove()
            }}
            style={{
              background: 'transparent',
              border: 'none',
              color: theme.text.muted,
              cursor: 'pointer',
              fontSize: 12,
              lineHeight: 1,
              padding: '0 2px',
              opacity: 0.6,
            }}
            onMouseEnter={(e) => (e.currentTarget.style.opacity = '1')}
            onMouseLeave={(e) => (e.currentTarget.style.opacity = '0.6')}
          >
            ×
          </button>
        : null}
      </div>

      <div style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div
          style={{
            fontWeight: 700,
            fontSize: 12,
            color: theme.text.primary,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {pipe.name}
        </div>
        <div style={{ fontSize: 10, color: theme.text.muted }}>
          {stageCount} stage{stageCount !== 1 ? 's' : ''}
          {childPipeCount > 0 ? ` · ${childPipeCount} nested` : ''}
        </div>
        {traceSteps ?
          <div data-testid="pipe-card-trace" style={{ fontSize: 10, color: theme.text.secondary, lineHeight: 1.35 }}>
            {(() => {
              const t = summarizePipeTraceBrief(traceSteps)
              return (
                <>
                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={t.input}>
                    IN: {t.input}
                  </div>
                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={t.output}>
                    OUT: {t.output}
                  </div>
                </>
              )
            })()}
          </div>
        : null}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onDrillIn()
          }}
          title="Open pipe"
          style={{
            alignSelf: 'flex-end',
            padding: '2px 8px',
            fontSize: 10,
            fontWeight: 600,
            border: `1px solid ${theme.pipeNav.accentBorder}`,
            borderRadius: 4,
            background: 'transparent',
            color: theme.pipeNav.accent,
            cursor: 'pointer',
          }}
        >
          Open →
        </button>
      </div>

      {configOpen && drawerPortalTarget?.current ?
        <PipeConfigDrawer
          pipe={pipe}
          schedulingContext={schedulingContext}
          binding={binding}
          scopePath={scopePath}
          portalTarget={drawerPortalTarget.current}
          anchorRef={cardRef}
          scrollLeft={scrollLeft}
          onClose={closeConfig}
          onParamChange={onParamChange}
          onParamsReplace={onParamsReplace}
        />
      : null}
    </div>
  )
}
