import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type MutableRefObject } from 'react'
import type { MobileKeyboardState } from '@/types/transformer'
import type { RennWorld } from '@/types/world'
import {
  getMobileKeyboardLayout, strengthsForStick, setMobileDirection, MOBILE_PAD_SIZE, MOBILE_PAD_TRAVEL,
  MOBILE_CONTROL_SCALE_DEFAULT, clampMobileControlScale, type MobileKeyGroup,
} from '@/input/mobileKeyboard'
import { useTouchInputAvailable } from '@/hooks/useTouchInputAvailable'

const px = (value: number): string => `${Math.round(value * 100) / 100}px`

const PAD_BACKGROUND = 'rgba(24, 33, 48, 0.56)'
const PAD_BACKGROUND_PRESSED = 'rgba(110, 150, 210, 0.8)'

/**
 * Every dimension of the on-screen controls derives from the persisted size factor: pad diameter,
 * glyph size, insets, gaps and the stick travel. Scaling the pads without the travel would leave
 * big pads dead near their rim and small pads saturated before they are fully deflected.
 */
function controlMetrics(scale: number) {
  const factor = clampMobileControlScale(scale)
  // Shrinking must not sink the controls toward the screen edge or the game HUD; growing lifts them.
  const clearance = Math.max(1, factor)
  return {
    factor,
    padSize: MOBILE_PAD_SIZE * factor,
    travel: MOBILE_PAD_TRAVEL * factor,
    glyphFontSize: 10 * factor,
    glyphLineHeight: 12 * factor,
    edgeInset: 3 * factor,
    sideInset: 5 * factor,
    knobSize: MOBILE_PAD_TRAVEL * factor,
    actionSize: 44 * factor,
    actionFontSize: 10 * factor,
    actionGap: 8 * factor,
    actionLift: 10 * factor,
    rowGap: 20 * factor,
    bottomOffset: `max(${px(44 * clearance)}, calc(env(safe-area-inset-bottom) + ${px(32 * clearance)}))`,
  }
}

type MobileControlMetrics = ReturnType<typeof controlMetrics>

function padStyle(size: number): CSSProperties {
  return {
    position: 'relative',
    width: size,
    height: size,
    flexShrink: 0,
    borderRadius: '50%',
    border: '1px solid rgba(220, 232, 255, 0.65)',
    background: PAD_BACKGROUND,
    boxShadow: 'inset 0 0 0 2px rgba(255,255,255,0.08), 0 2px 8px rgba(0,0,0,0.25)',
    color: '#edf3ff',
    touchAction: 'none',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    WebkitTouchCallout: 'none',
    pointerEvents: 'auto',
  }
}

function DirectionPad({ group, keysRef, onActivity, metrics }: {
  group: MobileKeyGroup
  keysRef: MutableRefObject<MobileKeyboardState>
  onActivity: () => void
  metrics: MobileControlMetrics
}) {
  const pointer = useRef<{ id: number; x: number; y: number } | null>(null)
  const [offset, setOffset] = useState({ x: 0, y: 0 })

  const release = () => {
    pointer.current = null
    setMobileDirection(keysRef.current, group, {})
    setOffset({ x: 0, y: 0 })
  }
  useEffect(() => {
    const keys = keysRef.current
    const reset = () => {
      pointer.current = null
      setMobileDirection(keys, group, {})
      setOffset({ x: 0, y: 0 })
    }
    const onVisibility = () => { if (document.hidden) reset() }
    const onPointerEnd = (event: globalThis.PointerEvent) => {
      if (pointer.current?.id === event.pointerId) reset()
    }
    window.addEventListener('blur', reset)
    window.addEventListener('pagehide', reset)
    window.addEventListener('pointerup', onPointerEnd, true)
    window.addEventListener('pointercancel', onPointerEnd, true)
    document.addEventListener('pointerlockchange', reset)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('blur', reset)
      window.removeEventListener('pagehide', reset)
      window.removeEventListener('pointerup', onPointerEnd, true)
      window.removeEventListener('pointercancel', onPointerEnd, true)
      document.removeEventListener('pointerlockchange', reset)
      document.removeEventListener('visibilitychange', onVisibility)
      pointer.current = null
      setMobileDirection(keys, group, {})
    }
  }, [group, keysRef])

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const start = pointer.current
    if (!start || start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    const next = strengthsForStick(group, dx, dy, metrics.travel)
    const strengths = keysRef.current.strengths
    const wasActive = group === 'wasd'
      ? strengths?.w || strengths?.a || strengths?.s || strengths?.d
      : strengths?.arrowUp || strengths?.arrowDown || strengths?.arrowLeft || strengths?.arrowRight
    if (!wasActive && Object.values(next).some(Boolean)) onActivity()
    setMobileDirection(keysRef.current, group, next)
    const scale = Math.min(1, metrics.travel / (Math.hypot(dx, dy) || 1))
    setOffset({ x: dx * scale, y: dy * scale })
  }
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (pointer.current?.id === event.pointerId) release()
  }
  const labels = group === 'wasd' ? ['W', 'A', 'S', 'D'] : ['↑', '←', '↓', '→']
  const positions: CSSProperties[] = [
    { top: metrics.edgeInset, left: '50%', transform: 'translateX(-50%)' },
    { left: metrics.sideInset, top: '50%', transform: 'translateY(-50%)' },
    { bottom: metrics.edgeInset, left: '50%', transform: 'translateX(-50%)' },
    { right: metrics.sideInset, top: '50%', transform: 'translateY(-50%)' },
  ]
  return (
    <div
      data-touch-input-sink=""
      data-testid={`mobile-pad-${group}`}
      role="group"
      aria-label={group === 'wasd' ? 'WASD controls' : 'Arrow key controls'}
      style={padStyle(metrics.padSize)}
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        // A browser UI gesture can swallow the previous pointer's end event.
        // A fresh touch takes over so the pad cannot remain stuck.
        if (pointer.current) release()
        pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* capture may be unavailable */ }
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    >
      {labels.map((label, index) => (
        <span key={label} aria-hidden style={{
          position: 'absolute', ...positions[index], fontSize: metrics.glyphFontSize,
          lineHeight: px(metrics.glyphLineHeight), pointerEvents: 'none',
        }}>{label}</span>
      ))}
      <span aria-hidden style={{
        position: 'absolute', left: '50%', top: '50%', width: metrics.knobSize, height: metrics.knobSize,
        borderRadius: '50%', background: 'rgba(205, 222, 255, 0.72)', pointerEvents: 'none',
        transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
      }} />
    </div>
  )
}

function ActionButton({ action, keysRef, onActivity, onHold, metrics }: {
  action: 'space' | 'shift' | 'interact'
  keysRef: MutableRefObject<MobileKeyboardState>
  onActivity: () => void
  onHold?: (down: boolean) => void
  metrics: MobileControlMetrics
}) {
  const pointer = useRef<number | null>(null)
  const [pressed, setPressed] = useState(false)
  useEffect(() => {
    const keys = keysRef.current
    const reset = () => {
      const held = pointer.current !== null
      pointer.current = null
      if (action !== 'interact') keys[action] = false
      else if (held) onHold?.(false)
      setPressed(false)
    }
    const onVisibility = () => { if (document.hidden) reset() }
    const onPointerEnd = (event: globalThis.PointerEvent) => {
      if (pointer.current === event.pointerId) reset()
    }
    window.addEventListener('blur', reset)
    window.addEventListener('pagehide', reset)
    window.addEventListener('pointerup', onPointerEnd, true)
    window.addEventListener('pointercancel', onPointerEnd, true)
    document.addEventListener('pointerlockchange', reset)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('blur', reset)
      window.removeEventListener('pagehide', reset)
      window.removeEventListener('pointerup', onPointerEnd, true)
      window.removeEventListener('pointercancel', onPointerEnd, true)
      document.removeEventListener('pointerlockchange', reset)
      document.removeEventListener('visibilitychange', onVisibility)
      const held = pointer.current !== null
      pointer.current = null
      if (action !== 'interact') keys[action] = false
      else if (held) onHold?.(false)
    }
  }, [action, keysRef, onHold])
  const end = (event: PointerEvent<HTMLButtonElement>) => {
    if (pointer.current !== event.pointerId) return
    pointer.current = null
    if (action !== 'interact') keysRef.current[action] = false
    else onHold?.(false)
    setPressed(false)
  }
  return (
    <button
      type="button" data-touch-input-sink="" aria-label={action === 'space' ? 'Space' : action === 'shift' ? 'Shift' : 'Interact'}
      aria-pressed={pressed} style={{
        ...padStyle(metrics.actionSize), fontSize: metrics.actionFontSize,
        background: pressed ? PAD_BACKGROUND_PRESSED : PAD_BACKGROUND,
      }}
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (pointer.current !== null && action === 'interact') onHold?.(false)
        pointer.current = event.pointerId
        onActivity()
        if (action !== 'interact') keysRef.current[action] = true
        else onHold?.(true)
        setPressed(true)
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* capture may be unavailable */ }
      }}
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    >{action === 'space' ? 'Space' : action === 'shift' ? 'Shift' : 'Interact'}</button>
  )
}

export function MobileKeyboardControls({ world, avatarId, keysRef, onActivity, onInteract, onCycleAvatar, avatarCount, scale = MOBILE_CONTROL_SCALE_DEFAULT }: {
  world: RennWorld
  avatarId: string | null
  keysRef: MutableRefObject<MobileKeyboardState>
  onActivity: () => void
  onInteract: (down: boolean) => void
  onCycleAvatar: () => void
  avatarCount: number
  /** Control size factor persisted by the scene-tools toolbar; every pad dimension scales with it. */
  scale?: number
}) {
  const touchAvailable = useTouchInputAvailable()
  const layout = useMemo(() => touchAvailable ? getMobileKeyboardLayout(world, avatarId) : null,
    [touchAvailable, world, avatarId])
  const metrics = controlMetrics(scale)
  if (!layout) return null
  const hasActions = layout.space || layout.shift || Boolean(avatarId) || avatarCount > 1
  if (!layout.wasd && !layout.arrows && !hasActions) return null
  return (
    <div
      data-testid="mobile-keyboard-controls"
      data-control-scale={metrics.factor}
      style={{
        position: 'absolute', left: '50%', bottom: metrics.bottomOffset,
        transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: metrics.rowGap,
        pointerEvents: 'none', zIndex: 60,
      }}
    >
      {hasActions && <div style={{
        position: 'absolute', bottom: `calc(100% + ${px(metrics.actionLift)})`, left: '50%', transform: 'translateX(-50%)',
        display: 'flex', gap: metrics.actionGap, pointerEvents: 'none',
      }}>
        {layout.shift && <ActionButton action="shift" keysRef={keysRef} onActivity={onActivity} metrics={metrics} />}
        {layout.space && <ActionButton action="space" keysRef={keysRef} onActivity={onActivity} metrics={metrics} />}
        {avatarId && <ActionButton action="interact" keysRef={keysRef} onActivity={onActivity} onHold={onInteract} metrics={metrics} />}
        {avatarCount > 1 && <button
          type="button" data-touch-input-sink="" aria-label="Next avatar" onClick={onCycleAvatar}
          style={{ ...padStyle(metrics.actionSize), fontSize: metrics.actionFontSize }}
        >Next</button>}
      </div>}
      {layout.wasd && <DirectionPad group="wasd" keysRef={keysRef} onActivity={onActivity} metrics={metrics} />}
      {layout.arrows && <DirectionPad group="arrows" keysRef={keysRef} onActivity={onActivity} metrics={metrics} />}
      {!layout.wasd && !layout.arrows && <span aria-hidden style={{ width: 1, height: 1 }} />}
    </div>
  )
}
