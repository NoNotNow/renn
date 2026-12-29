import { describe, expect, it, vi } from 'vitest'
import { installSceneRuntimeAvatarCycleKeydown } from './sceneRuntimeSessionFrame'

function createKeyboardFixture() {
  const requestCharacterGetUp = vi.fn()
  const setInteractionDown = vi.fn()
  const cycleAvatar = vi.fn()
  const session = {
    getCurrentAvatarId: () => 'current',
    getRosterEntityIds: () => ['current', 'other'],
    setInteractionDown,
    cycleAvatar,
  }
  const handles = {
    playModeRef: { current: true },
    showGameHudRef: { current: true },
    selectedEntityIdsRef: { current: ['selected'] },
    worldRef: { current: { world: { camera: { target: 'camera' } } } },
    registryRef: { current: {
      requestCharacterGetUp,
      get: (id: string) => id === 'selected' ? { characterAnimation: {} } : null,
    } },
  }
  const install = () => installSceneRuntimeAvatarCycleKeydown(
    session as unknown as Parameters<typeof installSceneRuntimeAvatarCycleKeydown>[0],
    handles as unknown as Parameters<typeof installSceneRuntimeAvatarCycleKeydown>[1],
  )
  const press = (code: string, options: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { code, cancelable: true, ...options })
    window.dispatchEvent(event)
    return event
  }
  return { handles, session, requestCharacterGetUp, setInteractionDown, cycleAvatar, install, press }
}

describe('avatar keyboard intents', () => {
  it('only wakes on fresh unmodified game keys and uses the selected character in Builder', () => {
    const f = createKeyboardFixture()
    const remove = f.install()
    try {
      for (const options of [{ repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
        f.press('KeyW', options)
      }
      expect(f.requestCharacterGetUp).not.toHaveBeenCalled()
      f.press('KeyW', { shiftKey: true })
      expect(f.requestCharacterGetUp).toHaveBeenLastCalledWith('current')
      f.handles.playModeRef.current = false
      f.press('KeyW')
      expect(f.requestCharacterGetUp).toHaveBeenLastCalledWith('selected', true)
      f.handles.selectedEntityIdsRef.current = ['non-character']
      f.press('KeyW')
      expect(f.requestCharacterGetUp).toHaveBeenLastCalledWith('current', true)
    } finally { remove() }
  })

  it('cycles in both directions only with a visible HUD and multiple avatars', () => {
    const f = createKeyboardFixture()
    const remove = f.install()
    try {
      expect(f.press('Equal').defaultPrevented).toBe(true)
      expect(f.press('NumpadAdd').defaultPrevented).toBe(true)
      expect(f.press('Minus').defaultPrevented).toBe(true)
      expect(f.press('NumpadSubtract').defaultPrevented).toBe(true)
      expect(f.cycleAvatar.mock.calls).toEqual([[1], [1], [-1], [-1]])
      f.handles.showGameHudRef.current = false
      expect(f.press('Equal').defaultPrevented).toBe(false)
      f.handles.showGameHudRef.current = true
      f.session.getRosterEntityIds = () => ['current']
      expect(f.press('Minus').defaultPrevented).toBe(false)
      expect(f.cycleAvatar).toHaveBeenCalledTimes(4)
    } finally { remove() }
  })

  it('keeps interaction and cycling independent of wake-up key filtering', () => {
    const f = createKeyboardFixture()
    const remove = f.install()
    try {
      f.press('KeyE', { repeat: true, ctrlKey: true })
      expect(f.requestCharacterGetUp).not.toHaveBeenCalled()
      expect(f.setInteractionDown).toHaveBeenLastCalledWith(true)
      expect(f.press('Equal', { repeat: true, altKey: true }).defaultPrevented).toBe(true)
      expect(f.cycleAvatar).toHaveBeenCalledExactlyOnceWith(1)
      expect(f.requestCharacterGetUp).not.toHaveBeenCalled()
    } finally { remove() }
  })

  it('releases interaction on keyup, window blur, blocked focus and cleanup', () => {
    const f = createKeyboardFixture()
    const remove = f.install()
    const input = document.createElement('input')
    document.body.append(input)
    try {
      f.press('KeyE')
      expect(f.setInteractionDown).toHaveBeenLastCalledWith(true)
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }))
      expect(f.setInteractionDown).toHaveBeenCalledTimes(1)
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE' }))
      expect(f.setInteractionDown).toHaveBeenLastCalledWith(false)
      f.press('KeyE')
      window.dispatchEvent(new Event('blur'))
      expect(f.setInteractionDown).toHaveBeenLastCalledWith(false)
      f.press('KeyE')
      input.focus()
      expect(f.setInteractionDown).toHaveBeenLastCalledWith(false)
      const wakeCalls = f.requestCharacterGetUp.mock.calls.length
      const interactionCalls = f.setInteractionDown.mock.calls.length
      f.press('KeyE')
      expect(f.requestCharacterGetUp).toHaveBeenCalledTimes(wakeCalls)
      expect(f.setInteractionDown).toHaveBeenCalledTimes(interactionCalls)
    } finally {
      input.remove()
      remove()
    }
    expect(f.setInteractionDown).toHaveBeenLastCalledWith(false)
    const calls = f.setInteractionDown.mock.calls.length
    f.press('KeyE')
    window.dispatchEvent(new Event('blur'))
    expect(f.setInteractionDown).toHaveBeenCalledTimes(calls)
  })
})
