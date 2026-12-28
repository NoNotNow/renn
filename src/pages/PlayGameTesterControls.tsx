import { useCallback, useEffect, useState, type RefObject } from 'react'
import GameTesterOverlay from '@/components/gameTester/GameTesterOverlay'
import { theme } from '@/config/theme'

/** Optional play tools. The game continues normally until the tester is opened. */
export default function PlayGameTesterControls({ hostRef }: { hostRef: RefObject<HTMLDivElement> }) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => { setTarget(hostRef.current) }, [hostRef])

  const toggle = useCallback(() => {
    setVisible((open) => !open)
    if (document.pointerLockElement) document.exitPointerLock?.()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.code !== 'KeyT' || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) toggle()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [toggle])

  return (
    <>
      {!visible && (
        <button
          type="button"
          aria-keyshortcuts="Alt+Shift+T"
          title="Game Tester öffnen (Alt+Shift+T)"
          onClick={toggle}
          onKeyDown={(event) => event.stopPropagation()}
          style={{
            position: 'absolute', right: 12, bottom: 12, zIndex: theme.zIndex.floatingDialog,
            padding: '7px 12px', borderRadius: 6, cursor: 'pointer',
            color: theme.text.primary, background: theme.bg.panel,
            border: `1px solid ${theme.border.default}`, fontSize: 12,
          }}
        >
          Game Tester
        </button>
      )}
      {target && (
        <GameTesterOverlay portalTarget={target} visible={visible} onHide={() => setVisible(false)}>
          <p>Game Tester ist aktiv. Mit Alt+Shift+T kannst du das Fenster ein- und ausblenden.</p>
        </GameTesterOverlay>
      )}
    </>
  )
}
