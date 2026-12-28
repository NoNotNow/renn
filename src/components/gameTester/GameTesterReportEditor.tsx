import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { sectionStyle, sectionTitleStyle, sidebarTextInputStyle } from '@/components/sharedStyles'
import { theme } from '@/config/theme'
import { gameTesterError } from '@/gameTester/german'
import type { GameTesterCameraSnapshot } from '@/gameTester/snapshot'
import { gameTesterReportStore } from '@/gameTester/reports/store'
import type {
  GameTesterReport, GameTesterReportCaptureView, GameTesterReportFields, GameTesterReportPatch, GameTesterReportStatus,
} from '@/gameTester/reports/types'

export interface GameTesterReportEditorProps {
  reportId: string | null
  onAddCapture: () => void
  onRestoreCamera: (camera: GameTesterCameraSnapshot) => void
  onClose: () => void
  /** Increment after a capture is appended to the currently open report. */
  captureVersion?: number
  focusDescription?: boolean
}

const rowStyle = { display: 'flex', flexWrap: 'wrap' as const, gap: 6, alignItems: 'center' }
const fieldStyle: CSSProperties = { ...sidebarTextInputStyle, boxSizing: 'border-box', minWidth: 0 }
const labelStyle: CSSProperties = { display: 'grid', gap: 3, fontSize: 12, color: theme.text.secondary }

const statusLabels: Record<GameTesterReportStatus, string> = {
  draft: 'Entwurf', open: 'Offen', handedOff: 'Übergeben', readyForRetest: 'Bereit zum Nachtesten', resolved: 'Erledigt',
}

// A per-report queue also survives closing or switching the editor while a write is pending.
// A newly opened editor waits for existing writes before reading the draft again.
const saveQueues = new Map<string, Promise<GameTesterReport>>()

function queueReportPatch(reportId: string, patch: GameTesterReportPatch): Promise<GameTesterReport> {
  const previous = saveQueues.get(reportId)
  const write = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(() => gameTesterReportStore.update(reportId, patch))
  saveQueues.set(reportId, write)
  const clear = () => { if (saveQueues.get(reportId) === write) saveQueues.delete(reportId) }
  void write.then(clear, clear)
  return write
}

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'name' in error && error.name === 'QuotaExceededError') {
    return 'Der Browserspeicher ist voll. Lösche alte Spielstände oder Berichte und versuche es erneut.'
  }
  return gameTesterError(error)
}

function CapturePreview({ capture, index, onRestoreCamera }: { capture: GameTesterReportCaptureView; index: number; onRestoreCamera: GameTesterReportEditorProps['onRestoreCamera'] }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!capture.screenshot) { setUrl(null); return }
    const next = URL.createObjectURL(capture.screenshot)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [capture.screenshot])

  const camera = capture.camera
  return (
    <div style={{ ...sectionStyle, display: 'grid', gap: 4 }}>
      <div style={{ fontSize: 12 }}>Aufnahme {index + 1} · Schritt {capture.tick}</div>
      <div style={{ fontSize: 11, color: theme.text.muted }}>{new Date(capture.capturedAt).toLocaleString('de-DE')}</div>
      {url && <img alt={`Bild der Aufnahme ${index + 1}`} src={url} style={{ maxWidth: '100%', maxHeight: 180, objectFit: 'contain' }} />}
      {!capture.screenshot && <div style={{ fontSize: 12, color: theme.text.warning }}>Bild nicht verfügbar</div>}
      {camera ? <button type="button" onClick={() => onRestoreCamera(camera)}>Gespeicherte Kamera laden</button>
        : <div style={{ fontSize: 12, color: theme.text.muted }}>Kamera nicht verfügbar</div>}
    </div>
  )
}

type EditorProps = Omit<GameTesterReportEditorProps, 'reportId'> & { reportId: string }

function ReportEditor({ reportId, onAddCapture, onRestoreCamera, onClose, captureVersion = 0, focusDescription = true }: EditorProps) {
  const [fields, setFields] = useState<GameTesterReportFields | null>(null)
  const [tagsText, setTagsText] = useState('')
  const [status, setStatus] = useState<GameTesterReportStatus>('draft')
  const [captures, setCaptures] = useState<GameTesterReportCaptureView[]>([])
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [additionalFields, setAdditionalFields] = useState(false)
  const pendingRef = useRef<GameTesterReportPatch>({})
  const revisionRef = useRef(0)
  const loadedRef = useRef(false)
  const activeRef = useRef(false)
  const descriptionRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    activeRef.current = true
    return () => { activeRef.current = false }
  }, [])

  useEffect(() => {
    let active = true
    setLoadError('')
    const load = async () => {
      await saveQueues.get(reportId)?.catch(() => undefined)
      const loaded = await gameTesterReportStore.loadEditor(reportId)
      if (!active) return
      setCaptures(loaded.captures)
      if (!loadedRef.current) {
        const report = loaded.report
        setFields({
          type: report.type, description: report.description, title: report.title, expected: report.expected,
          actual: report.actual, steps: report.steps, priority: report.priority, frequency: report.frequency, tags: report.tags,
        })
        setTagsText(report.tags?.join(', ') ?? '')
        setStatus(report.status)
        loadedRef.current = true
      }
    }
    void load().catch((error) => { if (active) setLoadError(errorMessage(error)) })
    return () => { active = false }
  }, [reportId, captureVersion, refresh])

  const ready = fields !== null
  useEffect(() => {
    if (ready && focusDescription) descriptionRef.current?.focus()
  }, [ready, focusDescription])

  const autosave = (patch: GameTesterReportPatch) => {
    // Each queued revision carries unresolved preceding edits, so a failed intermediate write
    // is retried by the next revision. Only the latest completion updates the editor feedback.
    pendingRef.current = { ...pendingRef.current, ...patch }
    const revision = ++revisionRef.current
    setSaving(true)
    setSaveError('')
    void queueReportPatch(reportId, pendingRef.current).then((report) => {
      if (revision !== revisionRef.current) return
      pendingRef.current = {}
      if (activeRef.current) { setStatus(report.status); setSaving(false) }
    }, (error) => {
      if (revision === revisionRef.current && activeRef.current) {
        setSaving(false)
        setSaveError(errorMessage(error))
      }
    })
  }

  const changeField = <K extends keyof GameTesterReportFields>(key: K, value: GameTesterReportFields[K]) => {
    setFields((previous) => previous ? { ...previous, [key]: value } : previous)
    autosave({ [key]: value })
  }

  return (
    <section aria-label="Bericht bearbeiten" style={{ ...sectionStyle, display: 'grid', gap: 8 }}>
      <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
        <h3 style={sectionTitleStyle}>Problembericht</h3>
        <button type="button" onClick={onClose}>Bericht schließen</button>
      </div>
      {loadError && <div role="alert" style={{ color: theme.text.destructive }}>
        Bericht konnte nicht geladen werden. {loadError} <button type="button" onClick={() => setRefresh((value) => value + 1)}>Erneut laden</button>
      </div>}
      {!fields && !loadError && <div role="status">Bericht wird geladen …</div>}
      {fields && <>
        <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
          <span style={{ fontSize: 12, color: theme.text.muted }}>{statusLabels[status]}</span>
          <span role="status" style={{ fontSize: 12, color: theme.text.muted }}>{saving ? 'Bericht wird gespeichert …' : saveError ? 'Änderungen nicht gespeichert' : 'Auf diesem Gerät gespeichert'}</span>
        </div>
        <label style={labelStyle}>Art des Berichts
          <select value={fields.type} onChange={(event) => changeField('type', event.target.value as GameTesterReportFields['type'])}>
            <option value="bug">Fehler</option>
            <option value="improvement">Verbesserung</option>
          </select>
        </label>
        <label style={labelStyle}>Beschreibung
          <textarea ref={descriptionRef} rows={4} style={fieldStyle} required value={fields.description} onChange={(event) => changeField('description', event.target.value)} placeholder="Was ist passiert oder was möchtest du verbessern?" />
        </label>
        <button type="button" aria-expanded={additionalFields} onClick={() => setAdditionalFields(!additionalFields)}>{additionalFields ? 'Weitere Angaben ausblenden' : 'Weitere Angaben'}</button>
        {additionalFields && <div style={{ display: 'grid', gap: 6 }}>
          <label style={labelStyle}>Titel<input style={fieldStyle} value={fields.title ?? ''} onChange={(event) => changeField('title', event.target.value)} /></label>
          <label style={labelStyle}>Was sollte passieren?<textarea style={fieldStyle} rows={2} value={fields.expected ?? ''} onChange={(event) => changeField('expected', event.target.value)} /></label>
          <label style={labelStyle}>Was ist passiert?<textarea style={fieldStyle} rows={2} value={fields.actual ?? ''} onChange={(event) => changeField('actual', event.target.value)} /></label>
          <label style={labelStyle}>So kann man es wiederholen<textarea style={fieldStyle} rows={2} value={fields.steps ?? ''} onChange={(event) => changeField('steps', event.target.value)} /></label>
          <label style={labelStyle}>Wichtigkeit<select value={fields.priority ?? ''} onChange={(event) => changeField('priority', event.target.value)}>
            <option value="">Keine Angabe</option><option value="low">Niedrig</option><option value="medium">Mittel</option><option value="high">Hoch</option><option value="critical">Sehr hoch</option>
          </select></label>
          <label style={labelStyle}>Wie oft?<input style={fieldStyle} value={fields.frequency ?? ''} onChange={(event) => changeField('frequency', event.target.value)} placeholder="z. B. immer, manchmal" /></label>
          <label style={labelStyle}>Stichwörter<input style={fieldStyle} value={tagsText} onChange={(event) => {
            setTagsText(event.target.value)
            changeField('tags', event.target.value.split(',').map((tag) => tag.trim()).filter(Boolean))
          }} placeholder="Mit Kommas trennen" /></label>
        </div>}
        {saveError && <div role="alert" style={{ color: theme.text.destructive }}>
          Bericht konnte nicht gespeichert werden. {saveError} <button type="button" onClick={() => autosave({})}>Erneut speichern</button>
        </div>}
        {status === 'draft' && <button type="button" disabled={!fields.description.trim() || saving} onClick={() => autosave({ status: 'open' })}>Als offen markieren</button>}
        <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
          <h3 style={sectionTitleStyle}>Aufnahmen ({captures.length})</h3>
          <button type="button" onClick={onAddCapture}>Aufnahme hinzufügen</button>
        </div>
        {captures.map((capture, index) => <CapturePreview key={capture.id} capture={capture} index={index} onRestoreCamera={onRestoreCamera} />)}
      </>}
    </section>
  )
}

export default function GameTesterReportEditor({ reportId, ...props }: GameTesterReportEditorProps) {
  if (!reportId) return null
  return <ReportEditor key={reportId} reportId={reportId} {...props} />
}
