import { useEffect, type RefObject } from 'react'
import type { RawMouseDragState } from './rawMouseDrag'

/** Extra state on the existing camera drag ref, accumulated until a simulation step. */
export interface CharacterPointerState extends RawMouseDragState {
  lookYawDelta?: number
  pointerLocked?: boolean
}

export const CHARACTER_LOOK_SENSITIVITY = 0.003

/** Mouse-right turns toward negative yaw for the engine's -Z forward axis. */
export function addCharacterLook(state: CharacterPointerState, deltaX: number): void {
  if (Number.isFinite(deltaX)) {
    state.lookYawDelta = (state.lookYawDelta ?? 0) - deltaX * CHARACTER_LOOK_SENSITIVITY
  }
}

/** Install capture for one renderer canvas. The owner is checked throughout the lock. */
export function installCharacterPointerInput(
  canvas: HTMLCanvasElement,
  state: CharacterPointerState,
  getOwner: () => string | null,
): () => void {
  const doc = canvas.ownerDocument
  const win = doc.defaultView
  let owner: string | null = null
  let monitor = 0
  let disposed = false
  let mouseClickPending = false

  const clear = (): void => {
    owner = null
    if (state.pointerLocked) state.deltaY = 0
    state.pointerLocked = false
    state.lookYawDelta = 0
    if (monitor && win) win.cancelAnimationFrame(monitor)
    monitor = 0
  }
  const release = (): void => {
    mouseClickPending = false
    if (doc.pointerLockElement === canvas) doc.exitPointerLock?.()
    clear()
  }
  const checkOwner = (): void => {
    monitor = 0
    if (doc.pointerLockElement !== canvas) { clear(); return }
    if (!owner || getOwner() !== owner) { release(); return }
    if (win) monitor = win.requestAnimationFrame(checkOwner)
  }
  const onLockChange = (): void => {
    if (doc.pointerLockElement !== canvas) { clear(); return }
    if (disposed || !owner || getOwner() !== owner) { release(); return }
    state.pointerLocked = true
    if (!monitor && win) monitor = win.requestAnimationFrame(checkOwner)
  }
  // Touch taps can generate compatibility clicks. Only a preceding real mouse
  // pointer-down may initiate capture, which otherwise shows browser UI on touch.
  const onPointerDown = (event: PointerEvent): void => {
    // Touch interaction must remain usable if a mouse previously captured the canvas.
    if (event.pointerType === 'touch' && doc.pointerLockElement === canvas) release()
    mouseClickPending = event.target === canvas && event.pointerType === 'mouse' && event.button === 0
  }
  const onPointerCancel = (): void => { mouseClickPending = false }
  const onClick = (event: MouseEvent): void => {
    const fromMouse = mouseClickPending
    mouseClickPending = false
    if (!fromMouse) return
    if (event.button !== 0 || doc.pointerLockElement || !canvas.requestPointerLock) return
    const next = getOwner()
    if (!next) return
    owner = next
    try {
      // Some browsers return void, others return a promise.
      const request = canvas.requestPointerLock()
      if (request && typeof request.catch === 'function') {
        void request.catch(() => { if (doc.pointerLockElement !== canvas) clear() })
      }
    } catch {
      clear()
    }
  }
  const onMove = (event: MouseEvent): void => {
    if (doc.pointerLockElement !== canvas) return
    if (!owner || getOwner() !== owner) { release(); return }
    addCharacterLook(state, event.movementX)
    if (Number.isFinite(event.movementY)) state.deltaY += event.movementY
  }
  const onError = (): void => { if (doc.pointerLockElement !== canvas) clear() }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') release()
  }
  doc.addEventListener('pointerdown', onPointerDown, true)
  doc.addEventListener('pointercancel', onPointerCancel, true)
  canvas.addEventListener('click', onClick)
  doc.addEventListener('pointerlockchange', onLockChange)
  doc.addEventListener('pointerlockerror', onError)
  doc.addEventListener('mousemove', onMove)
  doc.addEventListener('keydown', onKeyDown)
  win?.addEventListener('blur', release)
  return () => {
    disposed = true
    release()
    doc.removeEventListener('pointerdown', onPointerDown, true)
    doc.removeEventListener('pointercancel', onPointerCancel, true)
    canvas.removeEventListener('click', onClick)
    doc.removeEventListener('pointerlockchange', onLockChange)
    doc.removeEventListener('pointerlockerror', onError)
    doc.removeEventListener('mousemove', onMove)
    doc.removeEventListener('keydown', onKeyDown)
    win?.removeEventListener('blur', release)
  }
}

export function useCharacterPointerInput(
  canvas: HTMLCanvasElement | null,
  dragRef: RefObject<RawMouseDragState | null>,
  getOwner: () => string | null,
): void {
  useEffect(() => {
    if (!canvas || !dragRef.current) return
    return installCharacterPointerInput(canvas, dragRef.current, getOwner)
  }, [canvas, dragRef, getOwner])
}
