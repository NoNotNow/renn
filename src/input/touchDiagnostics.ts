/**
 * [touch] console diagnostics for the touch drive/camera pipeline (phones + touchscreen
 * laptops). Troubleshooting aid for device-only failures: every sensor call is one
 * `[touch]`-prefixed `console.log` line, and the cumulative counters live on
 * `window.__rennTouchDiag` so a single `console.log(window.__rennTouchDiag)` on any device
 * shows what the session saw.
 *
 * Instrumented chain (in event order):
 *   1. window capture pointer events (any target) — proves the browser delivers touch
 *      pointers at all and shows pointerType (some touchscreen laptops report `pen`).
 *   2. scene container pointerdown + skip reasons (blocked / claimed / touch-sink / type).
 *   3. raw touch events on the container (touchstart/touchmove) vs pointer events —
 *      separates "engine lacks pointer events" from "recognizer skips them".
 *   4. recognizer landmarks: two-finger start, gesture decision (orbit/pinch), per-move
 *      emission totals, pointercancel.
 *   5. sink writes: orbit pixels into the mouse-drag ref, pinch pixels into the wheel ref.
 *   6. frame loop consumption: gating flags (edit nav / control / mode / gizmo drag) and
 *      the orbit/zoom values actually passed to the camera controller.
 *   7. wheel strip (touch drive) pointer events + axes.
 *
 * All helpers are no-throw; logging never changes behaviour.
 */

const PREFIX = '[touch]'
const LINE_THROTTLE_MS = 150

/** Sparse per-line throttle + counters shared across sensors; exposed on window. */
interface TouchDiagState {
  build: string
  userAgent: string
  maxTouchPoints: number
  viewport: string
  windowPointerDown: number
  windowPointerMove: number
  windowPointerCancel: number
  containerPointerDown: number
  containerRawTouchStart: number
  containerRawTouchMove: number
  recognizerTwoDown: number
  recognizerDecided: number
  recognizerFrames: number
  recognizerCancel: number
  orbitPxWritten: number
  pinchPxWritten: number
  stripDown: number
  stripMove: number
  stripCancel: number
  loopLogs: number
  /** Sink pixels written since the last loop log — the loop reports what it actually consumed. */
  pendingOrbitPx: number
  pendingPinchPx: number
  log(key: string, ms: number): boolean
}

declare global {
  interface Window {
    __rennTouchDiag?: TouchDiagState
  }
}

const thottleLast = new Map<string, number>()

function ensureState(): TouchDiagState {
  if (typeof window === 'undefined') return nullState()
  if (!window.__rennTouchDiag) {
    window.__rennTouchDiag = {
      build: typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : '?',
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '?',
      maxTouchPoints: typeof navigator !== 'undefined' ? navigator.maxTouchPoints : -1,
      viewport:
        typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}` : '?',
      windowPointerDown: 0,
      windowPointerMove: 0,
      windowPointerCancel: 0,
      containerPointerDown: 0,
      containerRawTouchStart: 0,
      containerRawTouchMove: 0,
      recognizerTwoDown: 0,
      recognizerDecided: 0,
      recognizerFrames: 0,
      recognizerCancel: 0,
      orbitPxWritten: 0,
      pinchPxWritten: 0,
      stripDown: 0,
      stripMove: 0,
      stripCancel: 0,
      loopLogs: 0,
      pendingOrbitPx: 0,
      pendingPinchPx: 0,
      log(key: string, ms: number): boolean {
        const last = thottleLast.get(key) ?? -Infinity
        const t = Date.now()
        if (t - last < ms) return false
        this.loopLogs += key === 'loop' ? 1 : 0
        thottleLast.set(key, t)
        return true
      },
    }
  }
  return window.__rennTouchDiag
}

function nullState(): TouchDiagState {
  return { log: () => false } as unknown as TouchDiagState
}

function tds(): TouchDiagState {
  try {
    return ensureState()
  } catch {
    return nullState()
  }
}

function out(...args: unknown[]): void {
  try {
    console.log(PREFIX, ...args)
  } catch {
    /* logging must never throw */
  }
}

function describeEl(el: EventTarget | null): string {
  if (!(el instanceof Element)) return String(el)
  let bit = el.tagName.toLowerCase()
  if (el.id) bit += `#${el.id}`
  if (el.hasAttribute('data-touch-input-sink')) bit += '[sink]'
  if (el.hasAttribute('data-builder-scene-canvas-host')) bit += '[scene-host]'
  return bit
}

/** Mount banner: one per scene container — device facts + what the recognizer attached to. */
export function tdBanner(container: HTMLElement, surface: string): void {
  const s = tds()
  try {
    const r = container.getBoundingClientRect()
    out(
      `diag ready surface=${surface} build=${s.build} maxTouchPoints=${s.maxTouchPoints} viewport=${s.viewport} container=${Math.round(r.width)}x${Math.round(r.height)} ua="${s.userAgent}"`,
    )
  } catch {
    /* ignore */
  }
}

/** Window capture-phase touch pointer events — the "does the browser deliver at all" sensor. */
export function tdWindowPointer(phase: 'down' | 'move' | 'cancel', e: PointerEvent): void {
  if (e.pointerType !== 'touch') return
  const s = tds()
  if (phase === 'down') s.windowPointerDown++
  else if (phase === 'move') s.windowPointerMove++
  else s.windowPointerCancel++
  if (phase === 'move') {
    if (s.log(`winmove:${e.pointerId}`, 500)) out(`win move pid=${e.pointerId} at ${Math.round(e.clientX)},${Math.round(e.clientY)} (total=${s.windowPointerMove})`)
    return
  }
  out(`win ${phase} pid=${e.pointerId} type=${e.pointerType} target=${describeEl(e.target)} at ${Math.round(e.clientX)},${Math.round(e.clientY)}`)
}

/** Raw touch events on the scene container (compare with pointer events delivery). */
export function tdRawTouch(kind: 'touchstart' | 'touchmove', e: TouchEvent): void {
  const s = tds()
  if (kind === 'touchstart') s.containerRawTouchStart++
  else s.containerRawTouchMove++
  if (s.log(`raw:${kind}`, 500)) {
    out(`raw ${kind} touches=${e.touches.length} target=${describeEl(e.target)} (start=${s.containerRawTouchStart} move=${s.containerRawTouchMove})`)
  }
}

/** Scene-container pointerdown with its skip reason (if any). */
export function tdContainerDown(e: PointerEvent, skip: string | null): void {
  const s = tds()
  s.containerPointerDown++
  out(
    `container down pid=${e.pointerId} type=${e.pointerType} target=${describeEl(e.target)}${skip ? ` SKIPPED (${skip})` : ' → recognizer'}`,
  )
}

/** Recognizer landmarks. */
export function tdRecognizer(
  event: 'twoDown' | 'decided' | 'cancel' | 'end',
  detail?: { kind?: string; frames?: number; orbitPx?: number; pinchPx?: number; pointers?: number },
): void {
  const s = tds()
  switch (event) {
    case 'twoDown':
      s.recognizerTwoDown++
      out('recognizer: two pointers down — gesture armed')
      break
    case 'decided':
      s.recognizerDecided++
      out(`recognizer: decided ${detail?.kind}`)
      break
    case 'cancel':
      s.recognizerCancel++
      out('recognizer: POINTERCANCEL — browser took the gesture over')
      break
    case 'end':
      out(
        `recognizer: gesture end (pointers=${detail?.pointers}) frames=${detail?.frames} orbitPx=${detail?.orbitPx} pinchPx=${detail?.pinchPx}`,
      )
      break
  }
}

/** Per-move emission count (not per-move logs — counters plus an occasional line). */
export function tdRecognizerFrame(frame: { kind: string; orbitX: number; orbitY: number; pinchPx: number }): void {
  const s = tds()
  s.recognizerFrames++
  if (frame.kind === 'none') return
  if (s.log(`frame:${frame.kind}`, 500)) {
    out(`emitting kind=${frame.kind} orbit=${Math.round(frame.orbitX)},${Math.round(frame.orbitY)} pinchPx=${Math.round(frame.pinchPx)} (frames=${s.recognizerFrames})`)
  }
}

/** Sink writes: what the gesture gave to the camera drag/wheel refs. */
export function tdPanWrite(dx: number, dy: number): void {
  const s = tds()
  if (s.log('sink:pan', 500)) out(`sink pan += ${Math.round(dx)},${Math.round(dy)} refs=present`)
}

export function tdSinkWrite(kind: 'orbit' | 'pinch', dxOrPx: number, dy: number, sinksPresent: boolean): void {
  const s = tds()
  if (kind === 'orbit') {
    s.orbitPxWritten += Math.abs(dxOrPx) + Math.abs(dy)
    s.pendingOrbitPx += Math.abs(dxOrPx) + Math.abs(dy)
  } else {
    s.pinchPxWritten += Math.abs(dxOrPx)
    s.pendingPinchPx += Math.abs(dxOrPx)
  }
  if (s.log(`sink:${kind}`, 500)) {
    out(
      `sink ${kind} += ${Math.round(dxOrPx)}${kind === 'orbit' ? `,${Math.round(dy)}` : ''} refs=${sinksPresent ? 'present' : 'MISSING'} (orbitTotal=${Math.round(s.orbitPxWritten)} pinchTotal=${Math.round(s.pinchPxWritten)})`,
    )
  }
}

/**
 * Frame-loop consumption: gating flags + the values actually applied to the camera.
 * Compares them against the sink pixels written since the last loop log, so the
 * "frames were emitted but the loop discarded them" case prints INPUT WRITTEN BUT DISCARDED.
 */
export function tdLoop(detail: {
  editNav: boolean
  control: string
  mode: string
  followWheelOrbit: boolean
  gizmoDrag: boolean
  appliedOrbitDx: number
  appliedOrbitDy: number
  appliedZoomLog: number
}): void {
  const s = tds()
  const active =
    detail.appliedOrbitDx !== 0 ||
    detail.appliedOrbitDy !== 0 ||
    detail.appliedZoomLog !== 0 ||
    s.pendingOrbitPx > 0 ||
    s.pendingPinchPx > 0
  if (!active) return
  // Pending pixels accumulate across the throttle window; they are only consumed when a
  // log line actually prints, so "writtenSinceLastLog" covers everything since the last print.
  if (!s.log('loop', LINE_THROTTLE_MS)) return
  const pendingOrbitPx = s.pendingOrbitPx
  const pendingPinchPx = s.pendingPinchPx
  s.pendingOrbitPx = 0
  s.pendingPinchPx = 0
  const discarded =
    (pendingPinchPx > 0 && detail.appliedZoomLog === 0) ||
    (pendingOrbitPx > 0 && detail.appliedOrbitDx === 0 && detail.appliedOrbitDy === 0)
  out(
    `loop consume orbit=${Math.round(detail.appliedOrbitDx)},${Math.round(detail.appliedOrbitDy)} zoomLog=${detail.appliedZoomLog.toFixed(3)} writtenSinceLastLog orbit=${Math.round(pendingOrbitPx)} pinch=${Math.round(pendingPinchPx)} | editNav=${detail.editNav} control=${detail.control} mode=${detail.mode} followWheel=${detail.followWheelOrbit} gizmo=${detail.gizmoDrag}${discarded ? ' ✱ INPUT WRITTEN BUT DISCARDED' : ''}`,
  )
}

/** Wheel strip (touch drive) sensor. */
export function tdStrip(
  event: 'down' | 'firstMove' | 'axes' | 'up' | 'cancel' | 'lostCapture',
  detail?: { pid?: number; type?: string; capture?: boolean; steer?: number; drive?: number; moves?: number },
): void {
  const s = tds()
  switch (event) {
    case 'down':
      s.stripDown++
      out(`strip down pid=${detail?.pid} type=${detail?.type} capture=${detail?.capture}`)
      break
    case 'firstMove':
      out('strip move stream started')
      break
    case 'axes':
      s.stripMove++
      if (s.log('stripaxes', 500)) {
        out(`strip axes steer=${detail?.steer?.toFixed(3)} drive=${detail?.drive?.toFixed(3)} (moves=${s.stripMove})`)
      }
      break
    case 'up':
      out(`strip up (moves=${s.stripMove}) — axes reset`)
      break
    case 'cancel':
      s.stripCancel++
      out('strip POINTERCANCEL — browser took the strip finger over')
      break
    case 'lostCapture':
      out('strip lostpointercapture — axes reset')
      break
  }
}
