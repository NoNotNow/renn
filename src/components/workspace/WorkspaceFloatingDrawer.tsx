import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import FloatingDrawerResizeHandles from '@/components/workspace/FloatingDrawerResizeHandles'
import {
  clampDrawerPosition,
  FLOATING_DRAWER_HEADER_HEIGHT_PX,
  computeDrawerResizeNext,
  readStoredDrawerLayout,
  type DrawerResizeEdge,
  writeStoredDrawerLayout,
  type StoredDrawerLayout,
} from '@/components/workspace/floatingDrawerLayout'
import { usePointerDrag } from '@/hooks/usePointerDrag'
import { theme } from '@/config/theme'

const WORKSPACE_FLOATING_DRAWER_STYLE: CSSProperties = {
  position: 'absolute',
  left: 0,
  zIndex: 100,
  margin: 0,
  padding: 8,
  width: 360,
  overflow: 'auto',
  background: theme.bg.modalGlassHeader,
  backdropFilter: 'blur(12px)',
  border: `1px solid ${theme.border.default}`,
  borderRadius: 6,
  boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  color: theme.text.muted,
  fontSize: 11,
  textAlign: 'left',
}

export type WorkspaceFloatingDrawerAnchor = 'left' | 'top-right' | 'left-of-editor-toolbar'

export interface WorkspaceFloatingDrawerProps {
  title: string
  children: ReactNode
  onClose: () => void
  portalTarget: Element
  /** Used when anchor is `left`. */
  initialLeft?: number
  initialTop?: number
  /** `top-right` pins to the host's top-right on first paint; still draggable afterward. */
  anchor?: WorkspaceFloatingDrawerAnchor
  /** Used when anchor is `left-of-editor-toolbar`. */
  toolbarInsetPx?: number
  /** When set, last drag position (and size when `resizable`) is restored on reopen. */
  positionStorageKey?: string
  width?: number
  /** CSS max-height when `resizable` is false. */
  maxHeight?: number | string
  headerExtra?: ReactNode
  bodyPadding?: number | string
  /** When true, drag any edge or corner to resize the drawer. */
  resizable?: boolean
  initialHeight?: number
  minWidth?: number
  minHeight?: number
  maxWidth?: number
  /** Pixel cap for user-resized drawer height. */
  maxResizeHeight?: number
  bodyOverflow?: 'auto' | 'hidden'
  testId?: string
  /**
   * Stacking override for body-portaled drawers (in-host drawers keep the default 100). Body portals
   * need a dialog-level z-index to layer above the top menu — pass `theme.zIndex.floatingDialog`.
   */
  zIndex?: number
  /** Optional externally persisted initial geometry, read once per mount. */
  initialLayout?: StoredDrawerLayout
  onLayoutChange?: (layout: StoredDrawerLayout) => void
  /** Keep the entire drawer inside the host, including on host resize. */
  fitHost?: boolean
  /** Hide the body while preserving the expanded dimensions. */
  collapsed?: boolean
  opacity?: number
  /** Stop pointer, wheel and key-down bubbling; key-up remains available for input release. */
  isolateInput?: boolean
  closeTitle?: string
  /** Optional data marker name (without data-) for external event guards. */
  panelDataAttribute?: string
}

function resolveInitialPosition(
  anchor: WorkspaceFloatingDrawerAnchor,
  portalTarget: Element,
  initialLeft: number,
  initialTop: number,
  width: number,
  toolbarInsetPx: number,
): { x: number; y: number } {
  if (anchor === 'top-right') {
    const hostWidth = portalTarget.clientWidth
    return {
      x: Math.max(10, hostWidth - width - 12),
      y: initialTop,
    }
  }
  if (anchor === 'left-of-editor-toolbar') {
    const hostWidth = portalTarget.clientWidth
    return {
      x: Math.max(10, hostWidth - toolbarInsetPx - width - 8),
      y: initialTop,
    }
  }
  return { x: initialLeft, y: initialTop }
}

export default function WorkspaceFloatingDrawer({
  title,
  children,
  onClose,
  portalTarget,
  initialLeft = 0,
  initialTop = 12,
  anchor = 'left',
  toolbarInsetPx = 36,
  positionStorageKey,
  width = 360,
  maxHeight: maxHeightProp = 'min(50vh, 320px)',
  headerExtra,
  bodyPadding = 8,
  resizable = false,
  initialHeight = 280,
  minWidth = 260,
  minHeight = 160,
  maxWidth,
  maxResizeHeight = 640,
  bodyOverflow = 'auto',
  testId,
  zIndex,
  initialLayout,
  onLayoutChange,
  fitHost = false,
  collapsed = false,
  opacity,
  isolateInput = false,
  closeTitle = 'Close',
  panelDataAttribute,
}: WorkspaceFloatingDrawerProps) {
  const storedLayout = useMemo(
    () =>
      initialLayout ?? (positionStorageKey != null && typeof window !== 'undefined'
        ? readStoredDrawerLayout(positionStorageKey)
        : null),
    [initialLayout, positionStorageKey],
  )

  const initialPos = useMemo(() => {
    const raw = storedLayout
      ? { x: storedLayout.x, y: storedLayout.y }
      : resolveInitialPosition(anchor, portalTarget, initialLeft, initialTop, width, toolbarInsetPx)
    const drawerWidth =
      resizable && storedLayout?.width != null ? storedLayout.width : width
    const drawerHeight =
      resizable && storedLayout?.height != null ? storedLayout.height : initialHeight
    if (fitHost) return raw
    return clampDrawerPosition(
      raw,
      { width: drawerWidth, height: drawerHeight },
      { width: portalTarget.clientWidth, height: portalTarget.clientHeight },
    )
  }, [
    anchor,
    fitHost,
    initialHeight,
    initialLeft,
    initialTop,
    portalTarget,
    resizable,
    storedLayout,
    toolbarInsetPx,
    width,
  ])

  const initialSize = useMemo(() => {
    if (resizable && storedLayout?.width != null && storedLayout?.height != null) {
      return { width: storedLayout.width, height: storedLayout.height }
    }
    return { width, height: initialHeight }
  }, [initialHeight, resizable, storedLayout, width])

  const [pos, setPos] = useState(initialPos)
  const posRef = useRef(initialPos)
  posRef.current = pos
  const [size, setSize] = useState(initialSize)
  const sizeRef = useRef(initialSize)
  sizeRef.current = size
  const drawerRef = useRef<HTMLDivElement>(null)
  const headerDragStartRef = useRef<{ x: number; y: number } | null>(null)
  const resizeStartRef = useRef<{
    edge: DrawerResizeEdge
    startWidth: number
    startHeight: number
    startPosX: number
    startPosY: number
  } | null>(null)

  const effectiveWidth = resizable ? size.width : width
  const effectiveMaxHeight = resizable ? undefined : maxHeightProp

  const getHostBounds = useCallback(
    () => ({ width: portalTarget.clientWidth, height: portalTarget.clientHeight }),
    [portalTarget],
  )

  const getDrawerBounds = useCallback(() => {
    const measuredHeight = drawerRef.current?.offsetHeight
    return {
      width: fitHost && resizable ? sizeRef.current.width : effectiveWidth,
      height: collapsed ? FLOATING_DRAWER_HEADER_HEIGHT_PX : resizable ? (fitHost ? sizeRef.current.height : size.height) : measuredHeight ?? initialHeight,
    }
  }, [collapsed, effectiveWidth, fitHost, initialHeight, resizable, size.height])

  const clampPos = useCallback(
    (next: { x: number; y: number }) => clampDrawerPosition(next, getDrawerBounds(), getHostBounds()),
    [getDrawerBounds, getHostBounds],
  )

  const persistLayout = useCallback(
    (nextPos: { x: number; y: number }, nextSize?: { width: number; height: number }) => {
      const layout: StoredDrawerLayout = { x: nextPos.x, y: nextPos.y }
      if (resizable && nextSize != null) {
        layout.width = nextSize.width
        layout.height = nextSize.height
      }
      if (positionStorageKey != null) writeStoredDrawerLayout(positionStorageKey, layout)
      onLayoutChange?.(layout)
    },
    [onLayoutChange, positionStorageKey, resizable],
  )

  const handleClose = useCallback(() => {
    persistLayout(pos, resizable ? size : undefined)
    onClose()
  }, [onClose, persistLayout, pos, resizable, size])

  useEffect(() => {
    if (!resizable || fitHost) return
    setSize((s) => (s.width >= width ? s : { ...s, width }))
  }, [fitHost, resizable, width])

  useLayoutEffect(() => {
    if (fitHost) return
    const clamped = clampPos(posRef.current)
    if (clamped.x === posRef.current.x && clamped.y === posRef.current.y) return
    posRef.current = clamped
    setPos(clamped)
  }, [clampPos, fitHost])

  useLayoutEffect(() => {
    if (!fitHost) return
    const fit = () => {
      const host = getHostBounds()
      if (host.width <= 0 || host.height <= 0) return
      const previousSize = sizeRef.current
      const fittedSize = {
        width: Math.min(host.width, maxWidth ?? host.width, Math.max(minWidth, previousSize.width)),
        height: Math.min(host.height, maxResizeHeight, Math.max(minHeight, previousSize.height)),
      }
      const previousPos = posRef.current
      const fittedPos = clampDrawerPosition(previousPos, {
        width: fittedSize.width,
        height: collapsed ? FLOATING_DRAWER_HEADER_HEIGHT_PX : fittedSize.height,
      }, host)
      if (fittedSize.width !== previousSize.width || fittedSize.height !== previousSize.height) {
        sizeRef.current = fittedSize
        setSize(fittedSize)
      }
      if (fittedPos.x !== previousPos.x || fittedPos.y !== previousPos.y) {
        posRef.current = fittedPos
        setPos(fittedPos)
      }
      if (fittedSize.width !== previousSize.width || fittedSize.height !== previousSize.height ||
          fittedPos.x !== previousPos.x || fittedPos.y !== previousPos.y) {
        persistLayout(fittedPos, fittedSize)
      }
    }
    fit()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : undefined
    observer?.observe(portalTarget)
    window.addEventListener('resize', fit)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [collapsed, fitHost, getHostBounds, maxResizeHeight, maxWidth, minHeight, minWidth, persistLayout, portalTarget])

  const headerDrag = usePointerDrag({
    onStart: (e) => {
      if ((e.target as HTMLElement).closest('button')) return false
      headerDragStartRef.current = { x: posRef.current.x, y: posRef.current.y }
    },
    onMove: ({ dx, dy }) => {
      const start = headerDragStartRef.current
      if (!start) return
      const next = clampPos({ x: start.x + dx, y: start.y + dy })
      posRef.current = next
      setPos(next)
    },
    onEnd: () => {
      headerDragStartRef.current = null
      persistLayout(posRef.current, resizable ? sizeRef.current : undefined)
    },
  })

  const resizeDrag = usePointerDrag({
    onMove: ({ dx, dy }) => {
      const start = resizeStartRef.current
      if (!start) return
      const hostWidth = portalTarget.clientWidth
      const hostMaxWidth = fitHost && hostWidth > 0
        ? Math.min(maxWidth ?? hostWidth, hostWidth)
        : maxWidth ?? Math.max(minWidth, hostWidth - 20)
      const hostHeight = portalTarget.clientHeight
      const hostMaxHeight = fitHost && hostHeight > 0 ? Math.min(hostHeight, maxResizeHeight) : maxResizeHeight
      const next = computeDrawerResizeNext({
        edge: start.edge,
        dx,
        dy,
        startWidth: start.startWidth,
        startHeight: start.startHeight,
        startPosX: start.startPosX,
        startPosY: start.startPosY,
        minWidth: fitHost ? Math.min(minWidth, hostMaxWidth) : minWidth,
        minHeight: fitHost ? Math.min(minHeight, hostMaxHeight) : minHeight,
        maxWidth: hostMaxWidth,
        maxHeight: hostMaxHeight,
      })

      const nextSize = { width: next.width, height: next.height }
      sizeRef.current = nextSize
      setSize(nextSize)
      const nextPos = clampPos({
        x: next.posX ?? posRef.current.x,
        y: posRef.current.y,
      })
      if (next.posX != null || nextPos.x !== posRef.current.x || nextPos.y !== posRef.current.y) {
        posRef.current = nextPos
        setPos(nextPos)
      }
    },
    onEnd: () => {
      resizeStartRef.current = null
      persistLayout(posRef.current, resizable ? sizeRef.current : undefined)
    },
  })

  const resizeHandleProps = useCallback(
    (edge: DrawerResizeEdge) => ({
      onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
        resizeStartRef.current = {
          edge,
          startWidth: sizeRef.current.width,
          startHeight: sizeRef.current.height,
          startPosX: posRef.current.x,
          startPosY: posRef.current.y,
        }
        resizeDrag.onPointerDown(e)
      },
      onPointerMove: resizeDrag.onPointerMove,
      onPointerUp: resizeDrag.onPointerUp,
      onPointerCancel: resizeDrag.onPointerCancel,
      onLostPointerCapture: resizeDrag.onLostPointerCapture,
    }),
    [resizeDrag],
  )

  return createPortal(
    <div
      ref={drawerRef}
      data-testid={testId}
      {...(panelDataAttribute ? { [`data-${panelDataAttribute}`]: '' } : {})}
      onPointerDown={isolateInput ? (event) => event.stopPropagation() : undefined}
      onPointerMove={isolateInput ? (event) => event.stopPropagation() : undefined}
      onPointerUp={isolateInput ? (event) => event.stopPropagation() : undefined}
      onMouseDown={isolateInput ? (event) => event.stopPropagation() : undefined}
      onMouseMove={isolateInput ? (event) => event.stopPropagation() : undefined}
      onMouseUp={isolateInput ? (event) => event.stopPropagation() : undefined}
      onClick={isolateInput ? (event) => event.stopPropagation() : undefined}
      onKeyDown={isolateInput ? (event) => event.stopPropagation() : undefined}
      onWheel={isolateInput ? (event) => event.stopPropagation() : undefined}
      style={{
        ...WORKSPACE_FLOATING_DRAWER_STYLE,
        position: 'absolute',
        top: pos.y,
        left: pos.x,
        width: effectiveWidth,
        height: collapsed ? FLOATING_DRAWER_HEADER_HEIGHT_PX : resizable ? size.height : undefined,
        maxHeight: effectiveMaxHeight,
        display: 'flex',
        flexDirection: 'column',
        padding: 0,
        overflow: 'hidden',
        ...(zIndex != null ? { zIndex } : null),
        ...(opacity != null ? { opacity } : null),
        ...(isolateInput ? { pointerEvents: 'auto' } : null),
      }}
    >
      <div
        {...headerDrag}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '4px 8px',
          background: theme.bg.modalGlassHeader,
          borderBottom: `1px solid ${theme.border.default}`,
          cursor: 'move',
          userSelect: 'none',
          flexShrink: 0,
          touchAction: 'none',
        }}
      >
        <span style={{ fontSize: 10, fontWeight: 700, color: theme.text.secondary, textTransform: 'uppercase' }}>
          {title}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {headerExtra}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              handleClose()
            }}
            style={{
              background: 'transparent',
              border: 'none',
              color: theme.text.muted,
              cursor: 'pointer',
              fontSize: 16,
              lineHeight: 1,
              padding: '0 4px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
            title={closeTitle}
            aria-label={closeTitle}
          >
            ×
          </button>
        </div>
      </div>
      {!collapsed && <div style={{ padding: bodyPadding, overflow: bodyOverflow, flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {children}
      </div>}
      {resizable && !collapsed ? <FloatingDrawerResizeHandles onResizeHandleProps={resizeHandleProps} /> : null}
    </div>,
    portalTarget,
  )
}
