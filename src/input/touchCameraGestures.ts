/**
 * Touch camera gestures for the 3D viewport (Builder edit navigation and free cameras).
 *
 * Touch vocabulary (deliberately matches the MacBook trackpad, where one finger is the
 * cursor and two fingers orbit — mouse and pen pointers are always ignored):
 *
 * - 2-finger drag  → pan: sends screen-space deltas to the camera. The gesture mode
 *   (drag vs pinch) is decided once per two-finger touch and latched.
 * - 2-finger pinch → zoom: feeds pinch pixels into the raw wheel `pinchDelta` accumulator
 *   (the same field trackpad pinch uses); the frame loop maps them through `wheelZoomLog`.
 * - 1-finger drag does nothing (reserved for future touch selection on the canvas).
 * - Pointers starting inside a `[data-touch-input-sink]` element (e.g. the HUD steering
 *   wheel) are not tracked, so a wheel finger never compromises a two-finger camera
 *   gesture — wheel steering and camera gestures work simultaneously. Pointers claimed
 *   via the in-app registry (texture paint strokes, `pointerClaims.ts`) are skipped too —
 *   `hasPointerCapture` is deliberately NOT consulted: the browser gives every touch
 *   pointer implicit capture at pointerdown, so it would reject every canvas finger.
 *
 * Gestures never `setPointerCapture`, so gizmo handles and texture paint keep their own
 * capture.
 */

import { useEffect, useRef, type RefObject } from 'react'
import type { RawMouseDragState } from '@/input/rawMouseDrag'
import { isPointerClaimed } from '@/input/pointerClaims'
import type { RawWheelState } from '@/types/transformer'
import {
  tdBanner,
  tdContainerDown,
  tdRawTouch,
  tdRecognizer,
  tdRecognizerFrame,
  tdPanWrite,
  tdSinkWrite,
  tdWindowPointer,
} from '@/input/touchDiagnostics'

export type TouchCameraGestureKind = 'none' | 'orbit' | 'pinch'

export interface TouchGestureFrame {
  kind: TouchCameraGestureKind
  /** Orbit pixels since the last move event (two-finger drag at full finger speed). */
  orbitX: number
  orbitY: number
  /** Pinch distance change in px since the last move event (positive = fingers apart). */
  pinchPx: number
}

const EMPTY_FRAME: TouchGestureFrame = { kind: 'none', orbitX: 0, orbitY: 0, pinchPx: 0 }

/** Cumulative finger travel (px) before the gesture decides its mode. */
const DECIDE_TRAVEL_PX = 6
/** Finger travel (px) past which one parked finger + axis motion decides pinch. */
const STATIC_ANCHOR_TRAVEL_PX = 30

/**
 * Pure multi-touch recognizer: tracks touch pointers on one surface. One finger is inert
 * (reserved for future touch selection); two fingers form a gesture whose mode — orbit
 * (drag) or zoom (pinch) — is decided once and latched for the gesture's lifetime:
 * - both fingers travelled ≥ DECIDE_TRAVEL_PX: opposed axis motion (relative to the
 *   finger-to-finger axis) = pinch; parallel/lateral = orbit (humans move fingers in
 *   separate pointermove events, so per-event classification would misread drags);
 * - one finger parked and the other ≥ STATIC_TRAVEL_PX along the axis: pinch (the
 *   common one-finger-led, anchor-finger-static pinch).
 * Emits per-move deltas after the decision.
 *
 * After a gesture, lifting one finger leaves the remainder inert until every finger is
 * up — the leftover finger must not jump the camera.
 */
export class TouchCameraGestureRecognizer {
  private pointers = new Map<number, { x: number; y: number }>()
  /** Positions when the current two-finger gesture began (per finger). */
  private twoStart = new Map<number, { x: number; y: number }>()
  private twoStartDist = 0
  /** Applied per move once decided: pinch baseline (px) for delta emission. */
  private pinchDist = 0
  private prevMid = { x: 0, y: 0 }
  private decided: 'orbit' | 'pinch' | null = null
  private inert = false

  pointerDown(id: number, x: number, y: number): TouchCameraGestureKind {
    this.pointers.set(id, { x, y })
    if (this.pointers.size === 2) {
      this.beginTwoGesture()
      return 'pinch'
    }
    if (this.pointers.size > 2) {
      // Third finger corrupts the two-finger geometry: suspend until it lifts.
      this.decided = null
      this.twoStart.clear()
      this.inert = true
    }
    return 'none'
  }

  pointerMove(id: number, x: number, y: number): TouchGestureFrame {
    const p = this.pointers.get(id)
    if (!p) return { ...EMPTY_FRAME }
    const prevMidX = this.prevMid.x
    const prevMidY = this.prevMid.y
    p.x = x
    p.y = y

    if (this.pointers.size !== 2 || this.inert || !this.twoStart.has(id)) {
      const mid = this.pinchMidpoint()
      if (mid) this.prevMid = mid
      return { ...EMPTY_FRAME }
    }

    const { dist, midX, midY } = this.currentTwoGeometry()
    if (!this.decided) this.maybeDecide()

    let frame: TouchGestureFrame
    if (this.decided === 'pinch') {
      const pinchPx = dist - this.pinchDist
      this.pinchDist = dist
      frame = pinchPx === 0 ? { ...EMPTY_FRAME } : { kind: 'pinch', orbitX: 0, orbitY: 0, pinchPx }
    } else if (this.decided === 'orbit') {
      // Midpoint translation: half of each finger's move — doubled back to finger speed.
      frame = { kind: 'orbit', orbitX: (midX - prevMidX) * 2, orbitY: (midY - prevMidY) * 2, pinchPx: 0 }
    } else {
      frame = { ...EMPTY_FRAME }
    }
    this.prevMid = { x: midX, y: midY }
    return frame
  }

  /** Removes the pointer; returns true when the pointer was tracked. */
  pointerEnd(id: number): boolean {
    if (!this.pointers.delete(id)) return false
    this.twoStart.delete(id)
    if (this.pointers.size === 0) {
      this.inert = false
      this.decided = null
    } else if (this.pointers.size === 1) {
      // Leftover finger of an ended gesture: inert until every finger is up.
      this.inert = true
      this.decided = null
    } else if (this.pointers.size === 2) {
      this.beginTwoGesture()
    }
    return true
  }

  /** Midpoint of the two active pinch pointers (null unless exactly two are down). */
  pinchMidpoint(): { x: number; y: number } | null {
    if (this.pointers.size !== 2) return null
    const [a, b] = [...this.pointers.values()]
    if (!a || !b) return null
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }

  private beginTwoGesture(): void {
    const { dist, midX, midY } = this.currentTwoGeometry()
    this.twoStartDist = dist
    this.prevMid = { x: midX, y: midY }
    this.pinchDist = dist
    this.twoStart.clear()
    for (const [pid, pos] of this.pointers) {
      this.twoStart.set(pid, { x: pos.x, y: pos.y })
    }
    this.decided = null
    this.inert = false
  }

  /**
   * Decide orbit vs pinch from cumulative finger displacement since gesture start.
   * Sets the pinch baseline to the gesture-start distance so the decision frame emits
   * the full cumulative delta (real pinches are continuous event streams).
   */
  private maybeDecide(): void {
    const [idA, idB] = [...this.twoStart.keys()]
    if (idA === undefined || idB === undefined) return
    const dA = this.fingerDisplacement(idA)
    const dB = this.fingerDisplacement(idB)
    const travelA = Math.hypot(dA.x, dA.y)
    const travelB = Math.hypot(dB.x, dB.y)

    // Finger-to-finger axis at gesture start (unit; degenerate start → horizontal).
    const [a0, b0] = [this.twoStart.get(idA)!, this.twoStart.get(idB)!]
    const axisLen = Math.hypot(b0.x - a0.x, b0.y - a0.y)
    const ux = axisLen > 1e-6 ? (b0.x - a0.x) / axisLen : 1
    const uy = axisLen > 1e-6 ? (b0.y - a0.y) / axisLen : 0

    if (Math.min(travelA, travelB) >= DECIDE_TRAVEL_PX) {
      // Axis components of both displacements: opposed motion = pinch, else drag.
      const axisA = dA.x * ux + dA.y * uy
      const axisB = dB.x * ux + dB.y * uy
      this.decided = axisA * axisB < 0 ? 'pinch' : 'orbit'
    } else if (Math.max(travelA, travelB) >= STATIC_ANCHOR_TRAVEL_PX) {
      // One finger parked: axis-dominant motion of the other = anchor-finger pinch.
      const moving = travelA >= travelB ? dA : dB
      const axis = moving.x * ux + moving.y * uy
      const perp = Math.sqrt(Math.max(0, (travelA >= travelB ? travelA : travelB) ** 2 - axis * axis))
      this.decided = Math.abs(axis) > perp ? 'pinch' : 'orbit'
    } else {
      return
    }
    this.pinchDist = this.twoStartDist
  }

  private fingerDisplacement(id: number): { x: number; y: number } {
    const start = this.twoStart.get(id)
    const pos = this.pointers.get(id)
    if (!start || !pos) return { x: 0, y: 0 }
    return { x: pos.x - start.x, y: pos.y - start.y }
  }

  private currentTwoGeometry(): { dist: number; midX: number; midY: number } {
    const [a, b] = [...this.pointers.values()]
    if (!a || !b) return { dist: 0, midX: 0, midY: 0 }
    return {
      dist: Math.hypot(a.x - b.x, a.y - b.y),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    }
  }
}

export interface TouchCameraGestureSinks {
  /** Orbit pixel deltas; same ref the middle-mouse drag feeds (consumed per frame by the scene loop). */
  orbitDragRef: RefObject<RawMouseDragState | null>
  /** Pinch pixels accumulate into `pinchDelta` (same field the trackpad pinch uses). */
  wheelRef: RefObject<RawWheelState | null>
  /** Pan the camera in the screen plane. When absent, drag feeds the orbit ref. */
  onPan?: (dx: number, dy: number) => void
  /** When set, gestures are suppressed while this returns true (gizmo drag owns the canvas). */
  isBlocked?: () => boolean
}

/**
 * React hook that installs touch camera gestures on a canvas host.
 * Attach to the same container as `useRawMouseDrag`; drags started outside the
 * host are ignored, moves outside its bounds keep tracking via window listeners.
 */
export function useTouchCameraGestures(
  containerRef: RefObject<HTMLElement | null>,
  sinks: TouchCameraGestureSinks,
): void {
  const sinksRef = useRef(sinks)
  sinksRef.current = sinks

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const recognizer = new TouchCameraGestureRecognizer()

    // [touch] diagnostics — see touchDiagnostics.ts. Device-failure triage: what the
    // browser delivered, what the recognizer decided, what reached the camera sinks.
    tdBanner(container, 'scene')
    const onDiagWindowDown = (e: PointerEvent): void => tdWindowPointer('down', e)
    const onDiagWindowMove = (e: PointerEvent): void => tdWindowPointer('move', e)
    const onDiagWindowCancel = (e: PointerEvent): void => tdWindowPointer('cancel', e)
    window.addEventListener('pointerdown', onDiagWindowDown, true)
    window.addEventListener('pointermove', onDiagWindowMove, true)
    window.addEventListener('pointercancel', onDiagWindowCancel, true)
    const onDiagRawTouchStart = (e: TouchEvent): void => tdRawTouch('touchstart', e)
    const onDiagRawTouchMove = (e: TouchEvent): void => tdRawTouch('touchmove', e)
    container.addEventListener('touchstart', onDiagRawTouchStart, { passive: true })
    container.addEventListener('touchmove', onDiagRawTouchMove, { passive: true })

    /** True when another surface (gizmo handle, texture paint) already owns this pointer. */
    const pointerIsClaimed = (e: PointerEvent): boolean => isPointerClaimed(e.pointerId)

    let gestureFrames = 0
    let lastFrameKind: 'none' | 'orbit' | 'pinch' = 'none'

    const applyFrame = (frame: TouchGestureFrame): void => {
      const current = sinksRef.current
      if (current.isBlocked?.()) return
      if (lastFrameKind !== frame.kind && frame.kind !== 'none') {
        lastFrameKind = frame.kind
        tdRecognizer('decided', { kind: frame.kind })
      }
      if (frame.kind === 'none') return
      gestureFrames++
      tdRecognizerFrame(frame)
      if (frame.kind === 'orbit' && (current.onPan || current.orbitDragRef.current)) {
        if (current.onPan) {
          current.onPan(frame.orbitX / 2, frame.orbitY / 2)
          tdPanWrite(frame.orbitX / 2, frame.orbitY / 2)
        }
        else if (current.orbitDragRef.current) {
          current.orbitDragRef.current.deltaX += frame.orbitX
          current.orbitDragRef.current.deltaY += frame.orbitY
          tdSinkWrite('orbit', frame.orbitX, frame.orbitY, true)
        }
      } else if (frame.kind === 'pinch' && current.wheelRef.current) {
        // Spreading fingers zooms in; positive wheel delta zooms out.
        current.wheelRef.current.pinchDelta -= frame.pinchPx
        tdSinkWrite('pinch', frame.pinchPx, 0, true)
      } else {
        tdSinkWrite(frame.kind, 0, 0, false)
      }
    }

    const onPointerDown = (e: PointerEvent): void => {
      if (e.pointerType !== 'touch') return
      let skip: string | null = null
      if (pointerIsClaimed(e)) {
        skip = 'pointer-claimed (paint stroke)'
      } else {
        const { target } = e
        if (target instanceof Element && target.closest('[data-touch-input-sink]')) {
          skip = 'touch-input-sink (wheel strip)'
        }
      }
      tdContainerDown(e, skip)
      if (skip) return
      if (recognizer.pointerDown(e.pointerId, e.clientX, e.clientY) === 'pinch') {
        gestureFrames = 0
        lastFrameKind = 'none'
        tdRecognizer('twoDown')
      }
    }

    const onPointerMove = (e: PointerEvent): void => {
      if (e.pointerType !== 'touch') return
      applyFrame(recognizer.pointerMove(e.pointerId, e.clientX, e.clientY))
    }

    const onPointerEnd = (e: PointerEvent, cancelled: boolean): void => {
      if (e.pointerType !== 'touch') return
      const tracked = recognizer.pointerEnd(e.pointerId)
      if (cancelled) {
        tdRecognizer('cancel')
      } else if (tracked && gestureFrames > 0) {
        tdRecognizer('end', { frames: gestureFrames })
      }
    }

    const onPointerUp = (e: PointerEvent): void => onPointerEnd(e, false)
    const onPointerCancel = (e: PointerEvent): void => onPointerEnd(e, true)

    // pointerdown on the canvas host; move/up/cancel on window so fast drags don't escape.
    container.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)

    // Belt and braces for iOS Safari: browsers may still take over a canvas touch as a page
    // gesture (and pointercancel it) when some ancestor re-enables panning. A non-passive
    // `touchmove` preventDefault on the container kills that take-over in every version.
    // Only `touchmove` is touched — `touchstart` preventDefault would kill the tap-to-select
    // click, and nothing inside the scene container needs native panning.
    const onContainerTouchMove = (e: TouchEvent): void => {
      e.preventDefault()
    }
    container.addEventListener('touchmove', onContainerTouchMove, { passive: false })

    // Safari additionally fires non-standard `gesture*` events for two-finger pinches (page
    // zoom) and some iOS versions take the gesture over even with `touchmove` prevented;
    // cancelling them keeps the pinch ours (no-ops in Chromium/Firefox).
    const onContainerGestureEvent = (e: Event): void => {
      e.preventDefault()
    }
    container.addEventListener('gesturestart', onContainerGestureEvent)
    container.addEventListener('gesturechange', onContainerGestureEvent)

    return () => {
      container.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      container.removeEventListener('touchmove', onContainerTouchMove)
      container.removeEventListener('gesturestart', onContainerGestureEvent)
      container.removeEventListener('gesturechange', onContainerGestureEvent)
      window.removeEventListener('pointerdown', onDiagWindowDown, true)
      window.removeEventListener('pointermove', onDiagWindowMove, true)
      window.removeEventListener('pointercancel', onDiagWindowCancel, true)
      container.removeEventListener('touchstart', onDiagRawTouchStart)
      container.removeEventListener('touchmove', onDiagRawTouchMove)
    }
  }, [containerRef])
}
