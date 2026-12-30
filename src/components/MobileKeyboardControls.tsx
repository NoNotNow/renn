import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type MutableRefObject } from 'react'
import type { MobileKeyboardState } from '@/types/transformer'
import type { RennWorld } from '@/types/world'
import {
  getMobileKeyboardLayout, strengthsForStick, setMobileDirection, MOBILE_PAD_TRAVEL, type MobileKeyGroup,
} from '@/input/mobileKeyboard'

const padStyle: CSSProperties = {
  position: 'relative',
  width: 64,
  height: 64,
  flexShrink: 0,
  borderRadius: '50%',
  border: '1px solid rgba(220, 232, 255, 0.65)',
  background: 'rgba(24, 33, 48, 0.56)',
  boxShadow: 'inset 0 0 0 2px rgba(255,255,255,0.08), 0 2px 8px rgba(0,0,0,0.25)',
  color: '#edf3ff',
  touchAction: 'none',
  userSelect: 'none',
  WebkitUserSelect: 'none',
  WebkitTouchCallout: 'none',
  pointerEvents: 'auto',
}

function hasTouchInput(): boolean {
  return typeof window !== 'undefined' && (
    navigator.maxTouchPoints > 0 ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(any-pointer: coarse)').matches)
  )
}

function useTouchInputAvailable(): boolean {
  const [available, setAvailable] = useState(hasTouchInput)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(any-pointer: coarse)')
    const update = () => setAvailable(hasTouchInput())
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return available
}

function DirectionPad({ group, keysRef, onActivity }: {
  group: MobileKeyGroup
  keysRef: MutableRefObject<MobileKeyboardState>
  onActivity: () => void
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
    const next = strengthsForStick(group, dx, dy)
    const strengths = keysRef.current.strengths
    const wasActive = group === 'wasd'
      ? strengths?.w || strengths?.a || strengths?.s || strengths?.d
      : strengths?.arrowUp || strengths?.arrowDown || strengths?.arrowLeft || strengths?.arrowRight
    if (!wasActive && Object.values(next).some(Boolean)) onActivity()
    setMobileDirection(keysRef.current, group, next)
    const scale = Math.min(1, MOBILE_PAD_TRAVEL / (Math.hypot(dx, dy) || 1))
    setOffset({ x: dx * scale, y: dy * scale })
  }
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (pointer.current?.id === event.pointerId) release()
  }
  const labels = group === 'wasd' ? ['W', 'A', 'S', 'D'] : ['↑', '←', '↓', '→']
  const positions: CSSProperties[] = [
    { top: 3, left: '50%', transform: 'translateX(-50%)' },
    { left: 5, top: '50%', transform: 'translateY(-50%)' },
    { bottom: 3, left: '50%', transform: 'translateX(-50%)' },
    { right: 5, top: '50%', transform: 'translateY(-50%)' },
  ]
  return (
    <div
      data-touch-input-sink=""
      data-testid={`mobile-pad-${group}`}
      role="group"
      aria-label={group === 'wasd' ? 'WASD controls' : 'Arrow key controls'}
      style={padStyle}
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
        <span key={label} aria-hidden style={{ position: 'absolute', ...positions[index], fontSize: 10, lineHeight: '12px', pointerEvents: 'none' }}>{label}</span>
      ))}
      <span aria-hidden style={{
        position: 'absolute', left: '50%', top: '50%', width: 19, height: 19,
        borderRadius: '50%', background: 'rgba(205, 222, 255, 0.72)', pointerEvents: 'none',
        transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
      }} />
    </div>
  )
}

function ActionButton({ action, keysRef, onActivity, onHold }: {
  action: 'space' | 'shift' | 'interact'
  keysRef: MutableRefObject<MobileKeyboardState>
  onActivity: () => void
  onHold?: (down: boolean) => void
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
      aria-pressed={pressed} style={{ ...padStyle, width: 44, height: 44, fontSize: 10, background: pressed ? 'rgba(110, 150, 210, 0.8)' : padStyle.background }}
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

export function MobileKeyboardControls({ world, avatarId, keysRef, onActivity, onInteract, onCycleAvatar, avatarCount }: {
  world: RennWorld
  avatarId: string | null
  keysRef: MutableRefObject<MobileKeyboardState>
  onActivity: () => void
  onInteract: (down: boolean) => void
  onCycleAvatar: () => void
  avatarCount: number
}) {
  const touchAvailable = useTouchInputAvailable()
  const layout = useMemo(() => touchAvailable ? getMobileKeyboardLayout(world, avatarId) : null,
    [touchAvailable, world, avatarId])
  if (!layout) return null
  const hasActions = layout.space || layout.shift || Boolean(avatarId) || avatarCount > 1
  if (!layout.wasd && !layout.arrows && !hasActions) return null
  return (
    <div
      data-testid="mobile-keyboard-controls"
      style={{
        position: 'absolute', left: '50%', bottom: 'max(44px, calc(env(safe-area-inset-bottom) + 32px))',
        transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 20,
        pointerEvents: 'none', zIndex: 60,
      }}
    >
      {hasActions && <div style={{
        position: 'absolute', bottom: 'calc(100% + 10px)', left: '50%', transform: 'translateX(-50%)',
        display: 'flex', gap: 8, pointerEvents: 'none',
      }}>
        {layout.shift && <ActionButton action="shift" keysRef={keysRef} onActivity={onActivity} />}
        {layout.space && <ActionButton action="space" keysRef={keysRef} onActivity={onActivity} />}
        {avatarId && <ActionButton action="interact" keysRef={keysRef} onActivity={onActivity} onHold={onInteract} />}
        {avatarCount > 1 && <button
          type="button" data-touch-input-sink="" aria-label="Next avatar" onClick={onCycleAvatar}
          style={{ ...padStyle, width: 44, height: 44, fontSize: 10 }}
        >Next</button>}
      </div>}
      {layout.wasd && <DirectionPad group="wasd" keysRef={keysRef} onActivity={onActivity} />}
      {layout.arrows && <DirectionPad group="arrows" keysRef={keysRef} onActivity={onActivity} />}
      {!layout.wasd && !layout.arrows && <span aria-hidden style={{ width: 1, height: 1 }} />}
    </div>
  )
}
