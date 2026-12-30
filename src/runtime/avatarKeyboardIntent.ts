import { isKeyboardEventInEditableContext } from '@/input/rawInput'
import type { AvatarSession } from '@/runtime/avatarSession'
import type { SceneRuntimeHandleBag } from './sceneRuntimeSession'

/** Request the same character recovery used by a fresh game key press. */
export function requestCharacterWakeUpForInput(
  avatarSession: AvatarSession | null,
  handles: SceneRuntimeHandleBag,
): void {
  const registry = handles.registryRef?.current
  if (registry) {
    if (handles.playModeRef.current) {
      const avatarId = avatarSession?.getCurrentAvatarId()
      if (avatarId) registry.requestCharacterGetUp(avatarId)
    } else {
      const selected = handles.selectedEntityIdsRef.current
      const selectedId = selected.length === 1 ? selected[0] : null
      const fallbackId = avatarSession?.getCurrentAvatarId() ?? handles.worldRef.current.world.camera?.target
      const targetId = selectedId && registry.get(selectedId)?.characterAnimation ? selectedId : fallbackId
      if (targetId) registry.requestCharacterGetUp(targetId, true)
    }
  }
}

/** Route key-down input to the current avatar or the editor's selected character. */
export function routeAvatarKeyDown(
  e: KeyboardEvent,
  avatarSession: AvatarSession | null,
  handles: SceneRuntimeHandleBag,
): void {
  if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !isKeyboardEventInEditableContext(e)) {
    requestCharacterWakeUpForInput(avatarSession, handles)
  }
  if (!avatarSession) return
  if (e.code === 'KeyE' && !isKeyboardEventInEditableContext(e)) {
    avatarSession.setInteractionDown(true)
  }
  if (!handles.showGameHudRef.current) return
  if (avatarSession.getRosterEntityIds().length < 2) return
  if (isKeyboardEventInEditableContext(e)) return
  if (e.code === 'Equal' || e.code === 'NumpadAdd') {
    e.preventDefault()
    avatarSession.cycleAvatar(1)
  } else if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
    e.preventDefault()
    avatarSession.cycleAvatar(-1)
  }
}
