import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MobileKeyboardControls } from './MobileKeyboardControls'
import { emptyKeyboardState } from '@/input/keyboardState'
import { getRawInputSnapshot } from '@/input/rawInput'
import { applyInputMapping } from '@/input/inputMapping'
import { getMobileKeyboardLayout, MOBILE_PAD_TRAVEL } from '@/input/mobileKeyboard'
import type { RennWorld } from '@/types/world'
import type { MobileKeyboardState } from '@/types/transformer'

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
const setGlyphBounds = (glyph: HTMLElement) => {
  vi.spyOn(glyph, 'getBoundingClientRect').mockReturnValue(new DOMRect(80, 80, 40, 40))
}

beforeEach(() => {
  Object.defineProperty(window.navigator, 'maxTouchPoints', { configurable: true, value: 2 })
})
afterEach(() => {
  Reflect.deleteProperty(window.navigator, 'maxTouchPoints')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('mobile keyboard controls', () => {
  it('holds individual glyphs immediately, including same-pad chords and independent releases', () => {
    const keysRef: { current: MobileKeyboardState } = { current: emptyKeyboardState() }
    const physical = { current: emptyKeyboardState() }
    render(<MobileKeyboardControls world={world} avatarId="one" keysRef={keysRef} {...callbacks} />)
    const w = screen.getByRole('button', { name: 'W' })
    const a = screen.getByRole('button', { name: 'A' })
    const down = screen.getByRole('button', { name: 'Arrow Down' })
    for (const glyph of [w, a, down]) setGlyphBounds(glyph)
    const actions = () => applyInputMapping(getRawInputSnapshot(physical, wheel(), null, keysRef.current),
      world.transformers!.input1!.inputMapping!)
    fireEvent.pointerDown(w, pointer(1, 100, 100))
    fireEvent.pointerDown(a, pointer(2, 100, 100))
    fireEvent.pointerDown(down, pointer(3, 100, 100))
    expect(actions()).toEqual({ forward: 1, left: 1, lower: 1 })
    fireEvent.pointerUp(document.body, pointer(1, 100, 100))
    expect(actions()).toEqual({ left: 1, lower: 1 })
    fireEvent.pointerCancel(a, pointer(2, 100, 100))
    expect(actions()).toEqual({ lower: 1 })
    fireEvent.pointerUp(down, pointer(3, 100, 100))
    expect(actions()).toEqual({})
  })

  it('keeps a center-origin drag proportional across glyphs while a glyph is held', () => {
    const keysRef: { current: MobileKeyboardState } = { current: emptyKeyboardState() }
    render(<MobileKeyboardControls world={world} avatarId="one" keysRef={keysRef} {...callbacks} />)
    const pad = screen.getByTestId('mobile-pad-wasd')
    const w = screen.getByRole('button', { name: 'W' })
    setGlyphBounds(w)
    fireEvent.pointerDown(pad, pointer(1, 100, 100))
    fireEvent.pointerMove(w, pointer(1, 100, 87))
    expect(keysRef.current.strengths?.w).toBeCloseTo(0.40909, 4)
    fireEvent.pointerDown(w, pointer(2, 100, 80))
    expect(keysRef.current.w).toBe(true)
    expect(keysRef.current.strengths?.w).toBeUndefined()
    fireEvent.pointerUp(w, pointer(2, 100, 80))
    expect(keysRef.current.strengths?.w).toBeCloseTo(0.40909, 4)
    fireEvent.pointerCancel(pad, pointer(1, 100, 87))
    expect(keysRef.current).toEqual(emptyKeyboardState())
  })

  it('treats a touch retargeted to a nearby glyph as a stick gesture', () => {
    const keysRef: { current: MobileKeyboardState } = { current: emptyKeyboardState() }
    render(<MobileKeyboardControls world={world} avatarId="one" keysRef={keysRef} {...callbacks} />)
    const w = screen.getByRole('button', { name: 'W' })
    setGlyphBounds(w)
    fireEvent.pointerDown(w, pointer(1, 150, 150))
    expect(keysRef.current.w).toBe(false)
    fireEvent.pointerMove(w, pointer(1, 150, 137))
    expect(keysRef.current.strengths?.w).toBeCloseTo(0.40909, 4)
    fireEvent.pointerUp(w, pointer(1, 150, 137))
    expect(keysRef.current).toEqual(emptyKeyboardState())
  })

  it('recovers when the browser swallows the end of a pad or button gesture', () => {
    const keysRef: { current: MobileKeyboardState } = { current: emptyKeyboardState() }
    const onInteract = vi.fn()
    render(<MobileKeyboardControls world={world} avatarId="one" keysRef={keysRef} {...callbacks} onInteract={onInteract} />)
    const pad = screen.getByTestId('mobile-pad-wasd')
    fireEvent.pointerDown(pad, pointer(1, 100, 100))
    fireEvent.pointerMove(pad, pointer(1, 100, 80))
    expect(keysRef.current.w).toBe(true)
    // The browser takes the gesture without delivering pointerup or pointercancel.
    fireEvent.pointerDown(pad, pointer(2, 100, 100))
    fireEvent.pointerMove(pad, pointer(2, 120, 100))
    expect(keysRef.current.w).toBe(false)
    expect(keysRef.current.d).toBe(true)
    fireEvent.pointerUp(pad, pointer(1, 100, 80))
    expect(keysRef.current.d).toBe(true)
    fireEvent.pointerUp(pad, pointer(2, 120, 100))
    const interact = screen.getByRole('button', { name: 'Interact' })
    fireEvent.pointerDown(interact, pointer(3, 100, 100))
    fireEvent.pointerDown(interact, pointer(4, 100, 100))
    expect(onInteract.mock.calls).toEqual([[true], [false], [true]])
    fireEvent.pointerUp(interact, pointer(4, 100, 100))
    expect(onInteract).toHaveBeenLastCalledWith(false)
  })

  it('clears held input on outside releases, pointer-lock changes and page hiding', () => {
    const keysRef: { current: MobileKeyboardState } = { current: emptyKeyboardState() }
    render(<MobileKeyboardControls world={world} avatarId="one" keysRef={keysRef} {...callbacks} />)
    const pad = screen.getByTestId('mobile-pad-wasd')
    const space = screen.getByRole('button', { name: 'Space' })
    fireEvent.pointerDown(pad, pointer(1, 100, 100))
    fireEvent.pointerMove(pad, pointer(1, 100, 80))
    fireEvent.pointerDown(space, pointer(2, 200, 100))
    fireEvent.pointerUp(document.body, pointer(1, 100, 80))
    expect(keysRef.current.w).toBe(false)
    expect(keysRef.current.space).toBe(true)
    act(() => { document.dispatchEvent(new Event('pointerlockchange')) })
    expect(keysRef.current.space).toBe(false)
    fireEvent.pointerDown(space, pointer(3, 200, 100))
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(keysRef.current.space).toBe(false)
  })
  it('scales mapped actions with pad distance and releases them on cancel', () => {
    const keysRef: { current: MobileKeyboardState } = { current: emptyKeyboardState() }
    const physical = { current: emptyKeyboardState() }
    render(<MobileKeyboardControls world={world} avatarId="one" keysRef={keysRef} {...callbacks} />)
    const pad = screen.getByTestId('mobile-pad-wasd')
    const actions = () => applyInputMapping(getRawInputSnapshot(physical, wheel(), null, keysRef.current),
      world.transformers!.input1!.inputMapping!)
    fireEvent.pointerDown(pad, pointer(1, 100, 100))
    fireEvent.pointerMove(pad, pointer(1, 100, 110))
    const gentle = actions().back!
    expect(gentle).toBeGreaterThan(0)
    expect(gentle).toBeLessThan(1)
    fireEvent.pointerMove(pad, pointer(1, 100, 130))
    expect(actions().back).toBe(1)
    fireEvent.pointerCancel(pad, pointer(1, 100, 130))
    expect(actions().back).toBeUndefined()
  })

  it('uses the active avatar’s enabled input mappings to choose controls', () => {
    expect(getMobileKeyboardLayout(world, 'one')).toEqual({ wasd: true, arrows: true, space: true, shift: false })
    expect(getMobileKeyboardLayout(world, 'two')).toEqual({ wasd: false, arrows: true, space: false, shift: true })
    expect(getMobileKeyboardLayout(world, null)).toEqual({ wasd: true, arrows: true, space: true, shift: true })
    expect(getMobileKeyboardLayout({ ...world, transformers: { input1: { type: 'input', enabled: false } } }, 'one'))
      .toEqual({ wasd: false, arrows: false, space: false, shift: false })
  })

  it('holds independent directions and action keys through the normal input mapping', () => {
    const keysRef: { current: MobileKeyboardState } = { current: emptyKeyboardState() }
    const physical = { current: emptyKeyboardState() }
    physical.current.d = true
    render(<MobileKeyboardControls world={world} avatarId="one" keysRef={keysRef} {...callbacks} />)
    const wasd = screen.getByTestId('mobile-pad-wasd')
    const arrows = screen.getByTestId('mobile-pad-arrows')
    fireEvent.pointerDown(wasd, pointer(1, 100, 100))
    fireEvent.pointerMove(wasd, pointer(1, 80, 80))
    fireEvent.pointerDown(arrows, pointer(2, 200, 100))
    fireEvent.pointerMove(arrows, pointer(2, 200, 130))
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Space' }), pointer(3, 250, 100))
    const snapshot = () => getRawInputSnapshot(physical, wheel(), null, keysRef.current)
    const mapped = applyInputMapping(snapshot(), world.transformers!.input1!.inputMapping!)
    expect(mapped.forward).toBeCloseTo(0.7071, 4)
    expect(mapped.left).toBeCloseTo(0.7071, 4)
    expect(mapped).toMatchObject({ right: 1, lower: 1, jump: 1 })
    fireEvent.pointerUp(wasd, pointer(1, 80, 80))
    expect(applyInputMapping(snapshot(), world.transformers!.input1!.inputMapping!))
      .toEqual({ right: 1, lower: 1, jump: 1 })
    fireEvent.pointerCancel(arrows, pointer(2, 200, 130))
    act(() => { window.dispatchEvent(new Event('blur')) })
    expect(keysRef.current).toEqual(emptyKeyboardState())
    expect(snapshot().keys.d).toBe(true)
  })

  it('supports interaction, avatar switching and recovery on touch activity', () => {
    const onActivity = vi.fn()
    const onInteract = vi.fn()
    const onCycleAvatar = vi.fn()
    const keysRef: { current: MobileKeyboardState } = { current: emptyKeyboardState() }
    render(<MobileKeyboardControls world={world} avatarId="one" keysRef={keysRef}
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
    const keysRef: { current: MobileKeyboardState } = { current: emptyKeyboardState() }
    const { rerender, unmount } = render(<MobileKeyboardControls key="one" world={world} avatarId="one" keysRef={keysRef} {...callbacks} />)
    const pad = screen.getByTestId('mobile-pad-wasd')
    fireEvent.pointerDown(pad, pointer(1, 100, 100))
    fireEvent.pointerMove(pad, pointer(1, 100, 120))
    expect(keysRef.current.s).toBe(true)
    rerender(<MobileKeyboardControls key="two" world={world} avatarId="two" keysRef={keysRef} {...callbacks} />)
    expect(keysRef.current).toEqual(emptyKeyboardState())
    expect(screen.queryByTestId('mobile-pad-wasd')).toBeNull()
    unmount()
    expect(screen.queryByTestId('mobile-keyboard-controls')).toBeNull()
  })
  it('scales pad diameter, glyphs, insets, gaps and buttons with the control size factor', () => {
    const keysRef: { current: MobileKeyboardState } = { current: emptyKeyboardState() }
    const { rerender } = render(<MobileKeyboardControls world={world} avatarId="one" keysRef={keysRef} {...callbacks} />)
    const container = screen.getByTestId('mobile-keyboard-controls')
    const pad = screen.getByTestId('mobile-pad-wasd')
    const glyph = pad.firstElementChild as HTMLElement
    const knob = pad.lastElementChild as HTMLElement
    const space = screen.getByRole('button', { name: 'Space' })
    // The action row sits above the pads; its lift scales like every other gap.
    const actionRow = container.firstElementChild as HTMLElement
    expect(container.dataset.controlScale).toBe('1')
    expect(container).toHaveStyle({ gap: '20px' })
    expect(actionRow.style.bottom).toBe('calc(100% + 10px)')
    expect(pad).toHaveStyle({ width: '64px', height: '64px' })
    expect(glyph).toHaveStyle({ fontSize: '10px', lineHeight: '12px' })
    expect(glyph.style.top).toBe('3px')
    expect(knob).toHaveStyle({ width: '19px', height: '19px' })
    expect(space).toHaveStyle({ width: '44px', height: '44px', fontSize: '10px' })

    rerender(<MobileKeyboardControls world={world} avatarId="one" keysRef={keysRef} {...callbacks} scale={1.8} />)
    expect(container.dataset.controlScale).toBe('1.8')
    expect(container).toHaveStyle({ gap: '36px' })
    expect(actionRow.style.bottom).toBe('calc(100% + 18px)')
    expect(pad).toHaveStyle({ width: '115.2px', height: '115.2px' })
    expect(glyph).toHaveStyle({ fontSize: '18px', lineHeight: '21.6px' })
    expect(glyph.style.top).toBe('5.4px')
    expect(knob).toHaveStyle({ width: '34.2px', height: '34.2px' })
    expect(space).toHaveStyle({ width: '79.2px', height: '79.2px', fontSize: '18px' })

    rerender(<MobileKeyboardControls world={world} avatarId="one" keysRef={keysRef} {...callbacks} scale={0.8} />)
    expect(container.dataset.controlScale).toBe('0.8')
    expect(container).toHaveStyle({ gap: '16px' })
    expect(pad).toHaveStyle({ width: '51.2px', height: '51.2px' })
    expect(glyph).toHaveStyle({ fontSize: '8px', lineHeight: '9.6px' })
  })

  it('scales stick travel with the pad so a bigger rim still reaches full deflection', () => {
    const deflection = (scale: number, dy: number) => {
      const keysRef: { current: MobileKeyboardState } = { current: emptyKeyboardState() }
      const physical = { current: emptyKeyboardState() }
      const { unmount } = render(
        <MobileKeyboardControls world={world} avatarId="one" keysRef={keysRef} {...callbacks} scale={scale} />,
      )
      const pad = screen.getByTestId('mobile-pad-wasd')
      fireEvent.pointerDown(pad, pointer(1, 100, 100))
      fireEvent.pointerMove(pad, pointer(1, 100, 100 + dy))
      const strengths = getRawInputSnapshot(physical, wheel(), null, keysRef.current).keyStrengths
      unmount()
      return strengths?.s ?? 0
    }
    const smallTravel = MOBILE_PAD_TRAVEL * 0.8
    const largeTravel = MOBILE_PAD_TRAVEL * 1.8
    // The rim is full deflection for every factor: the knob travel scales with the pad.
    expect(deflection(0.8, smallTravel)).toBeCloseTo(1, 6)
    expect(deflection(1.8, largeTravel)).toBeCloseTo(1, 6)
    expect(deflection(1.8, 1000)).toBe(1)
    // The same finger travel saturates a small pad sooner than a large one.
    expect(deflection(0.8, 13)).toBeCloseTo((13 - smallTravel * 4 / MOBILE_PAD_TRAVEL) / (smallTravel - smallTravel * 4 / MOBILE_PAD_TRAVEL), 4)
    expect(deflection(1.8, 13)).toBeCloseTo((13 - largeTravel * 4 / MOBILE_PAD_TRAVEL) / (largeTravel - largeTravel * 4 / MOBILE_PAD_TRAVEL), 4)
    expect(deflection(1.8, 13)).toBeLessThan(deflection(0.8, 13))
    // The dead zone follows the pad too, so a small nudge does not move a big pad at all.
    expect(deflection(1.8, 6)).toBe(0)
    expect(deflection(0.8, 6)).toBeGreaterThan(0)
  })
})
