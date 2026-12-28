import { useCallback, useRef, useState, type ReactNode } from 'react'
import WorkspaceFloatingDrawer from '@/components/workspace/WorkspaceFloatingDrawer'
import type { StoredDrawerLayout } from '@/components/workspace/floatingDrawerLayout'
import { theme } from '@/config/theme'
import { DEFAULT_GAME_TESTER_LAYOUT, readGameTesterLayout, writeGameTesterLayout, type GameTesterLayout } from './gameTesterLayout'

export interface GameTesterOverlayProps {
  portalTarget: Element
  visible: boolean
  onHide: () => void
  children?: ReactNode
}

export default function GameTesterOverlay({ portalTarget, visible, onHide, children }: GameTesterOverlayProps) {
  const [layout, setLayout] = useState(readGameTesterLayout)
  const layoutRef = useRef(layout)
  const [resetVersion, setResetVersion] = useState(0)

  const updateLayout = useCallback((patch: Partial<GameTesterLayout>) => {
    const next = { ...layoutRef.current, ...patch }
    layoutRef.current = next
    setLayout(next)
    writeGameTesterLayout(next)
  }, [])

  const updateGeometry = useCallback((geometry: StoredDrawerLayout) => {
    updateLayout(geometry)
  }, [updateLayout])

  const resetLayout = () => {
    updateLayout(DEFAULT_GAME_TESTER_LAYOUT)
    setResetVersion((version) => version + 1)
  }

  if (!visible) return null

  return (
    <WorkspaceFloatingDrawer
      key={resetVersion}
      title="Game Tester"
      testId="game-tester-panel"
      panelDataAttribute="game-tester-panel"
      portalTarget={portalTarget}
      onClose={onHide}
      closeTitle="Hide Game Tester"
      width={DEFAULT_GAME_TESTER_LAYOUT.width}
      initialLayout={layout}
      onLayoutChange={updateGeometry}
      resizable
      fitHost
      collapsed={layout.collapsed}
      opacity={layout.opacity}
      isolateInput
      minWidth={230}
      minHeight={110}
      maxResizeHeight={100000}
      zIndex={theme.zIndex.overlay}
      headerExtra={(
        <button
          type="button"
          aria-label={layout.collapsed ? 'Expand Game Tester' : 'Minimize Game Tester'}
          aria-expanded={!layout.collapsed}
          style={{ background: 'transparent', color: theme.text.muted, border: 0, cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '0 4px' }}
          onClick={() => updateLayout({ collapsed: !layout.collapsed })}
        >
          {layout.collapsed ? '+' : '−'}
        </button>
      )}
    >
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          Opacity
          <input
            aria-label="Overlay opacity"
            type="range"
            min={0.35}
            max={1}
            step={0.05}
            value={layout.opacity}
            onChange={(event) => updateLayout({ opacity: Number(event.target.value) })}
          />
        </label>
        <button type="button" onClick={resetLayout}>Reset layout</button>
      </div>
      {children}
    </WorkspaceFloatingDrawer>
  )
}
