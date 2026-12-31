import type { AvatarFocusSnapshot } from '@/types/world'

const COOKIE = 'rennTerraceCamera'

export function readTerraceCameraCookie(cookie: string, target: string): AvatarFocusSnapshot | null {
  try {
    const value = cookie.split(';').map(part => part.trim()).find(part => part.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1)
    if (!value) return null
    const s = JSON.parse(decodeURIComponent(value)) as AvatarFocusSnapshot
    if (s.target !== target || !['free', 'follow', 'top', 'front', 'right'].includes(s.control) ||
      !['firstPerson', 'thirdPerson', 'follow', 'tracking', 'fluid'].includes(s.mode) ||
      ![s.orbitYaw, s.orbitPitch, s.orbitDistance].every(Number.isFinite) ||
      (s.targetVerticalAngle !== undefined && !Number.isFinite(s.targetVerticalAngle))) return null
    return s
  } catch { return null }
}

export function formatTerraceCameraCookie(snapshot: AvatarFocusSnapshot): string {
  return `${COOKIE}=${encodeURIComponent(JSON.stringify(snapshot))}; max-age=31536000; path=/; SameSite=Lax`
}
