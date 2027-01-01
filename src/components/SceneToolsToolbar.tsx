import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { useTouchInputAvailable } from '@/hooks/useTouchInputAvailable'
import {
  MOBILE_CONTROL_SCALE_DEFAULT,
  MOBILE_CONTROL_SCALE_MAX,
  MOBILE_CONTROL_SCALE_MIN,
  MOBILE_CONTROL_SCALE_STEP,
  clampMobileControlScale,
  nextMobileControlScale,
} from '@/input/mobileKeyboard'
import { theme } from '@/config/theme'
import type { CSSProperties } from 'react'
import './SceneToolsToolbar.css'

export function SceneToolsToolbar({
  performanceEnabled,
  onTogglePerformance,
  minimapVisible,
  onToggleMinimap,
  controlScale = MOBILE_CONTROL_SCALE_DEFAULT,
  onControlScaleChange,
}: {
  performanceEnabled: boolean
  onTogglePerformance: () => void
  minimapVisible: boolean
  onToggleMinimap: () => void
  /** Size factor for the on-screen touch controls; the pads render from the same persisted value. */
  controlScale?: number
  onControlScaleChange?: (value: number) => void
}) {
  const [expanded, setExpanded] = useLocalStorageState('sceneToolsToolbarExpanded', true)
  const touchAvailable = useTouchInputAvailable()
  const scale = clampMobileControlScale(controlScale)
  const showControlSize = touchAvailable && onControlScaleChange !== undefined
  const canShrink = scale > MOBILE_CONTROL_SCALE_MIN + 1e-9
  const canGrow = scale < MOBILE_CONTROL_SCALE_MAX - 1e-9
  return (
    <div className="scene-tools-toolbar" role="toolbar" aria-label="Scene tools"
      style={{ '--tools-panel': theme.bg.panel, '--tools-border': theme.button.primaryBorder,
        '--tools-text': theme.text.primary, '--tools-hover': theme.button.primaryHover,
        '--tools-active': theme.status.enabled, '--tools-muted': theme.text.muted,
        '--tools-focus': theme.button.infoActiveBorder } as CSSProperties}
      onPointerDown={event => event.stopPropagation()}
      onMouseDown={event => event.preventDefault()}
      onKeyDown={event => {
        // Keep button activation from also triggering game actions. Other keys must reach scene shortcuts.
        if (event.key === ' ' || event.key === 'Enter') event.stopPropagation()
      }}>
      {expanded && <>
        <button type="button" aria-label="Performance mode" aria-pressed={performanceEnabled}
          title="Reduce resolution and disable shadows, point lights and spot lights" onClick={onTogglePerformance}>
          <span className="scene-tools-indicator" aria-hidden />Performance
        </button>
        <button type="button" aria-label="Minimap" aria-pressed={minimapVisible} onClick={onToggleMinimap}>
          <span className="scene-tools-indicator" aria-hidden />Minimap
        </button>
        {showControlSize && (
          <div className="scene-tools-control-size" role="group" aria-label="Touch controls size">
            <button type="button" aria-label="Smaller touch controls" title="Smaller touch controls"
              disabled={!canShrink}
              onClick={() => onControlScaleChange(nextMobileControlScale(scale, -MOBILE_CONTROL_SCALE_STEP))}>
              <span aria-hidden>−</span>
            </button>
            <span className="scene-tools-control-size-value" title="Touch controls size" aria-live="polite">
              {`${scale.toFixed(1)}x`}
            </span>
            <button type="button" aria-label="Larger touch controls" title="Larger touch controls"
              disabled={!canGrow}
              onClick={() => onControlScaleChange(nextMobileControlScale(scale, MOBILE_CONTROL_SCALE_STEP))}>
              <span aria-hidden>+</span>
            </button>
          </div>
        )}
      </>}
      <button type="button" className="scene-tools-disclosure" aria-expanded={expanded}
        aria-label={expanded ? 'Collapse scene tools' : 'Expand scene tools'}
        onClick={() => setExpanded(value => !value)}>
        <span aria-hidden>{expanded ? '›' : '‹'}</span>
      </button>
    </div>
  )
}
