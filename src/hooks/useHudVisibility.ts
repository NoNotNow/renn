import { useCallback, useMemo } from 'react'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { DEFAULT_HUD_VISIBILITY, resolveHudVisibility, type HudVisibility } from '@/runtime/hudVisibility'

export function useHudVisibility(defaultMinimap = DEFAULT_HUD_VISIBILITY.minimap) {
  const [stored, setStored] = useLocalStorageState<unknown>('gameHudVisibility', {
    ...DEFAULT_HUD_VISIBILITY, minimap: defaultMinimap,
  })
  const visibility = useMemo(() => resolveHudVisibility(stored), [stored])
  const toggle = useCallback((key: keyof HudVisibility) => {
    setStored((previous: unknown) => {
      const current = resolveHudVisibility(previous)
      return { ...current, [key]: !current[key] }
    })
  }, [setStored])
  return { visibility, toggle }
}
