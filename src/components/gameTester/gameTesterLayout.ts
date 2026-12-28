import type { StoredDrawerLayout } from '@/components/workspace/floatingDrawerLayout'

export const GAME_TESTER_LAYOUT_COOKIE = 'rennGameTesterLayout'
export interface GameTesterLayout extends Required<StoredDrawerLayout> {
  opacity: number
  zoom: number
  collapsed: boolean
}

export const DEFAULT_GAME_TESTER_LAYOUT: GameTesterLayout = {
  x: 16,
  y: 64,
  width: 430,
  height: 510,
  opacity: 0.95,
  zoom: 1,
  collapsed: false,
}

export function readGameTesterLayout(): GameTesterLayout {
  try {
    const cookie = document.cookie.split('; ').find((part) => part.startsWith(`${GAME_TESTER_LAYOUT_COOKIE}=`))
    if (!cookie) return { ...DEFAULT_GAME_TESTER_LAYOUT }
    const parsed: Partial<GameTesterLayout> = JSON.parse(decodeURIComponent(cookie.slice(GAME_TESTER_LAYOUT_COOKIE.length + 1)))
    const finite = (value: unknown, fallback: number, min: number, max: number) =>
      typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
    return {
      x: finite(parsed.x, DEFAULT_GAME_TESTER_LAYOUT.x, 0, 100000),
      y: finite(parsed.y, DEFAULT_GAME_TESTER_LAYOUT.y, 0, 100000),
      width: finite(parsed.width, DEFAULT_GAME_TESTER_LAYOUT.width, 1, 100000),
      height: finite(parsed.height, DEFAULT_GAME_TESTER_LAYOUT.height, 1, 100000),
      opacity: finite(parsed.opacity, DEFAULT_GAME_TESTER_LAYOUT.opacity, 0.35, 1),
      zoom: finite(parsed.zoom, DEFAULT_GAME_TESTER_LAYOUT.zoom, 0.8, 1.5),
      collapsed: parsed.collapsed === true,
    }
  } catch {
    return { ...DEFAULT_GAME_TESTER_LAYOUT }
  }
}

export function writeGameTesterLayout(layout: GameTesterLayout): void {
  try {
    document.cookie = `${GAME_TESTER_LAYOUT_COOKIE}=${encodeURIComponent(JSON.stringify(layout))}; max-age=31536000; path=/; SameSite=Lax`
  } catch {
    // Layout remains usable if cookies are disabled.
  }
}
