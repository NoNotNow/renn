import { useCallback } from 'react'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import {
  MOBILE_CONTROL_SCALE_DEFAULT,
  MOBILE_CONTROL_SCALE_STORAGE_KEY,
  clampMobileControlScale,
} from '@/input/mobileKeyboard'

/**
 * Persisted size factor for the on-screen touch controls.
 * The scene-tools toolbar edits it and the pads render from it, so both read one value.
 */
export function useMobileControlScale(): { scale: number; setScale: (value: number) => void } {
  const [stored, setStored] = useLocalStorageState<unknown>(
    MOBILE_CONTROL_SCALE_STORAGE_KEY,
    MOBILE_CONTROL_SCALE_DEFAULT,
  )
  const setScale = useCallback((value: number) => setStored(clampMobileControlScale(value)), [setStored])
  return { scale: clampMobileControlScale(stored), setScale }
}
