import type { GameTesterSpeedFactor } from '@/runtime/sceneFrameLoop'

/** German label for a Zeitlupe factor: `1x`, `0,5x`, `0,25x`, `0,1x`. */
export function gameTesterSpeedLabel(speed: GameTesterSpeedFactor): string {
  return `${speed === 1 ? '1' : String(speed).replace('.', ',')}x`
}
