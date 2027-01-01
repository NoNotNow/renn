import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type MutableRefObject } from 'react'
import type { MobileKeyboardState } from '@/types/transformer'
import type { RennWorld } from '@/types/world'
import {
  getMobileKeyboardLayout, strengthsForStick, setMobileDirection, MOBILE_PAD_SIZE, MOBILE_PAD_TRAVEL,
  MOBILE_CONTROL_SCALE_DEFAULT, MOBILE_PAD_KNOB_SIZE, WASD_KEYS, ARROW_KEYS, clampMobileControlScale,
  type MobileKeyGroup, type DirectionalKey,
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
    knobSize: MOBILE_PAD_KNOB_SIZE * factor,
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
  const stick = useRef<{ id: number; x: number; y: number } | null>(null)
  const held = useRef(new Map<number, DirectionalKey>())
  const analog = useRef<ReturnType<typeof strengthsForStick>>({})
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [, updateHeld] = useState(0)

  const publish = () => {
    const keys = keysRef.current
    setMobileDirection(keys, group, analog.current)
    for (const key of held.current.values()) {
      // A glyph is a digital key, even while the stick is also held.
      keys[key] = true
      if (keys.strengths) delete keys.strengths[key]
    }
    if (keys.strengths && !Object.keys(keys.strengths).length) delete keys.strengths
    updateHeld((n) => n + 1)
  }
  const endPointer = (id: number) => {
    let changed = held.current.delete(id)
    if (stick.current?.id === id) {
      stick.current = null
      analog.current = {}
      setOffset({ x: 0, y: 0 })
      changed = true
    }
    if (changed) publish()
  }
  useEffect(() => {
    const keys = keysRef.current
    const reset = () => {
      stick.current = null
      held.current.clear()
      analog.current = {}
      setMobileDirection(keys, group, {})
      setOffset({ x: 0, y: 0 })
      updateHeld((n) => n + 1)
    }
    const onVisibility = () => { if (document.hidden) reset() }
    const onPointerEnd = (event: globalThis.PointerEvent) => endPointer(event.pointerId)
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
      stick.current = null
      held.current.clear()
      analog.current = {}
      setMobileDirection(keys, group, {})
    }
  }, [group, keysRef])

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const start = stick.current
    if (!start || start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    const next = strengthsForStick(group, dx, dy, metrics.travel)
    if (!Object.values(analog.current).some(Boolean) && Object.values(next).some(Boolean)) onActivity()
    analog.current = next
    publish()
    const scale = Math.min(1, metrics.travel / (Math.hypot(dx, dy) || 1))
    setOffset({ x: dx * scale, y: dy * scale })
  }
  const labels = group === 'wasd' ? ['W', 'A', 'S', 'D'] : ['↑', '←', '↓', '→']
  const keys = group === 'wasd' ? WASD_KEYS : ARROW_KEYS
  const names = group === 'wasd' ? labels : ['Arrow Up', 'Arrow Left', 'Arrow Down', 'Arrow Right']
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
        const glyph = (event.target as Element).closest<HTMLElement>('[data-direction-key]')
        // Touch browsers may retarget a center tap to a nearby button. Use the
        // actual contact position so the center remains available for dragging.
        const bounds = glyph?.getBoundingClientRect()
        const onGlyph = bounds && event.clientX >= bounds.left && event.clientX <= bounds.right
          && event.clientY >= bounds.top && event.clientY <= bounds.bottom
        const key = onGlyph ? glyph?.dataset.directionKey as DirectionalKey | undefined : undefined
        if (key) {
          held.current.set(event.pointerId, key)
          onActivity()
          publish()
        } else {
          // A fresh stick touch replaces a gesture whose end was swallowed.
          if (stick.current) endPointer(stick.current.id)
          stick.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
        }
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* capture may be unavailable */ }
      }}
      onPointerMove={move}
      onPointerUp={(event) => endPointer(event.pointerId)}
      onPointerCancel={(event) => endPointer(event.pointerId)}
      onLostPointerCapture={(event) => endPointer(event.pointerId)}
    >
      {labels.map((label, index) => (
        <button key={label} type="button" data-direction-key={keys[index]} aria-label={names[index]}
          aria-pressed={Array.from(held.current.values()).includes(keys[index]!)}
          style={{
            position: 'absolute', ...positions[index], width: 18 * metrics.factor, height: 16 * metrics.factor,
            padding: 0, border: 0, borderRadius: 4, color: 'inherit',
            background: Array.from(held.current.values()).includes(keys[index]!) ? PAD_BACKGROUND_PRESSED : 'transparent',
            fontSize: metrics.glyphFontSize, lineHeight: px(metrics.glyphLineHeight),
            touchAction: 'none', userSelect: 'none',
          }}>{label}</button>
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
