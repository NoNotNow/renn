import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { theme } from '@/config/theme'
import type { CSSProperties } from 'react'
import './SceneToolsToolbar.css'

export function SceneToolsToolbar({
  performanceEnabled,
  onTogglePerformance,
  minimapVisible,
  onToggleMinimap,
}: {
  performanceEnabled: boolean
  onTogglePerformance: () => void
  minimapVisible: boolean
  onToggleMinimap: () => void
}) {
  const [expanded, setExpanded] = useLocalStorageState('sceneToolsToolbarExpanded', true)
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
          title="Reduce resolution and disable shadows" onClick={onTogglePerformance}>
          <span className="scene-tools-indicator" aria-hidden />Performance
        </button>
        <button type="button" aria-label="Minimap" aria-pressed={minimapVisible} onClick={onToggleMinimap}>
          <span className="scene-tools-indicator" aria-hidden />Minimap
        </button>
      </>}
      <button type="button" className="scene-tools-disclosure" aria-expanded={expanded}
        aria-label={expanded ? 'Collapse scene tools' : 'Expand scene tools'}
        onClick={() => setExpanded(value => !value)}>
        <span aria-hidden>{expanded ? '›' : '‹'}</span>
      </button>
    </div>
  )
}
