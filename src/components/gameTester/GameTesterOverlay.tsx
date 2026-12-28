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
  const [settingsOpen, setSettingsOpen] = useState(false)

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
      title="Spieltester"
      testId="game-tester-panel"
      panelDataAttribute="game-tester-panel"
      portalTarget={portalTarget}
      onClose={onHide}
      closeTitle="Spieltester ausblenden"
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
      headerExtra={<>
        <button type="button" aria-label="Layout einstellen" aria-expanded={settingsOpen}
          title="Layout einstellen" onPointerDown={(event) => event.stopPropagation()}
          onClick={() => setSettingsOpen((open) => !open)}
          style={{ background: 'transparent', color: theme.text.muted, border: 0, cursor: 'pointer', fontSize: 16, padding: '0 4px' }}>…</button>
        <button
          type="button"
          aria-label={layout.collapsed ? 'Spieltester aufklappen' : 'Spieltester minimieren'}
          aria-expanded={!layout.collapsed}
          onPointerDown={(event) => event.stopPropagation()}
          style={{ background: 'transparent', color: theme.text.muted, border: 0, cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '0 4px' }}
          onClick={() => updateLayout({ collapsed: !layout.collapsed })}
        >
          {layout.collapsed ? '+' : '−'}
        </button>
      </>}
    >
      {settingsOpen && <div aria-label="Layout einstellen" onKeyDown={(event) => { if (event.key === 'Escape') setSettingsOpen(false) }}
        style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingBottom: 8 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          Deckkraft
          <input
            aria-label="Deckkraft des Fensters"
            type="range"
            min={0.35}
            max={1}
            step={0.05}
            value={layout.opacity}
            onChange={(event) => updateLayout({ opacity: Number(event.target.value) })}
          />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          Schriftgröße
          <input aria-label="Größe der Anzeige" type="range" min={0.8} max={1.5} step={0.1} value={layout.zoom}
            onChange={(event) => updateLayout({ zoom: Number(event.target.value) })} />
        </label>
        <button type="button" onClick={resetLayout}>Layout zurücksetzen</button>
        <button type="button" onClick={() => setSettingsOpen(false)}>Fertig</button>
      </div>}
      <div style={{ zoom: layout.zoom, minWidth: 0 }}>{children}</div>
    </WorkspaceFloatingDrawer>
  )
}
