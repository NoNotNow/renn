import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react'
import GameTesterOverlay from '@/components/gameTester/GameTesterOverlay'
import GameTesterSaves from '@/components/gameTester/GameTesterSaves'
import { theme } from '@/config/theme'
import { gameTesterWorldHash, type GameTesterRestoreResult, type GameTesterSavePayload } from '@/gameTester/snapshot'
import { collectReferencedAssetIds } from '@/utils/collectReferencedAssetIds'
import type { RennWorld } from '@/types/world'

interface PlayGameTesterControlsProps {
  hostRef: RefObject<HTMLDivElement>
  world: RennWorld
  worldId: string | null
  assets: Map<string, Blob>
  captureSnapshot: () => GameTesterSavePayload['snapshot'] | null
  restore: (payload: GameTesterSavePayload, paused: boolean) => Promise<GameTesterRestoreResult>
  paused: boolean
  restoring: boolean
  onPausedChange: (paused: boolean) => void
}

/** Optional play tools. The game continues normally until the tester is opened. */
export default function PlayGameTesterControls({ hostRef, world, worldId, assets, captureSnapshot, restore, paused, restoring, onPausedChange }: PlayGameTesterControlsProps) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(false)
  const identity = useMemo(() => {
    if (!visible) return undefined
    const worldHash = gameTesterWorldHash(world)
    return { worldId: worldId ?? `document:${worldHash}`, worldHash,
      buildId: typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : null }
  }, [visible, world, worldId])
  const capture = useCallback((): GameTesterSavePayload | null => {
    const snapshot = captureSnapshot()
    if (!snapshot) return null
    const referenced = collectReferencedAssetIds(world)
    return { world, assets: new Map([...assets].filter(([id]) => referenced.has(id))), snapshot }
  }, [assets, captureSnapshot, world])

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
          Game Tester{paused ? ' · Paused' : ''}
        </button>
      )}
      {target && (
        <GameTesterOverlay portalTarget={target} visible={visible} onHide={() => setVisible(false)}>
          {restoring && <div role="status">Restoring game…</div>}
          {paused && !restoring && <button type="button" onClick={() => onPausedChange(false)}>Resume game</button>}
          <GameTesterSaves capture={capture} restore={restore} currentIdentity={identity} />
        </GameTesterOverlay>
      )}
    </>
  )
}
