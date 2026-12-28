import { describe, expect, it, vi } from 'vitest'
import { installSceneRuntimeAvatarCycleKeydown } from './sceneRuntimeSessionFrame'

describe('wake-up keyboard input', () => {
  it('requests wake-up for the current play avatar on a fresh game key press', () => {
    const requestCharacterGetUp = vi.fn()
    const session = {
      getCurrentAvatarId: () => 'avatar',
      setInteractionDown: vi.fn(),
    } as unknown as Parameters<typeof installSceneRuntimeAvatarCycleKeydown>[0]
    const handles = {
      playModeRef: { current: true },
      showGameHudRef: { current: false },
      registryRef: { current: { requestCharacterGetUp } },
    } as unknown as Parameters<typeof installSceneRuntimeAvatarCycleKeydown>[1]
    const remove = installSceneRuntimeAvatarCycleKeydown(session, handles)
    const press = (options: KeyboardEventInit = {}) =>
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', ...options }))
    press({ repeat: true })
    press({ ctrlKey: true })
    handles.playModeRef.current = false
    press()
    handles.playModeRef.current = true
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
})
