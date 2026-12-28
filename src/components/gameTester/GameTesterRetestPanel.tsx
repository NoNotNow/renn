import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { sectionStyle, sectionTitleStyle, sidebarTextInputStyle } from '@/components/sharedStyles'
import { theme } from '@/config/theme'
import { gameTesterError, gameTesterMessage } from '@/gameTester/german'
import type { GameTesterIdentity } from '@/gameTester/saves/store'
import type { GameTesterReportCaptureInput, GameTesterReportCaptureView, GameTesterRetestOutcome } from '@/gameTester/reports/types'
import { GameTesterConfirmDialog, GameTesterProgress } from './GameTesterDialog'

export interface GameTesterRetestHistoryItem {
  id: string
  originalCaptureId: string
  outcome: GameTesterRetestOutcome
  note: string
  createdAt: string
  screenshot: Blob | null
  tick?: number
  buildId?: string | null
}

export interface GameTesterRetestCompatibility {
  allowed: boolean
  message?: string
  requiresConfirmation?: boolean
}

export interface GameTesterRetestResultInput {
  originalCaptureId: string
  outcome: GameTesterRetestOutcome
  note: string
  capture: GameTesterReportCaptureInput
}

export interface GameTesterRetestPanelProps {
  reportId: string
  originals: GameTesterReportCaptureView[]
  history: GameTesterRetestHistoryItem[]
  currentIdentity: GameTesterIdentity
  compatibility: Record<string, GameTesterRetestCompatibility>
  onLoadOriginal: (captureId: string, confirmed: boolean) => Promise<{ message?: string; warnings?: string[] }>
  onCapture: () => Promise<GameTesterReportCaptureInput>
  onSaveResult: (result: GameTesterRetestResultInput) => Promise<void>
  onClose: () => void
  disabled?: boolean
}

const outcomeLabels: Record<GameTesterRetestOutcome, string> = {
  fixed: 'Behoben', stillPresent: 'Weiterhin vorhanden', notReproducible: 'Nicht reproduzierbar',
}
const rowStyle = { display: 'flex', flexWrap: 'wrap' as const, gap: 6, alignItems: 'center' }
const metaStyle: CSSProperties = { fontSize: 11, color: theme.text.muted, overflowWrap: 'anywhere' }
const labelStyle: CSSProperties = { display: 'grid', gap: 4, fontSize: 12, color: theme.text.secondary }

function ScreenshotComparison({ title, screenshot, tick, date, missing }: {
  title: string; screenshot: Blob | null; tick?: number; date?: string; missing: string
}) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    setUrl(null)
    if (!screenshot) return
    const objectUrl = URL.createObjectURL(screenshot)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [screenshot])

  const previewStyle: CSSProperties = { width: '100%', aspectRatio: '16 / 9', objectFit: 'contain', borderRadius: 4, background: theme.bg.surface }
  return (
    <div style={{ display: 'grid', gap: 4, minWidth: 0 }}>
      <strong style={{ fontSize: 12 }}>{title}</strong>
      {url ? <img alt={title} src={url} style={previewStyle} />
        : <div style={{ ...previewStyle, display: 'grid', placeItems: 'center', textAlign: 'center', fontSize: 11, color: theme.text.muted }}>{missing}</div>}
      {tick !== undefined && <div style={metaStyle}>Schritt {tick}</div>}
      {date && <div style={metaStyle}>{new Date(date).toLocaleString('de-DE')}</div>}
    </div>
  )
}

function identityMatches(a: GameTesterIdentity, b: GameTesterIdentity): boolean {
  return a.worldId === b.worldId && a.worldHash === b.worldHash && a.buildId === b.buildId
}

type Operation = 'load' | 'capture' | 'save'

function RetestPanel({ originals, history, compatibility, currentIdentity, onLoadOriginal, onCapture, onSaveResult, onClose, disabled = false }: GameTesterRetestPanelProps) {
  const [selectedId, setSelectedId] = useState(originals[0]?.id ?? '')
  const selected = originals.find((capture) => capture.id === selectedId) ?? originals[0]
  const safety = selected ? compatibility[selected.id] : undefined
  const [confirmVersion, setConfirmVersion] = useState(false)
  const [loaded, setLoaded] = useState<{ id: string; identity: GameTesterIdentity } | null>(null)
  const [fresh, setFresh] = useState<GameTesterReportCaptureInput | null>(null)
  const [viewHistoryId, setViewHistoryId] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<GameTesterRetestOutcome | ''>('')
  const [note, setNote] = useState('')
  const [saved, setSaved] = useState(false)
  const [operation, setOperation] = useState<Operation | null>(null)
  const operationRef = useRef<Operation | null>(null)
  const mounted = useRef(false)
  const latestIdentity = useRef(currentIdentity)
  latestIdentity.current = currentIdentity
  const [message, setMessage] = useState('')
  const [warnings, setWarnings] = useState<string[]>([])
  const [error, setError] = useState('')

  const running = operation !== null || disabled
  const loadedHere = loaded?.id === selected?.id && !!loaded && identityMatches(loaded.identity, currentIdentity) && safety?.allowed === true
  const canLoad = !!selected && safety?.allowed === true
  const displayedHistory = history.find((result) => result.id === viewHistoryId)
  const displayedImage = displayedHistory ? displayedHistory.screenshot : fresh?.screenshot ?? null
  const displayedTick = displayedHistory ? displayedHistory.tick : fresh?.payload.snapshot.simulation.tick
  const displayedDate = displayedHistory ? displayedHistory.createdAt : fresh?.payload.snapshot.capturedAt

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  // A changed identity invalidates the open confirmation.
  useEffect(() => { setConfirmVersion(false) }, [selected?.id, currentIdentity.worldId, currentIdentity.worldHash, currentIdentity.buildId])

  const resetComparison = () => {
    setLoaded(null)
    setFresh(null)
    setViewHistoryId(null)
    setOutcome('')
    setNote('')
    setSaved(false)
    setConfirmVersion(false)
    setWarnings([])
    setMessage('')
    setError('')
  }

  const chooseOriginal = (id: string) => {
    resetComparison()
    setSelectedId(id)
  }

  const showHistory = (item: GameTesterRetestHistoryItem) => {
    chooseOriginal(item.originalCaptureId)
    setViewHistoryId(item.id)
  }

  const run = async (kind: Operation, action: () => Promise<void>) => {
    if (operationRef.current || disabled) return
    operationRef.current = kind
    setOperation(kind)
    setError('')
    setMessage('')
    try { await action() }
    catch (failure) { if (mounted.current) setError(gameTesterError(failure)) }
    finally {
      operationRef.current = null
      if (mounted.current) setOperation(null)
    }
  }

  const loadOriginal = (confirmed = false) => {
    if (!selected || !canLoad) return
    if (safety?.requiresConfirmation && !confirmed) { setConfirmVersion(true); return }
    setConfirmVersion(false)
    const captureId = selected.id
    // Prior results must never be attached to a newly loaded original or a failed load.
    setLoaded(null)
    setFresh(null)
    setViewHistoryId(null)
    setSaved(false)
    setOutcome('')
    setNote('')
    setWarnings([])
    void run('load', async () => {
      const result = await onLoadOriginal(captureId, confirmed)
      if (!mounted.current) return
      setLoaded({ id: captureId, identity: { ...latestIdentity.current } })
      setMessage(result.message ?? 'Die alte Situation ist geladen. Du kannst sie jetzt nachtesten.')
      setWarnings([...new Set(result.warnings ?? [])])
    })
  }

  const recordComparison = () => {
    if (!loadedHere || !loaded) return
    const loadedIdentity = loaded.identity
    void run('capture', async () => {
      const capture = await onCapture()
      if (!identityMatches(capture.payload.snapshot, loadedIdentity) || !identityMatches(latestIdentity.current, loadedIdentity)) {
        throw new Error('Das Spiel hat sich geändert. Lade die alte Situation noch einmal.')
      }
      if (!mounted.current) return
      setFresh(capture)
      setSaved(false)
      setOutcome('')
      setNote('')
      setViewHistoryId(null)
      setMessage(capture.screenshot ? 'Das neue Bild ist bereit.' : 'Die neue Aufnahme hat kein Bild.')
    })
  }

  const saveResult = () => {
    if (!selected || !fresh || !outcome || !note.trim() || !loadedHere || saved) return
    const input: GameTesterRetestResultInput = { originalCaptureId: selected.id, outcome, note: note.trim(), capture: fresh }
    void run('save', async () => {
      await onSaveResult(input)
      if (!mounted.current) return
      setSaved(true)
      setMessage('Dein Ergebnis ist gespeichert.')
    })
  }

  const operationText = operation === 'load' ? 'Die alte Situation wird geladen …'
    : operation === 'capture' ? 'Das neue Bild wird aufgenommen …' : 'Dein Ergebnis wird gespeichert …'

  return (
    <section aria-label="Nachtesten" style={{ ...sectionStyle, display: 'grid', gap: 8 }}>
      <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
        <h3 style={sectionTitleStyle}>Nachtesten</h3>
        <button type="button" disabled={running} onClick={onClose}>Nachtest schließen</button>
      </div>
      {!selected ? <div>Dieser Bericht hat keine alte Aufnahme.</div> : <>
        <label style={labelStyle}>Alte Aufnahme
          <select value={selected.id} disabled={running} onChange={(event) => chooseOriginal(event.target.value)}>
            {originals.map((capture, index) => <option key={capture.id} value={capture.id}>Aufnahme {index + 1} · Schritt {capture.tick}</option>)}
          </select>
        </label>
        <div style={metaStyle}>Alte Spielversion: {selected.snapshotIdentity?.buildId ?? selected.diagnostics.identity.buildId ?? 'unbekannt'}<br />Aktuelle Spielversion: {currentIdentity.buildId ?? 'unbekannt'}</div>
        {!safety?.allowed && <div role="alert" style={{ color: theme.text.warning }}> {safety?.message ?? 'Diese alte Situation darf noch nicht geladen werden.'}</div>}
        {safety?.allowed && (safety.message || safety.requiresConfirmation) && <div style={{ color: theme.text.warning }}>
          {safety.message ?? 'Die Spielversion ist anders. Das Spiel kann sich beim Nachtesten anders verhalten.'}
        </div>}
        <div style={rowStyle}>
          <button type="button" disabled={running || !canLoad} onClick={() => loadOriginal()}>Alte Situation laden</button>
          <button type="button" disabled={running || !loadedHere} onClick={recordComparison}>Neues Bild aufnehmen</button>
        </div>
        {loaded && !loadedHere && <div role="alert" style={{ color: theme.text.warning }}>Das Spiel hat sich geändert. Lade die alte Situation noch einmal.</div>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
          <ScreenshotComparison title="Altes Bild" screenshot={selected.screenshot} tick={selected.tick} date={selected.capturedAt} missing="Kein altes Bild" />
          <ScreenshotComparison title="Neues Bild" screenshot={displayedImage} tick={displayedTick} date={displayedDate} missing={fresh || displayedHistory ? 'Bild nicht verfügbar' : 'Noch kein neues Bild'} />
        </div>
        {warnings.length > 0 && <details style={{ color: theme.text.warning, fontSize: 12 }}>
          <summary>Hinweise zum Laden ({warnings.length})</summary>
          <ul style={{ margin: '4px 0', paddingLeft: 18, maxHeight: 120, overflowY: 'auto' }}>{warnings.map((warning) => <li key={warning}>{gameTesterMessage(warning)}</li>)}</ul>
        </details>}
        <fieldset disabled={running || !fresh || !loadedHere || saved} style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 6, minWidth: 0 }}>
          <label style={labelStyle}>Was ist das Ergebnis?
            <select value={outcome} onChange={(event) => setOutcome(event.target.value as GameTesterRetestOutcome | '')}>
              <option value="">Ergebnis auswählen</option>
              {Object.entries(outcomeLabels).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
            </select>
          </label>
          <label style={labelStyle}>Notiz
            <textarea required value={note} onChange={(event) => setNote(event.target.value)} rows={3} style={{ ...sidebarTextInputStyle, boxSizing: 'border-box' }} placeholder="Was hast du beim Nachtesten gesehen?" />
          </label>
          <button type="button" disabled={!outcome || !note.trim() || saved} onClick={saveResult}>Ergebnis speichern</button>
        </fieldset>
      </>}
      {confirmVersion && safety?.allowed && safety.requiresConfirmation && <GameTesterConfirmDialog
        title="Andere Spielversion verwenden" confirmLabel="Trotzdem laden" onCancel={() => setConfirmVersion(false)}
        onConfirm={() => loadOriginal(true)}>
        {safety.message ?? 'Die Spielversion ist anders. Das Spiel kann sich beim Nachtesten anders verhalten.'}
      </GameTesterConfirmDialog>}
      {error && <div role="alert" style={{ color: theme.text.destructive }}>{error}</div>}
      {operation ? <GameTesterProgress>{operationText}</GameTesterProgress> : message && <div role="status">{message}</div>}
      {!!history.length && <details open>
        <summary style={{ cursor: 'pointer' }}>Frühere Ergebnisse ({history.length})</summary>
        <div style={{ display: 'grid', gap: 4, marginTop: 4 }}>
          {history.map((item) => <div key={item.id} style={{ ...sectionStyle, fontSize: 12, overflowWrap: 'anywhere' }}>
            <strong>{outcomeLabels[item.outcome]}</strong>
            <div style={metaStyle}>{new Date(item.createdAt).toLocaleString('de-DE')}{item.buildId ? ` · Version ${item.buildId}` : ''}</div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{item.note}</div>
            <button type="button" disabled={running || !originals.some((capture) => capture.id === item.originalCaptureId)} onClick={() => showHistory(item)}>Bilder ansehen</button>
          </div>)}
        </div>
      </details>}
    </section>
  )
}

export default function GameTesterRetestPanel(props: GameTesterRetestPanelProps) {
  return <RetestPanel key={props.reportId} {...props} />
}
