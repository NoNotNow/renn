import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import './gameTesterUi.css'
import GameTesterOverlay from '@/components/gameTester/GameTesterOverlay'
import GameTesterSaves from '@/components/gameTester/GameTesterSaves'
import GameTesterReportEditor from '@/components/gameTester/GameTesterReportEditor'
import GameTesterReportList from '@/components/gameTester/GameTesterReportList'
import GameTesterRetestPanel, { type GameTesterRetestResultInput } from '@/components/gameTester/GameTesterRetestPanel'
import GameTesterSimControls from '@/components/gameTester/GameTesterSimControls'
import GameTesterTabs, { type GameTesterTab } from '@/components/gameTester/GameTesterTabs'
import { GameTesterDialogHost, GameTesterProgress, GameTesterProgressDialog } from './GameTesterDialog'
import type { GameTesterSession } from '@/components/gameTester/useGameTesterSession'
import { theme } from '@/config/theme'
import { gameTesterWorldHash, type GameTesterSavePayload } from '@/gameTester/snapshot'
import { collectReferencedAssetIds } from '@/utils/collectReferencedAssetIds'
import type { GameTesterReportCaptureInput, GameTesterReportCaptureView, GameTesterReportRetestView } from '@/gameTester/reports/types'
import { gameTesterReportStore } from '@/gameTester/reports/store'
import { checkGameTesterRetestIdentity } from '@/gameTester/reports/retestSafety'
import { gameTesterError, gameTesterMessage } from '@/gameTester/german'
import { GAME_TESTER_SPEED_DEFAULT } from '@/runtime/sceneFrameLoop'
import {
  copyGameTesterText, downloadGameTesterArchive, exportGameTesterReports, gameTesterAgentPrompt,
  handoffGameTesterReport, readGameTesterReports,
} from '@/gameTester/reports/handoff'

export interface GameTesterControlsProps {
  /** Shared tester session (panel state, capture helpers, restore state machine). */
  session: GameTesterSession
  /** Scene container that hosts and bounds the floating panel; it stays inside fullscreen. */
  hostRef: RefObject<HTMLDivElement>
}

type LoadedRetest = { reportId: string; captureId: string; generation: number; worldKey: string; world: GameTesterSession['world'] }

/** Optional tester tools. The game continues normally until the tester is opened. */
export default function GameTesterControls({ session, hostRef }: GameTesterControlsProps) {
  const {
    world, assets, worldId, captureSnapshot, captureWithPreview, captureMoment, restoreCamera, restore,
    paused, setPaused: onPausedChange, restoring, generation, getRestoreGeneration, speed, setSpeed: onSpeedChange, step: onStep,
    open: visible, setOpen: setVisible, toggle,
  } = session
  const [target, setTarget] = useState<HTMLDivElement | null>(null)
  const [reportId, setReportId] = useState<string | null>(null)
  const reportIdRef = useRef<string | null>(null)
  const [retestOpen, setRetestOpen] = useState(false)
  const [retestData, setRetestData] = useState<{ originals: GameTesterReportCaptureView[]; history: GameTesterReportRetestView[] } | null>(null)
  const [retestError, setRetestError] = useState('')
  const [retestRefresh, setRetestRefresh] = useState(0)
  const retestLoaded = useRef<LoadedRetest | null>(null)
  const [loadedRetest, setLoadedRetestState] = useState<LoadedRetest | null>(null)
  const setLoadedRetest = useCallback((loaded: LoadedRetest | null) => {
    retestLoaded.current = loaded
    setLoadedRetestState(loaded)
  }, [])
  const captureOwners = useRef(new WeakMap<GameTesterReportCaptureInput, LoadedRetest>())
  const [captureVersion, setCaptureVersion] = useState(0)
  const [pauseAfterCapture, setPauseAfterCapture] = useState(true)
  const [capturing, setCapturing] = useState(false)
  const capturingRef = useRef(false)
  const worldGeneration = useRef(0)
  const lastWorldIdentity = useRef<{ worldId: string; worldHash: string } | null>(null)
  const [reportMessage, setReportMessage] = useState('')
  const [handoffText, setHandoffText] = useState('')
  const [handoffMessage, setHandoffMessage] = useState('')
  const [activeTab, setActiveTab] = useState<GameTesterTab>('recording')
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<GameTesterTab>>(() => new Set(['recording']))
  const openTab = useCallback((tab: GameTesterTab) => {
    setActiveTab(tab)
    setVisitedTabs(previous => previous.has(tab) ? previous : new Set([...previous, tab]))
  }, [])
  const handoffPaths = useRef(new Map<string, string>())
  const selectReport = useCallback((id: string | null) => {
    if (reportIdRef.current !== id) {
      setRetestOpen(false)
      setRetestData(null)
      setLoadedRetest(null)
    }
    reportIdRef.current = id
    setReportId(id)
  }, [setLoadedRetest])
  const identity = useMemo(() => {
    if (!visible) return undefined
    const worldHash = gameTesterWorldHash(world)
    return { worldId: worldId ?? `document:${worldHash}`, worldHash,
      buildId: typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : null }
  }, [visible, world, worldId])
  const worldKey = identity ? JSON.stringify([identity.worldId, identity.worldHash]) : null
  const worldKeyRef = useRef(worldKey)
  worldKeyRef.current = worldKey
  const worldRef = useRef(world)
  worldRef.current = world
  const ownsRetest = (loaded: LoadedRetest | null): loaded is LoadedRetest =>
    !!loaded && retestLoaded.current === loaded && loaded.reportId === reportIdRef.current &&
    loaded.generation === getRestoreGeneration() && loaded.worldKey === worldKeyRef.current && loaded.world === worldRef.current
  const capture = useCallback((): GameTesterSavePayload | null => {
    const snapshot = captureSnapshot()
    if (!snapshot) return null
    const referenced = collectReferencedAssetIds(world)
    return { world, assets: new Map([...assets].filter(([id]) => referenced.has(id))), snapshot }
  }, [assets, captureSnapshot, world])

  useEffect(() => { setTarget(hostRef.current) }, [hostRef])
  // Zeitlupe belongs to the open tester: a closed panel never changes the running simulation speed.
  useEffect(() => {
    if (!visible && speed !== GAME_TESTER_SPEED_DEFAULT) onSpeedChange(GAME_TESTER_SPEED_DEFAULT)
  }, [visible, speed, onSpeedChange])
  useEffect(() => {
    if (!identity) return
    const previous = lastWorldIdentity.current
    lastWorldIdentity.current = { worldId: identity.worldId, worldHash: identity.worldHash }
    if (!previous || (previous.worldId === identity.worldId && previous.worldHash === identity.worldHash)) return
    worldGeneration.current++
    selectReport(null)
    setReportMessage('')
  }, [identity, selectReport])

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

  useEffect(() => {
    if (!retestOpen || !reportId || !visible) return
    let active = true
    setRetestError('')
    void Promise.all([gameTesterReportStore.loadEditor(reportId), gameTesterReportStore.listRetests(reportId)])
      .then(([{ captures }, history]) => { if (active) setRetestData({ originals: captures, history }) })
      .catch(error => { if (active) setRetestError(`Nachtest konnte nicht geöffnet werden. ${gameTesterError(error)}`) })
    return () => { active = false }
  }, [retestOpen, reportId, visible, captureVersion, retestRefresh])

  const retestCompatibility = useMemo(() => {
    if (!identity || !retestData) return {}
    return Object.fromEntries(retestData.originals.map(original => {
      const saved = original.snapshotIdentity
      if (!saved) return [original.id, { allowed: false, message: 'Die alte Aufnahme enthält keine prüfbaren Angaben.' }]
      const check = checkGameTesterRetestIdentity({
        worldId: saved.worldId, worldHash: saved.worldHash, buildId: saved.buildId, version: saved.version,
        tick: original.tick, runtimeStateRedacted: saved.privacyRedacted,
      }, identity)
      return [original.id, { allowed: check.ok, requiresConfirmation: check.requiresConfirmation,
        message: [...check.reasons, ...check.warnings].join(' ') || undefined }]
    }))
  }, [identity, retestData])

  const loadRetestOriginal = async (captureId: string, _confirmed: boolean) => {
    const id = reportIdRef.current
    if (!id || !identity || restoring) throw new Error('Das Spiel ist noch nicht bereit.')
    const startingGeneration = getRestoreGeneration()
    const startingWorldKey = worldKey
    setLoadedRetest(null)
    const original = await gameTesterReportStore.loadCapture(id, captureId)
    if (reportIdRef.current !== id) throw new Error('Der Bericht wurde gewechselt.')
    if (getRestoreGeneration() !== startingGeneration || worldKeyRef.current !== startingWorldKey || worldRef.current !== world) {
      throw new Error('Das Spiel hat sich geändert. Lade die alte Situation noch einmal.')
    }
    const referenced = collectReferencedAssetIds(world)
    const currentAssets = new Map([...assets].filter(([assetId]) => referenced.has(assetId)))
    const result = await restore({ world, assets: currentAssets, snapshot: { ...original.payload.snapshot, worldId: identity.worldId } }, true)
    if (reportIdRef.current !== id) throw new Error('Der Bericht wurde gewechselt.')
    if (getRestoreGeneration() !== startingGeneration + 1 || worldKeyRef.current !== startingWorldKey) {
      throw new Error('Das Spiel hat sich geändert. Lade die alte Situation noch einmal.')
    }
    setLoadedRetest({ reportId: id, captureId, generation: startingGeneration + 1, worldKey: startingWorldKey!, world: worldRef.current })
    onPausedChange(true)
    return { message: 'Die alte Situation ist geladen. Das Spiel ist pausiert.',
      warnings: result.warnings.map(gameTesterMessage) }
  }

  const captureRetest = async () => {
    const loaded = retestLoaded.current
    if (!ownsRetest(loaded)) throw new Error('Das Spiel hat sich geändert. Lade die alte Situation noch einmal.')
    const capture = await captureMoment()
    if (!ownsRetest(loaded)) throw new Error('Das Spiel hat sich geändert. Lade die alte Situation noch einmal.')
    captureOwners.current.set(capture, loaded)
    return capture
  }

  const saveRetest = async ({ originalCaptureId, outcome, note, capture }: GameTesterRetestResultInput) => {
    const loaded = retestLoaded.current
    if (!ownsRetest(loaded) || loaded.captureId !== originalCaptureId || captureOwners.current.get(capture) !== loaded) {
      throw new Error('Das Spiel hat sich geändert. Lade die alte Situation noch einmal.')
    }
    await gameTesterReportStore.addRetest(loaded.reportId, originalCaptureId, capture, outcome, note)
    if (!ownsRetest(loaded)) return
    setCaptureVersion(version => version + 1)
  }

  const recordReport = useCallback(async (append: boolean, requestedId?: string): Promise<boolean> => {
    if (capturingRef.current || restoring) return false
    capturingRef.current = true
    const generation = worldGeneration.current
    setCapturing(true)
    openTab('recording')
    setVisible(true)
    setReportMessage('')
    if (document.pointerLockElement) document.exitPointerLock?.()
    try {
      const capture = await captureMoment()
      if (pauseAfterCapture) onPausedChange(true)
      const existing = append ? requestedId ?? reportIdRef.current : null
      const report = existing
        ? await gameTesterReportStore.addCapture(existing, capture)
        : await gameTesterReportStore.createDraft(capture)
      if (generation !== worldGeneration.current) return false
      selectReport(report.id)
      setCaptureVersion((version) => version + 1)
      setReportMessage(capture.screenshot ? 'Bild gespeichert.' : 'Aufnahme ohne Bild gespeichert.')
      setVisible(true)
      return true
    } catch (error) {
      const { gameTesterError } = await import('@/gameTester/german')
      setReportMessage(`Aufnahme konnte nicht gespeichert werden. ${gameTesterError(error)}`)
      setVisible(true)
      return false
    } finally { capturingRef.current = false; setCapturing(false) }
  }, [captureMoment, onPausedChange, pauseAfterCapture, restoring, selectReport, setVisible, openTab])

  const exportReports = async (ids: string[]) => {
    const { blob, filename } = await exportGameTesterReports(ids)
    downloadGameTesterArchive(blob, filename)
  }

  const importReports = async (file: File) => {
    const reports = await readGameTesterReports(file)
    const imported: string[] = []
    try {
      for (const { report, captures, retests } of reports) {
        const copy = await gameTesterReportStore.importReport(report, captures)
        imported.push(copy.id)
        for (const retest of retests) {
          const index = report.captureIds.indexOf(retest.originalCaptureId)
          const originalId = copy.captureIds[index]
          if (!originalId) throw new Error('Das Original für den Nachtest fehlt.')
          await gameTesterReportStore.addRetest(copy.id, originalId, retest, retest.outcome, retest.note, { createdAt: retest.createdAt })
        }
      }
    } catch (error) {
      await Promise.all(imported.map((id) => gameTesterReportStore.remove(id).catch(() => undefined)))
      throw error
    }
    setCaptureVersion((version) => version + 1)
  }

  const showCopy = async (text: string) => {
    setHandoffText(text)
    const copied = await copyGameTesterText(text)
    setHandoffMessage(copied ? 'In die Zwischenablage kopiert.' : 'Bitte den Text im Feld kopieren.')
  }

  const handoffReports = async (ids: string[]) => {
    setHandoffText('')
    setHandoffMessage('')
    const paths: string[] = []
    const unavailable: string[] = []
    for (const id of ids) {
      const { blob } = await exportGameTesterReports([id])
      const path = await handoffGameTesterReport(blob)
      if (!path) { unavailable.push(id); continue }
      handoffPaths.current.set(id, path)
      paths.push(path)
      await gameTesterReportStore.update(id, { status: 'handedOff' })
    }
    if (unavailable.length) {
      await exportReports(unavailable)
      setHandoffMessage('Die lokale Übergabe ist nicht verfügbar. Du kannst die Berichte als ZIP herunterladen.')
    }
    if (paths.length) {
      const text = paths.join('\n')
      setHandoffText(text)
      const copied = await copyGameTesterText(text)
      setHandoffMessage(copied ? 'Übergabepfad kopiert.' : 'Bitte den Übergabepfad aus dem Feld kopieren.')
    }
    setCaptureVersion((version) => version + 1)
  }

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
          title="Spieltester öffnen (Alt+Umschalt+T)"
          onClick={toggle}
          onKeyDown={(event) => event.stopPropagation()}
          style={{
            position: 'absolute', right: 12, bottom: 12, zIndex: theme.zIndex.floatingDialog,
            padding: '7px 12px', borderRadius: 6, cursor: 'pointer',
            color: theme.text.primary, background: theme.bg.panel,
            border: `1px solid ${theme.border.default}`, fontSize: 12,
          }}
        >
          Spieltester{paused ? ' · Pausiert' : ''}
        </button>
      )}
      {target && (
        <GameTesterDialogHost.Provider value={target}>
        <GameTesterOverlay portalTarget={target} visible={visible} onHide={() => setVisible(false)}>
          <div className="game-tester-ui" style={{
            '--tester-panel': theme.bg.panel, '--tester-surface': theme.bg.surface,
            '--tester-border': theme.border.default, '--tester-text': theme.text.primary,
            '--tester-muted': theme.text.muted, '--tester-accent': theme.text.accentBlue,
            '--tester-primary': theme.button.apply, '--tester-primary-border': theme.button.applyBorder,
            '--tester-running': theme.status.enabled, '--tester-paused': theme.text.warning,
          } as CSSProperties}>
            <GameTesterSimControls paused={paused} restoring={restoring} speed={speed}
              onPausedChange={onPausedChange} onSpeedChange={onSpeedChange} onStep={onStep} />
            <GameTesterTabs active={activeTab} visited={visitedTabs} onChange={openTab} panels={{
              recording: <section aria-label="Problem melden" className="game-tester-recording">
                <div className="game-tester-intro">
                  <h3>Problem aufnehmen</h3>
                  <p>Halte die aktuelle Spielsituation für einen Bericht fest.</p>
                </div>
                <div className="game-tester-record-actions">
                  <button type="button" className="game-tester-primary" aria-keyshortcuts="Alt+Shift+R" disabled={capturing || restoring} onClick={() => void recordReport(false)}>
                    {capturing ? 'Bild wird aufgenommen …' : 'Problem melden'}
                  </button>
                  <label><input type="checkbox" checked={pauseAfterCapture} onChange={(event) => setPauseAfterCapture(event.target.checked)} /> Danach pausieren</label>
                </div>
                {capturing && <GameTesterProgress>Bild wird aufgenommen …</GameTesterProgress>}
                {reportMessage && <div role="status">{reportMessage}</div>}
                {reportId && !retestOpen && <>
                  <button type="button" onClick={() => {
                    setLoadedRetest(null)
                    setRetestData(null)
                    setReportMessage('')
                    setRetestOpen(true)
                  }}>Nachtesten</button>
                  <GameTesterReportEditor reportId={reportId} captureVersion={captureVersion}
                    onAddCapture={() => void recordReport(true)} onRestoreCamera={(camera) => {
                      onPausedChange(true)
                      setReportMessage(restoreCamera(camera) ? 'Kamera wiederhergestellt. Spiel pausiert.' : 'Kamera konnte nicht wiederhergestellt werden.')
                    }} onClose={() => selectReport(null)} />
                </>}
                {reportId && retestOpen && identity && <>
                  {retestError ? <div role="alert">{retestError} <button type="button" onClick={() => setRetestRefresh(v => v + 1)}>Noch einmal versuchen</button>
                    <button type="button" onClick={() => { setRetestOpen(false); setLoadedRetest(null) }}>Zurück zum Bericht</button></div>
                    : !retestData ? <div role="status">Nachtest wird geöffnet …</div>
                    : <GameTesterRetestPanel reportId={reportId} originals={retestData.originals} history={retestData.history}
                      currentIdentity={identity} compatibility={retestCompatibility} disabled={restoring}
                      loadedCaptureId={loadedRetest?.generation === generation && ownsRetest(loadedRetest) ? loadedRetest.captureId : null}
                      onLoadOriginal={loadRetestOriginal} onCapture={captureRetest} onSaveResult={saveRetest}
                      onClose={() => { setRetestOpen(false); setLoadedRetest(null) }} />}
                </>}
              </section>,
              saves: <GameTesterSaves capture={capture} captureWithPreview={captureWithPreview} restore={restore} currentIdentity={identity} />,
              reports: <>
                <GameTesterReportList disabled={capturing || restoring} refreshVersion={captureVersion}
                  onOpenReport={(id) => { selectReport(id); setReportMessage(''); openTab('recording') }}
                  onAddCapture={async (id) => {
                    if (!await recordReport(true, id)) throw new Error('Das Bild konnte nicht gespeichert werden.')
                  }}
                  onExport={exportReports} onImport={importReports} onHandoff={handoffReports}
                  onCopyPrompt={(id) => showCopy(gameTesterAgentPrompt(handoffPaths.current.get(id)))}
                  onDeleted={(ids) => { if (reportIdRef.current && ids.includes(reportIdRef.current)) selectReport(null) }} />
                {handoffText && <div style={{ display: 'grid', gap: 4, marginTop: 6 }}>
                  <label htmlFor="game-tester-handoff-text">Übergabepfad oder Agent-Auftrag</label>
                  <textarea id="game-tester-handoff-text" aria-label="Übergabepfad" readOnly value={handoffText} onFocus={(event) => event.target.select()} rows={3} />
                  <button type="button" onClick={() => void showCopy(handoffText)}>Noch einmal kopieren</button>
                </div>}
                {handoffMessage && <div role="status">{handoffMessage}</div>}
              </>,
            }} />
          </div>
        </GameTesterOverlay>
        {restoring && <GameTesterProgressDialog title="Spielstand laden">Spiel wird geladen …</GameTesterProgressDialog>}
        </GameTesterDialogHost.Provider>
      )}
    </>
  )
}
