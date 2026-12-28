import { theme } from '@/config/theme'
import { GAME_TESTER_SPEED_FACTORS, type GameTesterSpeedFactor } from '@/runtime/sceneFrameLoop'
import { gameTesterSpeedLabel } from './gameTesterSimLabels'

export interface GameTesterSimControlsProps {
  /** Simulation is held by the tester; **Schritt** is only possible then. */
  paused: boolean
  /** A save is being restored: the runtime is not ready for a step. */
  restoring: boolean
  /** Current Zeitlupe factor; 1x is the default. */
  speed: GameTesterSpeedFactor
  onPausedChange?: (paused: boolean) => void
  onSpeedChange: (speed: GameTesterSpeedFactor) => void
  /** Queues exactly one fixed simulation tick. */
  onStep: () => boolean
}

/**
 * Optional tester tools for the running simulation: **Schritt** advances one fixed tick while paused,
 * **Zeitlupe** slows the simulated time per real second (physics step stays the world's `fixedDt`).
 */
export default function GameTesterSimControls({ paused, restoring, speed, onPausedChange, onSpeedChange, onStep }: GameTesterSimControlsProps) {
  const canStep = paused && !restoring
  return (
    <section aria-label="Simulation" className="game-tester-simulation">
      {onPausedChange && <div className="game-tester-simulation-heading">
        <span className="game-tester-state"><span aria-hidden="true" className={paused ? 'is-paused' : 'is-running'} />
          {restoring ? 'Wird geladen' : paused ? 'Pausiert' : 'Läuft'}</span>
        <button type="button" disabled={restoring} onClick={() => onPausedChange(!paused)}>
          {paused ? 'Spiel fortsetzen' : 'Spiel pausieren'}
        </button>
      </div>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <button
          type="button"
          disabled={!canStep}
          title={canStep ? 'Genau einen Simulationsschritt ausführen' : 'Nur im pausierten Spiel möglich'}
          onClick={() => { onStep() }}
        >
          Schritt
        </button>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          Zeitlupe
          <select
            aria-label="Zeitlupe"
            value={String(speed)}
            title="Simulierte Zeit pro echter Sekunde. Gilt nur bei offenem Spieltester."
            onChange={(event) => {
              const next = GAME_TESTER_SPEED_FACTORS.find((factor) => String(factor) === event.target.value)
              if (next !== undefined) onSpeedChange(next)
            }}
          >
            {GAME_TESTER_SPEED_FACTORS.map((factor) => (
              <option key={factor} value={String(factor)}>{gameTesterSpeedLabel(factor)}</option>
            ))}
          </select>
        </label>
      </div>
      {!paused && <div className="game-tester-hint" style={{ color: theme.text.muted, fontSize: 11 }}>Schritt ist nur bei pausiertem Spiel möglich.</div>}
    </section>
  )
}
