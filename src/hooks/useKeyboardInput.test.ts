import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useKeyboardInput } from './useKeyboardInput'

describe('useKeyboardInput focus handling', () => {
  it('releases held camera keys on focus and processes keyup in editable fields', () => {
    const { result } = renderHook(() => useKeyboardInput())
    const panel = document.createElement('div')
    panel.setAttribute('data-game-tester-panel', '')
    const button = document.createElement('button')
    panel.append(button)
    const input = document.createElement('input')
    document.body.append(panel, input)
    try {
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' })) })
      expect(result.current.current!.w).toBe(true)
      act(() => button.focus())
      expect(result.current.current!.w).toBe(false)
      act(() => { button.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', bubbles: true })) })
      expect(result.current.current!.a).toBe(false)
      act(() => {
        button.blur()
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS' }))
      })
      expect(result.current.current!.s).toBe(true)
      act(() => { input.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyS', bubbles: true })) })
      expect(result.current.current!.s).toBe(false)
    } finally {
      panel.remove()
      input.remove()
    }
  })
})
