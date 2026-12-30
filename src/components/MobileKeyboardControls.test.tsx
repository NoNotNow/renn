import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MobileKeyboardControls } from './MobileKeyboardControls'
import { emptyKeyboardState } from '@/input/keyboardState'
import { getRawInputSnapshot } from '@/input/rawInput'
import { applyInputMapping } from '@/input/inputMapping'
import { getMobileKeyboardLayout } from '@/input/mobileKeyboard'
import type { RennWorld } from '@/types/world'

const world = {
  world: {},
  entities: [
    { id: 'one', avatar: {}, transformers: ['input1'] },
    { id: 'two', avatar: {}, transformers: ['input2'] },
  ],
  transformers: {
    input1: { type: 'input', inputMapping: { keyboard: { w: 'forward', a: 'left', s: 'back', d: 'right', arrowUp: 'lift', arrowDown: 'lower', space: 'jump' } } },
    input2: { type: 'input', inputMapping: { keyboard: { arrowLeft: 'turn', shift: 'boost' } } },
  },
} as unknown as RennWorld

const callbacks = { onActivity: () => {}, onInteract: (_down: boolean) => {}, onCycleAvatar: () => {}, avatarCount: 2 }

const wheel = () => ({ current: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 } })
const pointer = (id: number, x: number, y: number) => ({ pointerId: id, pointerType: 'touch', clientX: x, clientY: y })

beforeEach(() => {
  Object.defineProperty(window.navigator, 'maxTouchPoints', { configurable: true, value: 2 })
})
afterEach(() => {
  Reflect.deleteProperty(window.navigator, 'maxTouchPoints')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('mobile keyboard controls', () => {
  it('uses the active avatar’s enabled input mappings to choose controls', () => {
    expect(getMobileKeyboardLayout(world, 'one')).toEqual({ wasd: true, arrows: true, space: true, shift: false })
    expect(getMobileKeyboardLayout(world, 'two')).toEqual({ wasd: false, arrows: true, space: false, shift: true })
    expect(getMobileKeyboardLayout(world, null)).toEqual({ wasd: true, arrows: true, space: true, shift: true })
    expect(getMobileKeyboardLayout({ ...world, transformers: { input1: { type: 'input', enabled: false } } }, 'one'))
      .toEqual({ wasd: false, arrows: false, space: false, shift: false })
  })

  it('holds independent directions and action keys through the normal input mapping', () => {
    const keysRef = { current: emptyKeyboardState() }
    const physical = { current: emptyKeyboardState() }
    physical.current.d = true
    render(<MobileKeyboardControls world={world} avatarId="one" enabled keysRef={keysRef} {...callbacks} />)
    const wasd = screen.getByTestId('mobile-pad-wasd')
    const arrows = screen.getByTestId('mobile-pad-arrows')
    fireEvent.pointerDown(wasd, pointer(1, 100, 100))
    fireEvent.pointerMove(wasd, pointer(1, 80, 80))
    fireEvent.pointerDown(arrows, pointer(2, 200, 100))
    fireEvent.pointerMove(arrows, pointer(2, 200, 125))
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Space' }), pointer(3, 250, 100))
    const snapshot = () => getRawInputSnapshot(physical, wheel(), null, keysRef.current)
    expect(applyInputMapping(snapshot(), world.transformers!.input1!.inputMapping!))
      .toEqual({ forward: 1, left: 1, right: 1, lower: 1, jump: 1 })
    fireEvent.pointerUp(wasd, pointer(1, 80, 80))
    expect(applyInputMapping(snapshot(), world.transformers!.input1!.inputMapping!))
      .toEqual({ right: 1, lower: 1, jump: 1 })
    fireEvent.pointerCancel(arrows, pointer(2, 200, 125))
    act(() => { window.dispatchEvent(new Event('blur')) })
    expect(keysRef.current).toEqual(emptyKeyboardState())
    expect(snapshot().keys.d).toBe(true)
  })

  it('supports interaction, avatar switching and recovery on touch activity', () => {
    const onActivity = vi.fn()
    const onInteract = vi.fn()
    const onCycleAvatar = vi.fn()
    const keysRef = { current: emptyKeyboardState() }
    render(<MobileKeyboardControls world={world} avatarId="one" enabled keysRef={keysRef}
      onActivity={onActivity} onInteract={onInteract} onCycleAvatar={onCycleAvatar} avatarCount={2} />)
    const interact = screen.getByRole('button', { name: 'Interact' })
    fireEvent.pointerDown(interact, pointer(1, 100, 100))
    expect(onActivity).toHaveBeenCalledTimes(1)
    expect(onInteract).toHaveBeenLastCalledWith(true)
    fireEvent.pointerUp(interact, pointer(1, 100, 100))
    expect(onInteract).toHaveBeenLastCalledWith(false)
    fireEvent.click(screen.getByRole('button', { name: 'Next avatar' }))
    expect(onCycleAvatar).toHaveBeenCalledTimes(1)
    const pad = screen.getByTestId('mobile-pad-wasd')
    fireEvent.pointerDown(pad, pointer(2, 100, 100))
    fireEvent.pointerMove(pad, pointer(2, 100, 80))
    expect(onActivity).toHaveBeenCalledTimes(2)
  })

  it('releases held keys when controls are removed or the active avatar changes', () => {
    const keysRef = { current: emptyKeyboardState() }
    const { rerender } = render(<MobileKeyboardControls key="one" world={world} avatarId="one" enabled keysRef={keysRef} {...callbacks} />)
    const pad = screen.getByTestId('mobile-pad-wasd')
    fireEvent.pointerDown(pad, pointer(1, 100, 100))
    fireEvent.pointerMove(pad, pointer(1, 100, 120))
    expect(keysRef.current.s).toBe(true)
    rerender(<MobileKeyboardControls key="two" world={world} avatarId="two" enabled keysRef={keysRef} {...callbacks} />)
    expect(keysRef.current).toEqual(emptyKeyboardState())
    expect(screen.queryByTestId('mobile-pad-wasd')).toBeNull()
    rerender(<MobileKeyboardControls world={world} avatarId="two" enabled={false} keysRef={keysRef} {...callbacks} />)
    expect(screen.queryByTestId('mobile-keyboard-controls')).toBeNull()
  })
})
