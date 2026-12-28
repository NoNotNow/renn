import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import GameTesterOverlay from '@/components/gameTester/GameTesterOverlay'
import GameTesterSaves from '@/components/gameTester/GameTesterSaves'
import GameTesterReportEditor from '@/components/gameTester/GameTesterReportEditor'
import { theme } from '@/config/theme'
import { gameTesterWorldHash, type GameTesterRestoreResult, type GameTesterSavePayload } from '@/gameTester/snapshot'
import { collectReferencedAssetIds } from '@/utils/collectReferencedAssetIds'
import type { RennWorld } from '@/types/world'
import type { GameTesterCameraSnapshot } from '@/gameTester/snapshot'
import type { GameTesterReportCaptureInput } from '@/gameTester/reports/types'
import { gameTesterReportStore } from '@/gameTester/reports/store'

interface PlayGameTesterControlsProps {
  hostRef: RefObject<HTMLDivElement>
  world: RennWorld
  worldId: string | null
  assets: Map<string, Blob>
  captureSnapshot: () => GameTesterSavePayload['snapshot'] | null
  captureWithPreview: () => Promise<{ payload: GameTesterSavePayload; preview: string | null }>
  captureMoment: () => Promise<GameTesterReportCaptureInput>
  restoreCamera: (camera: GameTesterCameraSnapshot) => boolean
  restore: (payload: GameTesterSavePayload, paused: boolean) => Promise<GameTesterRestoreResult>
  paused: boolean
  restoring: boolean
  onPausedChange: (paused: boolean) => void
}

/** Optional play tools. The game continues normally until the tester is opened. */
export default function PlayGameTesterControls({ hostRef, world, worldId, assets, captureSnapshot, captureWithPreview, captureMoment, restoreCamera, restore, paused, restoring, onPausedChange }: PlayGameTesterControlsProps) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(false)
  const [reportId, setReportId] = useState<string | null>(null)
  const reportIdRef = useRef<string | null>(null)
  const [captureVersion, setCaptureVersion] = useState(0)
  const [pauseAfterCapture, setPauseAfterCapture] = useState(true)
  const [capturing, setCapturing] = useState(false)
  const capturingRef = useRef(false)
  const worldGeneration = useRef(0)
  const [reportMessage, setReportMessage] = useState('')
  const selectReport = useCallback((id: string | null) => { reportIdRef.current = id; setReportId(id) }, [])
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
  useEffect(() => {
    worldGeneration.current++
    selectReport(null)
    setReportMessage('')
  }, [world, worldId, selectReport])

  // Open the latest draft after a reload when the tester is actually opened.
  useEffect(() => {
    if (!visible || reportIdRef.current) return
    let active = true
    void gameTesterReportStore.list().then((reports) => {
      if (active && !reportIdRef.current && !capturingRef.current) {
        const draft = reports.find((report) => report.status === 'draft' && report.worldId === identity?.worldId)
        if (draft) selectReport(draft.id)
      }
    }).catch(() => { /* Storage errors are shown when a report is requested. */ })
    return () => { active = false }
  }, [visible, identity, selectReport])

  const recordReport = useCallback(async (append: boolean) => {
    if (capturingRef.current || restoring) return
    capturingRef.current = true
    const generation = worldGeneration.current
    setCapturing(true)
    setVisible(true)
    setReportMessage('')
    if (document.pointerLockElement) document.exitPointerLock?.()
    try {
      const capture = await captureMoment()
      if (pauseAfterCapture) onPausedChange(true)
      const existing = append ? reportIdRef.current : null
      const report = existing
        ? await gameTesterReportStore.addCapture(existing, capture)
        : await gameTesterReportStore.createDraft(capture)
      if (generation !== worldGeneration.current) return
      selectReport(report.id)
      setCaptureVersion((version) => version + 1)
      setReportMessage(capture.screenshot ? 'Capture saved.' : 'Capture saved without a screenshot.')
      setVisible(true)
    } catch (error) {
      setReportMessage(`Could not save capture. ${error instanceof Error ? error.message : String(error)}`)
      setVisible(true)
    } finally { capturingRef.current = false; setCapturing(false) }
  }, [captureMoment, onPausedChange, pauseAfterCapture, restoring, selectReport])

  const toggle = useCallback(() => {
    setVisible((open) => !open)
    if (document.pointerLockElement) document.exitPointerLock?.()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || (event.code !== 'KeyT' && event.code !== 'KeyR')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) {
        if (event.code === 'KeyR') void recordReport(false)
        else toggle()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [toggle, recordReport])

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
          <section aria-label="Problem reporting" style={{ display: 'grid', gap: 6, marginTop: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <button type="button" aria-keyshortcuts="Alt+Shift+R" disabled={capturing || restoring} onClick={() => void recordReport(false)}>
                {capturing ? 'Capturing…' : 'Report problem'}
              </button>
              <label><input type="checkbox" checked={pauseAfterCapture} onChange={(event) => setPauseAfterCapture(event.target.checked)} /> Pause after capture</label>
            </div>
            {reportMessage && <div role="status">{reportMessage}</div>}
            {reportId && <GameTesterReportEditor reportId={reportId} captureVersion={captureVersion}
              onAddCapture={() => void recordReport(true)} onRestoreCamera={(camera) => {
                onPausedChange(true)
                setReportMessage(restoreCamera(camera) ? 'Perspective restored. Game paused.' : 'Could not restore this perspective.')
              }} onClose={() => selectReport(null)} />}
          </section>
          {reportId ? <details style={{ marginTop: 10 }}>
            <summary style={{ cursor: 'pointer' }}>Saved games</summary>
            <GameTesterSaves capture={capture} captureWithPreview={captureWithPreview} restore={restore} currentIdentity={identity} />
          </details> : <GameTesterSaves capture={capture} captureWithPreview={captureWithPreview} restore={restore} currentIdentity={identity} />}
        </GameTesterOverlay>
      )}
    </>
  )
}
