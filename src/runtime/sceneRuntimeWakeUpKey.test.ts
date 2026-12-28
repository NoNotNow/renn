import { describe, expect, it, vi } from 'vitest'
import { installSceneRuntimeAvatarCycleKeydown } from './sceneRuntimeSessionFrame'

describe('wake-up keyboard input', () => {
  it('releases interaction on tester focus and ignores tester keys', () => {
    const requestCharacterGetUp = vi.fn()
    const setInteractionDown = vi.fn()
    const session = {
      getCurrentAvatarId: () => 'avatar',
      setInteractionDown,
    } as unknown as Parameters<typeof installSceneRuntimeAvatarCycleKeydown>[0]
    const handles = {
      playModeRef: { current: true },
      showGameHudRef: { current: false },
      registryRef: { current: { requestCharacterGetUp } },
    } as unknown as Parameters<typeof installSceneRuntimeAvatarCycleKeydown>[1]
    const panel = document.createElement('div')
    panel.setAttribute('data-game-tester-panel', '')
    const button = document.createElement('button')
    panel.append(button)
    document.body.append(panel)
    const remove = installSceneRuntimeAvatarCycleKeydown(session, handles)
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }))
      expect(setInteractionDown).toHaveBeenLastCalledWith(true)
      requestCharacterGetUp.mockClear()
      button.focus()
      expect(setInteractionDown).toHaveBeenLastCalledWith(false)
      button.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }))
      expect(setInteractionDown).toHaveBeenLastCalledWith(false)
      expect(requestCharacterGetUp).not.toHaveBeenCalled()
      button.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE', bubbles: true }))
      expect(setInteractionDown).toHaveBeenLastCalledWith(false)
    } finally {
      remove()
      panel.remove()
    }
  })

  it('requests wake-up for the current play avatar on a fresh game key press', () => {
    const requestCharacterGetUp = vi.fn()
    const session = {
      getCurrentAvatarId: () => 'avatar',
      setInteractionDown: vi.fn(),
    } as unknown as Parameters<typeof installSceneRuntimeAvatarCycleKeydown>[0]
    const handles = {
      playModeRef: { current: true },
      selectedEntityIdsRef: { current: [] },
      worldRef: { current: { world: {} } },
      showGameHudRef: { current: false },
      registryRef: { current: { requestCharacterGetUp } },
    } as unknown as Parameters<typeof installSceneRuntimeAvatarCycleKeydown>[1]
    const remove = installSceneRuntimeAvatarCycleKeydown(session, handles)
    const press = (options: KeyboardEventInit = {}) =>
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', ...options }))
    press({ repeat: true })
    press({ ctrlKey: true })
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    press()
    input.remove()
    expect(requestCharacterGetUp).not.toHaveBeenCalled()
    press()
    expect(requestCharacterGetUp).toHaveBeenCalledExactlyOnceWith('avatar')
    remove()
    press()
    expect(requestCharacterGetUp).toHaveBeenCalledTimes(1)
  })

  it('starts the selected character preview in Builder without an avatar session', () => {
    const requestCharacterGetUp = vi.fn(() => true)
    const handles = {
      playModeRef: { current: false },
      selectedEntityIdsRef: { current: ['selected'] },
      worldRef: { current: { world: { camera: { target: 'fallback' } } } },
      registryRef: { current: { requestCharacterGetUp, get: () => ({ characterAnimation: {} }) } },
    } as unknown as Parameters<typeof installSceneRuntimeAvatarCycleKeydown>[1]
    const remove = installSceneRuntimeAvatarCycleKeydown(null, handles)
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }))
    expect(requestCharacterGetUp).toHaveBeenCalledExactlyOnceWith('selected', true)
    remove()
  })

})
