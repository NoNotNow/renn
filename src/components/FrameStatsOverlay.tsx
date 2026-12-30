import { useEffect, useRef, useState, useCallback } from 'react'
import type { CSSProperties, MutableRefObject, ReactNode, PointerEvent as ReactPointerEvent } from 'react'
import { emptySceneFrameTiming, type SceneFrameTiming } from '@/runtime/frameTiming'
import type { RenderStats } from '@/runtime/renderStats'
import type { RendererDiagnostics } from '@/runtime/sceneRenderer'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'

/** Limit React setState rate when overlay is on (Tier 3 — `performance-work.md` §11). */
const FRAME_STATS_UI_MIN_INTERVAL_MS = 100

const DEFAULT_POS = { left: 8, top: 8 }

/** Fixed width so ms/fps/GPU counts do not resize the panel as digits change. */
const FRAME_STATS_PANEL_WIDTH_PX = 320

const PANEL_BASE: CSSProperties = {
  position: 'absolute',
  zIndex: 150,
  pointerEvents: 'auto',
  boxSizing: 'border-box',
  width: `min(${FRAME_STATS_PANEL_WIDTH_PX}px, calc(100vw - 16px))`,
  minWidth: 0,
  maxWidth: FRAME_STATS_PANEL_WIDTH_PX,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  fontSize: 11,
  lineHeight: 1.35,
  fontVariantNumeric: 'tabular-nums',
  color: '#e6e9f2',
  textShadow: '0 1px 2px rgba(0,0,0,0.85)',
  background: 'rgba(13,15,20,0.72)',
  border: '1px solid rgba(255,255,255,0.12)',
  borderRadius: 6,
  padding: '8px 10px',
}

function normalizePos(raw: unknown): { left: number; top: number } {
  if (raw == null || typeof raw !== 'object') return { ...DEFAULT_POS }
  const o = raw as { left?: unknown; top?: unknown }
  const left = typeof o.left === 'number' && Number.isFinite(o.left) ? o.left : DEFAULT_POS.left
  const top = typeof o.top === 'number' && Number.isFinite(o.top) ? o.top : DEFAULT_POS.top
  return { left, top }
}

function formatMs(ms: number): string {
  if (!Number.isFinite(ms)) return '—'
  return ms < 10 ? ms.toFixed(2) : ms.toFixed(1)
}

/** Older timing records carry no `renderStats`; show a dash rather than crashing. */
function countText(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '—'
}

function msText(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${formatMs(value)} ms` : '—'
}

type StatLine = { label: string; value: string }

/** `WebGPU · meshlets` / `WebGPU` / `WebGL`; a dash until the runtime has reported a backend. */
function rendererLabel(diagnostics: RendererDiagnostics | null): string {
  if (!diagnostics) return '—'
  const name = diagnostics.backend === 'webgpu' ? 'WebGPU' : 'WebGL'
  return diagnostics.meshlets ? `${name} · meshlets` : name
}
type StatGroup = { title: string; lines: StatLine[] }

const LABEL_STYLE: CSSProperties = {
  color: '#8b98a8',
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
}

const SECTION_HEADER_STYLE: CSSProperties = {
  marginTop: 6,
  marginBottom: 1,
  fontSize: 10,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: '#7d8ba0',
  userSelect: 'none',
  cursor: 'pointer',
}

function StatsSection({ title, children }: { title: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary style={SECTION_HEADER_STYLE}>{title}</summary>
      {children}
    </details>
  )
}

/**
 * Dev overlay: animation-frame timing breakdown (Builder / optional SceneView).
 */
export function FrameStatsOverlay({
  frameTimingRef,
  rendererDiagnostics = null,
  onClose,
}: {
  frameTimingRef: MutableRefObject<SceneFrameTiming | null>
  /** Active backend / meshlet state from the renderer factory; `null` before the runtime reports. */
  rendererDiagnostics?: RendererDiagnostics | null
  onClose: () => void
}) {
  const [pos, setPos] = useLocalStorageState<{ left: number; top: number }>(
    'builderFrameStatsOverlayPos',
    DEFAULT_POS,
  )
  const storedPos = normalizePos(pos)
  const safePos = typeof window === 'undefined' ? storedPos : {
    left: Math.max(0, Math.min(storedPos.left, window.innerWidth - Math.min(FRAME_STATS_PANEL_WIDTH_PX, window.innerWidth - 16))),
    top: Math.max(0, Math.min(storedPos.top, window.innerHeight - 48)),
  }

  const [snapshot, setSnapshot] = useState<SceneFrameTiming | null>(null)
  const rafDeltaEmaRef = useRef(0)
  const lastTimingRef = useRef<SceneFrameTiming | null>(null)
  const lastUiPushRef = useRef(0)

  const dragRef = useRef<{
    originX: number
    originY: number
    startLeft: number
    startTop: number
  } | null>(null)

  const onDragPointerMove = useCallback(
    (e: PointerEvent) => {
      const d = dragRef.current
      if (!d) return
      const dx = e.clientX - d.originX
      const dy = e.clientY - d.originY
      setPos({ left: d.startLeft + dx, top: d.startTop + dy })
    },
    [setPos],
  )

  const endDrag = useCallback(() => {
    dragRef.current = null
    window.removeEventListener('pointermove', onDragPointerMove)
    window.removeEventListener('pointerup', endDrag)
    window.removeEventListener('pointercancel', endDrag)
  }, [onDragPointerMove])

  const onDragHandlePointerDown = useCallback(
    (e: ReactPointerEvent) => {
      if (e.button !== 0) return
      e.preventDefault()
      dragRef.current = {
        originX: e.clientX,
        originY: e.clientY,
        startLeft: safePos.left,
        startTop: safePos.top,
      }
      window.addEventListener('pointermove', onDragPointerMove)
      window.addEventListener('pointerup', endDrag)
      window.addEventListener('pointercancel', endDrag)
    },
    [endDrag, onDragPointerMove, safePos.left, safePos.top],
  )

  useEffect(() => {
    return () => {
      window.removeEventListener('pointermove', onDragPointerMove)
      window.removeEventListener('pointerup', endDrag)
      window.removeEventListener('pointercancel', endDrag)
    }
  }, [endDrag, onDragPointerMove])

  useEffect(() => {
    let id: number
    const tick = (): void => {
      id = requestAnimationFrame(tick)
      const s = frameTimingRef.current
      if (!s) return
      if (s !== lastTimingRef.current) {
        lastTimingRef.current = s
        if (s.rafDeltaMs > 0) {
          const previous = rafDeltaEmaRef.current
          rafDeltaEmaRef.current = previous ? previous * 0.85 + s.rafDeltaMs * 0.15 : s.rafDeltaMs
        }
      }
      const now = performance.now()
      if (now - lastUiPushRef.current >= FRAME_STATS_UI_MIN_INTERVAL_MS) {
        lastUiPushRef.current = now
        // Copy the counter bundle too: the render path resets it in place.
        setSnapshot(
          s.renderStats ? { ...s, renderStats: { ...s.renderStats } } : { ...s },
        )
      }
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [frameTimingRef])

  const fps = rafDeltaEmaRef.current > 0 ? (1000 / rafDeltaEmaRef.current).toFixed(0) : '—'
  const s = snapshot ?? emptySceneFrameTiming()
  const rows: [string, number][] = [
    ['transformers', s.transformersMs],
    ['physics', s.physicsMs],
    ['script Δcollision', s.scriptCollisionsMs],
    ['script onUpdate', s.scriptsOnUpdateMs],
    ['camera', s.cameraMs],
    ['shadow sync', s.shadowSyncMs],
    ['culling', s.cullingMs],
    ['instance sync', s.instanceSyncMs],
    ['effects', s.effectsMs],
    ['game HUD', s.hudMs],
    ['render', s.renderMs],
  ]

  // Older timing objects (or a step that has not rendered yet) may omit it.
  const rs: Partial<RenderStats> = s.renderStats ?? {}
  const renderGroups: StatGroup[] = [
    {
      title: 'Culling',
      lines: [
        { label: 'entities total', value: countText(rs.totalEntities) },
        { label: 'entities visible', value: countText(rs.visibleEntities) },
        { label: 'culled distance', value: countText(rs.culledDistance) },
        { label: 'culled frustum', value: countText(rs.culledFrustum) },
        { label: 'culled occlusion', value: countText(rs.culledOcclusion) },
      ],
    },
    {
      title: 'LOD',
      lines: [
        { label: 'near', value: countText(rs.lodNear) },
        { label: 'medium', value: countText(rs.lodMedium) },
        { label: 'far', value: countText(rs.lodFar) },
        { label: 'impostor', value: countText(rs.lodImpostor) },
      ],
    },
    {
      title: 'Batching',
      lines: [
        { label: 'instanced entities', value: countText(rs.instancedEntities) },
        { label: 'instanced batches', value: countText(rs.instancedBatches) },
        { label: 'detail meshes', value: countText(rs.detailMeshes) },
      ],
    },
    {
      title: 'Passes',
      lines: [
        { label: 'draw calls main', value: countText(rs.drawCalls) },
        { label: 'draw calls shadow', value: countText(rs.shadowDrawCalls) },
        { label: 'draw calls rear-view', value: countText(rs.rearViewDrawCalls) },
        { label: 'triangles', value: countText(rs.triangles) },
        { label: 'shadow casters', value: countText(rs.shadowCasters) },
        { label: 'main', value: msText(rs.mainRenderMs) },
        { label: 'shadow', value: msText(rs.shadowRenderMs) },
        { label: 'rear-view', value: msText(rs.rearViewRenderMs) },
      ],
    },
  ]

  const panelStyle: CSSProperties = {
    ...PANEL_BASE,
    left: safePos.left,
    top: safePos.top,
    // More rows than a short window fits; scroll rather than run off-screen.
    maxHeight: 'calc(100vh - 16px)',
    overflowY: 'auto',
  }

  const headerStyle: CSSProperties = {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 6,
    marginBottom: 6,
    userSelect: 'none',
  }

  const dragHandleStyle: CSSProperties = {
    flex: 1,
    minWidth: 0,
    cursor: 'grab',
    fontWeight: 600,
    color: '#a8b4c8',
    touchAction: 'none',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  }

  const closeBtnStyle: CSSProperties = {
    flex: '0 0 auto',
    margin: '-4px -4px -4px 0',
    padding: '2px 6px',
    lineHeight: 1,
    fontSize: 16,
    color: '#c4cdd8',
    background: 'transparent',
    border: 'none',
    borderRadius: 4,
    cursor: 'pointer',
  }

  const statRowStyle: CSSProperties = {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 12,
  }
  const statValueStyle: CSSProperties = {
    flex: '0 0 auto',
    textAlign: 'right',
    minWidth: '13ch',
  }
  // Same row shape, but the reason wraps inside the fixed panel width instead of widening it.
  const fallbackRowStyle: CSSProperties = {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 12,
  }
  const fallbackValueStyle: CSSProperties = {
    flex: '1 1 auto',
    minWidth: 0,
    textAlign: 'right',
    wordBreak: 'break-word',
    color: '#d8b48b',
  }

  return (
    <div style={panelStyle} role="region" aria-label="Frame timing statistics">
      <div style={headerStyle}>
        <div
          style={dragHandleStyle}
          onPointerDown={onDragHandlePointerDown}
          title="Ziehen zum Verschieben"
        >
          {snapshot ? `Frame ${formatMs(s.frameMs)} ms · ~${fps} fps` : 'Waiting for frame timing…'}
        </div>
        <button
          type="button"
          aria-label="Frame stats schließen"
          style={closeBtnStyle}
          onClick={(e) => {
            e.stopPropagation()
            onClose()
          }}
        >
          ×
        </button>
      </div>
      {snapshot && <>
      <StatsSection title="Frame timings">
        {rows.map(([label, ms]) => (
          <div key={label} style={statRowStyle}>
            <span style={LABEL_STYLE}>{label}</span>
            <span style={statValueStyle}>{formatMs(ms)} ms</span>
          </div>
        ))}
        <div style={statRowStyle}>
          <span style={LABEL_STYLE}>Simulation steps</span>
          <span style={statValueStyle}>{s.simulationSteps}</span>
        </div>
      </StatsSection>
      {renderGroups.map((group) => (
        <StatsSection key={group.title} title={group.title}>
          {group.lines.map((line) => (
            <div key={line.label} style={statRowStyle}>
              <span style={LABEL_STYLE}>{line.label}</span>
              <span style={statValueStyle}>{line.value}</span>
            </div>
          ))}
        </StatsSection>
      ))}
      <StatsSection title="Renderer info">
        <div style={statRowStyle}>
          <span style={LABEL_STYLE}>Renderer</span>
          <span style={statValueStyle}>{rendererLabel(rendererDiagnostics)}</span>
        </div>
        {rendererDiagnostics?.fallbackReason ? (
          <div style={fallbackRowStyle}>
            <span style={LABEL_STYLE}>fallback</span>
            <span style={fallbackValueStyle}>{rendererDiagnostics.fallbackReason}</span>
          </div>
        ) : null}
        <div style={statRowStyle}>
          <span style={LABEL_STYLE}>GPU draw calls</span>
          <span style={statValueStyle}>{s.renderCalls}</span>
        </div>
        <div style={statRowStyle}>
          <span style={LABEL_STYLE}>GPU triangles</span>
          <span style={statValueStyle}>{s.renderTriangles.toLocaleString()}</span>
        </div>
        <div style={statRowStyle}>
          <span style={LABEL_STYLE}>geometries</span>
          <span style={statValueStyle}>{s.geometries}</span>
        </div>
      </StatsSection>
      </>}
    </div>
  )
}
