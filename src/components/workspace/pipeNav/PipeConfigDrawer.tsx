import { useCallback, useLayoutEffect, useState } from 'react'
import type { RefObject } from 'react'
import type { TransformerPipe, TransformerPipeBinding } from '@/types/transformer'
import type { PipeNavPathSegment } from '@/types/pipeNav'
import WorkspaceFloatingDrawer from '@/components/workspace/WorkspaceFloatingDrawer'
import { clampDrawerPosition, drawerPositionRelativeToHost } from '@/components/workspace/floatingDrawerLayout'
import PipeParamsStrip from './PipeParamsStrip'
import { theme } from '@/config/theme'
import SchedulingForm, { type SchedulingContext } from '@/components/params/SchedulingForm'

export interface PipeConfigDrawerProps {
  pipe: TransformerPipe
  schedulingContext?: SchedulingContext
  binding?: TransformerPipeBinding
  scopePath?: PipeNavPathSegment[]
  portalTarget: HTMLElement
  anchorRef: RefObject<HTMLElement | null>
  onClose: () => void
  onParamChange?: (key: string, value: unknown) => void
  onParamsReplace?: (params: Record<string, unknown>) => void
  /** Horizontal scroll offset of the container, used to adjust drawer positioning. */
  scrollLeft?: number
}

export default function PipeConfigDrawer({
  pipe,
  schedulingContext,
  binding,
  scopePath,
  portalTarget,
  anchorRef,
  onClose,
  onParamChange,
  onParamsReplace,
  scrollLeft = 0,
}: PipeConfigDrawerProps) {
  const [tab, setTab] = useState<'params' | 'scheduling'>('params')
  const [drawerAnchor, setDrawerAnchor] = useState({ x: 0, y: 0 })
  const hasParamDefs = (pipe.paramDefs?.length ?? 0) > 0

  const updateDrawerAnchor = useCallback(() => {
    const host = portalTarget
    const el = anchorRef.current
    if (!host || !el) return
    const { x, y } = drawerPositionRelativeToHost(el, host)
    const drawerWidth = 360
    const clamped = clampDrawerPosition(
      { x, y },
      { width: drawerWidth, height: hasParamDefs ? 420 : 320 },
      { width: host.clientWidth, height: host.clientHeight },
    )
    setDrawerAnchor(clamped)
  }, [portalTarget, anchorRef, hasParamDefs])

  // Re-calculate position when drawer opens or scroll changes
  useLayoutEffect(() => {
    updateDrawerAnchor()
  }, [updateDrawerAnchor, scrollLeft])

  return (
    <WorkspaceFloatingDrawer
      testId="pipe-config-drawer"
      title={`Pipe settings: ${pipe.name}`}
      onClose={onClose}
      initialLeft={drawerAnchor.x}
      initialTop={drawerAnchor.y + 28}
      portalTarget={portalTarget}
      initialHeight={hasParamDefs ? 420 : 320}
      resizable
      minWidth={280}
      minHeight={160}
      bodyOverflow="auto"
    >
      <div role="tablist" style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
        {(['params', 'scheduling'] as const).map(key => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} data-testid={`pipe-config-tab-${key}`} onClick={() => setTab(key)}
            style={{ padding: '2px 10px', borderRadius: 4, fontSize: 11, color: tab === key ? theme.text.primary : theme.text.muted, background: tab === key ? theme.bg.input : 'transparent', border: `1px solid ${tab === key ? theme.pipeNav.accentMuted : 'transparent'}`, cursor: 'pointer' }}>
            {key === 'params' ? 'Params' : 'Scheduling'}
          </button>
        ))}
      </div>
      {tab === 'scheduling' ? <SchedulingForm context={schedulingContext ?? {local: {}, inherited: {}}} recursive /> : null}
      <div style={{ display: tab === 'params' ? 'block' : 'none' }}>
      <p style={{ margin: '0 0 8px', fontSize: 11, color: theme.text.muted, lineHeight: 1.4 }}>
        This entity&apos;s pipe params — changes apply only to this entity.
      </p>
      <PipeParamsStrip
        pipe={pipe}
        binding={binding}
        scopePath={scopePath}
        onParamChange={onParamChange}
        onParamsReplace={onParamsReplace}
        layout="form"
        jsonOpenByDefault={!hasParamDefs}
        allowAdd
      />
      </div>
    </WorkspaceFloatingDrawer>
  )
}
