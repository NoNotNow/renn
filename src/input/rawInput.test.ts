import type { RefObject } from 'react'
import { describe, expect, test } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import {
  useRawKeyboardInput,
  useRawWheelInput,
  getRawInputSnapshot,
  elementIsInEditableSurface,
  isKeyboardEventInEditableContext,
} from './rawInput'
import type { RawKeyboardState, RawWheelState } from '@/types/transformer'

describe('useRawKeyboardInput', () => {
  test('initial state is all false', () => {
    const { result } = renderHook(() => useRawKeyboardInput())
    expect(result.current.current!).toEqual({
      w: false,
      a: false,
      s: false,
      d: false,
      space: false,
      shift: false,
      arrowUp: false,
      arrowDown: false,
      arrowLeft: false,
      arrowRight: false,
    })
  })

  test('tracks arrow keys from keydown and keyup, cleared on blur', () => {
    const { result } = renderHook(() => useRawKeyboardInput())

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft' }))
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp' }))
    })

    expect(result.current.current!.arrowLeft).toBe(true)
    expect(result.current.current!.arrowUp).toBe(true)
    expect(result.current.current!.arrowDown).toBe(false)

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowLeft' }))
    })
    expect(result.current.current!.arrowLeft).toBe(false)
    expect(result.current.current!.arrowUp).toBe(true)

    act(() => {
      window.dispatchEvent(new Event('blur'))
    })
    expect(result.current.current!.arrowUp).toBe(false)
  })

  test('keydown updates state', () => {
    const { result } = renderHook(() => useRawKeyboardInput())

    act(() => {
      const event = new KeyboardEvent('keydown', { code: 'KeyW' })
      window.dispatchEvent(event)
    })

    expect(result.current.current!.w).toBe(true)
  })

  test('keydown ignores keys while textarea is focused', () => {
    const { result } = renderHook(() => useRawKeyboardInput())
    const ta = document.createElement('textarea')
    document.body.appendChild(ta)
    ta.focus()

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }))
    })

    expect(result.current.current!.w).toBe(false)
    document.body.removeChild(ta)
  })

  test('keyup resets state', () => {
    const { result } = renderHook(() => useRawKeyboardInput())

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }))
    })
    expect(result.current.current!.w).toBe(true)

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }))
    })
    expect(result.current.current!.w).toBe(false)
  })

  test('focus in the tester or an editable field releases held keys and blocks new game input', () => {
    const { result } = renderHook(() => useRawKeyboardInput())
    const panel = document.createElement('div')
    panel.setAttribute('data-game-tester-panel', '')
    const button = document.createElement('button')
    panel.appendChild(button)
    const input = document.createElement('textarea')
    document.body.append(panel, input)
    try {
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' })) })
      expect(result.current.current!.w).toBe(true)
      act(() => button.focus())
      expect(result.current.current!.w).toBe(false)
      act(() => { button.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', bubbles: true })) })
      expect(result.current.current!.a).toBe(false)
      act(() => {
        document.body.focus()
        button.blur()
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS' }))
      })
      expect(result.current.current!.s).toBe(true)
      act(() => input.focus())
      expect(result.current.current!.s).toBe(false)
    } finally {
      panel.remove()
      input.remove()
    }
  })

  test('keyup clears held keys even when the event originates in an editable field', () => {
    const { result } = renderHook(() => useRawKeyboardInput())
    const input = document.createElement('input')
    document.body.appendChild(input)
    try {
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' })) })
      expect(result.current.current!.w).toBe(true)
      act(() => { input.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true })) })
      expect(result.current.current!.w).toBe(false)
    } finally {
      input.remove()
    }
  })

  test('blur resets all keys', () => {
    const { result } = renderHook(() => useRawKeyboardInput())

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }))
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' }))
    })

    expect(result.current.current!.w).toBe(true)
    expect(result.current.current!.a).toBe(true)

    act(() => {
      window.dispatchEvent(new Event('blur'))
    })

    expect(result.current.current!.w).toBe(false)
    expect(result.current.current!.a).toBe(false)
  })
})

describe('elementIsInEditableSurface', () => {
  test('detects textarea', () => {
    const el = document.createElement('textarea')
    expect(elementIsInEditableSurface(el)).toBe(true)
  })

  test('detects descendants of monaco-editor', () => {
    const root = document.createElement('div')
    root.className = 'monaco-editor'
    const inner = document.createElement('div')
    root.appendChild(inner)
    expect(elementIsInEditableSurface(inner)).toBe(true)
  })
})

describe('isKeyboardEventInEditableContext', () => {
  test('is true when a text input is focused', () => {
    const input = document.createElement('input')
    input.type = 'text'
    document.body.appendChild(input)
    input.focus()
    const e = new KeyboardEvent('keydown', { code: 'KeyA', bubbles: true })
    expect(isKeyboardEventInEditableContext(e)).toBe(true)
    document.body.removeChild(input)
  })
})

describe('useRawWheelInput', () => {
  test('initial state is zero', () => {
    const { result } = renderHook(() => useRawWheelInput())
    expect(result.current.current!).toEqual({
      deltaX: 0,
      deltaY: 0,
      pinchDelta: 0,
      mouseWheelDelta: 0,
    })
  })

  test('wheel event accumulates deltas', () => {
    const { result } = renderHook(() => useRawWheelInput())

    act(() => {
      const event = new WheelEvent('wheel', { deltaX: 10, deltaY: -5, bubbles: true })
      document.dispatchEvent(event)
    })

    expect(result.current.current!.deltaX).toBe(10)
    expect(result.current.current!.deltaY).toBe(-5)
  })

  test('multiple wheel events accumulate', () => {
    const { result } = renderHook(() => useRawWheelInput())

    act(() => {
      document.dispatchEvent(new WheelEvent('wheel', { deltaX: 5, deltaY: 3, bubbles: true }))
      document.dispatchEvent(new WheelEvent('wheel', { deltaX: 2, deltaY: -1, bubbles: true }))
    })

    expect(result.current.current!.deltaX).toBe(7)
    expect(result.current.current!.deltaY).toBe(2)
  })

  test('ctrl+wheel accumulates pinchDelta and not deltaX/deltaY', () => {
    const { result } = renderHook(() => useRawWheelInput())

    act(() => {
      document.dispatchEvent(new WheelEvent('wheel', { deltaY: 10, ctrlKey: true, bubbles: true }))
      document.dispatchEvent(new WheelEvent('wheel', { deltaY: -4, ctrlKey: true, bubbles: true }))
    })

    expect(result.current.current!.pinchDelta).toBe(6)
    expect(result.current.current!.deltaX).toBe(0)
    expect(result.current.current!.deltaY).toBe(0)
  })

  test('wheel with deltaMode 1 (lines) accumulates into mouseWheelDelta, normalised to 100 px per notch', () => {
    const { result } = renderHook(() => useRawWheelInput())

    act(() => {
      // Firefox: DOM_DELTA_LINE, 3 lines per physical notch → one normalised notch (100)
      document.dispatchEvent(new WheelEvent('wheel', { deltaX: 0, deltaY: 3, deltaMode: 1, bubbles: true }))
    })

    expect(result.current.current!.mouseWheelDelta).toBeCloseTo(100)
    expect(result.current.current!.deltaX).toBe(0)
    expect(result.current.current!.deltaY).toBe(0)
  })

  test('pixel-mode small delta goes to deltaX/deltaY (trackpad scroll)', () => {
    const { result } = renderHook(() => useRawWheelInput())

    act(() => {
      document.dispatchEvent(new WheelEvent('wheel', { deltaX: 2, deltaY: 2, deltaMode: 0, bubbles: true }))
    })

    expect(result.current.current!.deltaX).toBe(2)
    expect(result.current.current!.deltaY).toBe(2)
    expect(result.current.current!.mouseWheelDelta).toBe(0)
  })

  test('ignores wheel events outside the container when containerRef is set', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const containerRef = { current: container }
    const { result } = renderHook(() => useRawWheelInput(containerRef))

    act(() => {
      document.dispatchEvent(new WheelEvent('wheel', { deltaX: 9, deltaY: 1, bubbles: true }))
    })
    expect(result.current.current!.deltaX).toBe(0)

    act(() => {
      container.dispatchEvent(new WheelEvent('wheel', { deltaX: 4, deltaY: 2, bubbles: true }))
    })
    expect(result.current.current!.deltaX).toBe(4)
    expect(result.current.current!.deltaY).toBe(2)

    document.body.removeChild(container)
  })
})

describe('getRawInputSnapshot', () => {
  test('creates snapshot and resets wheel', () => {
    const keyboardRef = { current: { w: true, a: false, s: false, d: false, space: false, shift: false, arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false } }
    const wheelRef = { current: { deltaX: 10, deltaY: -5, pinchDelta: 3, mouseWheelDelta: 7 } }

    const snapshot = getRawInputSnapshot(
      keyboardRef as RefObject<RawKeyboardState>,
      wheelRef as RefObject<RawWheelState>,
    )

    expect(snapshot.keys.w).toBe(true)
    expect(snapshot.wheel.deltaX).toBe(10)
    expect(snapshot.wheel.deltaY).toBe(-5)
    expect(snapshot.wheel.pinchDelta).toBe(3)
    expect(snapshot.wheel.mouseWheelDelta).toBe(7)

    // Wheel should be reset
    expect(wheelRef.current.deltaX).toBe(0)
    expect(wheelRef.current.deltaY).toBe(0)
    expect(wheelRef.current.pinchDelta).toBe(0)
    expect(wheelRef.current.mouseWheelDelta).toBe(0)
  })

  test('touch drive axes are copied into the snapshot (held, not reset)', () => {
    const keyboardRef = { current: { w: false, a: false, s: false, d: false, space: false, shift: false, arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false } }
    const wheelRef = { current: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 } }
    const touch = { steer: -0.4, drive: 0.9 }

    const snapshot = getRawInputSnapshot(
      keyboardRef as RefObject<RawKeyboardState>,
      wheelRef as RefObject<RawWheelState>,
      touch,
    )

    expect(snapshot.touch).toEqual({ steer: -0.4, drive: 0.9 })
    // Held state: the next snapshot still carries it until the finger lifts.
    expect(touch.steer).toBe(-0.4)
    expect(touch.drive).toBe(0.9)
  })

  test('snapshot has no touch field when the state is absent (headless path)', () => {
    const keyboardRef = { current: { w: false, a: false, s: false, d: false, space: false, shift: false, arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false } }
    const wheelRef = { current: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 } }

    const snapshot = getRawInputSnapshot(
      keyboardRef as RefObject<RawKeyboardState>,
      wheelRef as RefObject<RawWheelState>,
    )

    expect(snapshot.touch).toBeUndefined()
  })
})
