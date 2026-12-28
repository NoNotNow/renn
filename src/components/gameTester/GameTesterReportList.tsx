import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { sectionStyle, sectionTitleStyle, sidebarTextInputStyle } from '@/components/sharedStyles'
import { theme } from '@/config/theme'
import { gameTesterReportStore } from '@/gameTester/reports/store'
import { readGameTesterReportResults, syncGameTesterReports, type GameTesterReportSyncSummary } from '@/gameTester/reports/handoff'
import { gameTesterError } from '@/gameTester/german'
import { GameTesterConfirmDialog, GameTesterProgress } from './GameTesterDialog'
import type { GameTesterReport, GameTesterReportStatus, GameTesterReportType } from '@/gameTester/reports/types'

export interface GameTesterReportListProps {
  onOpenReport: (id: string) => void
  onAddCapture: (id: string) => void | Promise<void>
  onExport: (reportIds: string[]) => Promise<void>
  onImport: (file: File) => Promise<void>
  onHandoff: (reportIds: string[]) => Promise<void>
  onCopyPrompt?: (reportId: string) => void | Promise<void>
  onDeleted?: (reportIds: string[]) => void
  refreshVersion?: number
  disabled?: boolean
}

const PAGE_SIZE = 8
const rowStyle = { display: 'flex', flexWrap: 'wrap' as const, gap: 6, alignItems: 'center' }
const fieldStyle: CSSProperties = { ...sidebarTextInputStyle, boxSizing: 'border-box', minWidth: 0 }
const metaStyle: CSSProperties = { fontSize: 11, color: theme.text.muted, overflowWrap: 'anywhere' }
const statusLabels: Record<GameTesterReportStatus, string> = {
  draft: 'Entwurf', open: 'Offen', handedOff: 'Weitergegeben', readyForRetest: 'Zum Nachtesten', resolved: 'Erledigt',
}
const priorityOptions = ['low', 'medium', 'high', 'critical']
const priorityLabels: Record<string, string> = { low: 'Niedrig', medium: 'Mittel', high: 'Hoch', critical: 'Sehr hoch' }

function reportTitle(report: GameTesterReport): string {
  const title = report.title?.trim() || report.description.trim()
  return title ? (title.length > 80 ? `${title.slice(0, 77)}…` : title) : 'Bericht ohne Titel'
}

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'name' in error && error.name === 'QuotaExceededError') return 'Der Speicher im Browser ist voll. Lösche alte Berichte oder Spielstände und versuche es noch einmal.'
  const message = error instanceof Error ? error.message : String(error)
  return /^(Die |Der |Das |Wähle |Bitte |ZIP )/.test(message) ? message : gameTesterError(error)
}

/** Summary line of a mirror run, including the reports nobody had to export again. */
function syncSummaryMessage(summary: GameTesterReportSyncSummary): string {
  const skipped = summary.skipped ? ` Davon ${summary.skipped} übersprungen, weil sie sich nicht geändert haben.` : ''
  const cancelled = summary.cancelled ? ' Nach dem aktuellen Bericht abgebrochen.' : ''
  return `Spiegelung: ${summary.synced} neu geschrieben, ${summary.unchanged} unverändert.${skipped}${cancelled}`
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return 'unbekannt'
  if (bytes < 1024) return `${bytes} B`
  const [amount, unit] = bytes < 1024 ** 2 ? [bytes / 1024, 'KB'] as const
    : bytes < 1024 ** 3 ? [bytes / 1024 ** 2, 'MB'] as const : [bytes / 1024 ** 3, 'GB'] as const
  return `${new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 }).format(amount)} ${unit}`
}

function ReportPreview({ report }: { report: GameTesterReport }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!report.captureIds.length) return
    let active = true
    let objectUrl: string | null = null
    setUrl(null)
    void gameTesterReportStore.loadEditor(report.id).then(({ captures }) => {
      if (!active) return
      const screenshot = captures.find((capture) => capture.screenshot)?.screenshot
      if (!screenshot) return
      objectUrl = URL.createObjectURL(screenshot)
      setUrl(objectUrl)
    }).catch(() => { /* The report can still be opened when a preview is unavailable. */ })
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [report.id, report.captureIds[0], report.captureIds.length])

  const style: CSSProperties = { width: 76, height: 48, borderRadius: 4, flexShrink: 0, objectFit: 'cover', background: theme.bg.surface }
  return url ? <img src={url} alt={`Vorschau: ${reportTitle(report)}`} style={style} />
    : <div style={{ ...style, display: 'grid', placeItems: 'center', color: theme.text.muted, fontSize: 10, textAlign: 'center' }}>Kein Bild</div>
}

export default function GameTesterReportList({ onOpenReport, onAddCapture, onExport, onImport, onHandoff, onCopyPrompt, onDeleted, refreshVersion = 0, disabled = false }: GameTesterReportListProps) {
  const [reports, setReports] = useState<GameTesterReport[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<GameTesterReportStatus | ''>('')
  const [priorityFilter, setPriorityFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState<GameTesterReportType | ''>('')
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [cancelable, setCancelable] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [progress, setProgress] = useState('')
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null)
  const [storage, setStorage] = useState<StorageEstimate | null>(null)
  const mounted = useRef(false)
  const requestId = useRef(0)
  const importRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(async () => {
    const request = ++requestId.current
    setLoading(true)
    setLoadError('')
    try {
      const next = await gameTesterReportStore.list()
      if (!mounted.current || request !== requestId.current) return
      setReports(next)
      setSelected((previous) => new Set(next.filter(({ id }) => previous.has(id)).map(({ id }) => id)))
    } catch (failure) {
      if (mounted.current && request === requestId.current) setLoadError(`Berichte konnten nicht geöffnet werden. ${errorMessage(failure)}`)
    } finally {
      if (mounted.current && request === requestId.current) setLoading(false)
    }
    try {
      const estimate = await navigator.storage?.estimate?.()
      if (mounted.current && request === requestId.current) setStorage(estimate ?? null)
    } catch { if (mounted.current && request === requestId.current) setStorage(null) }
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; requestId.current++ }
  }, [])

  useEffect(() => { void refresh() }, [refresh, refreshVersion])

  const search = query.trim().toLocaleLowerCase()
  const filtered = reports.filter((report) => {
    if (statusFilter && report.status !== statusFilter) return false
    if (typeFilter && report.type !== typeFilter) return false
    if (priorityFilter === 'unspecified' && report.priority) return false
    if (priorityFilter && priorityFilter !== 'unspecified' && report.priority !== priorityFilter) return false
    return !search || [report.title, report.description, report.worldId, report.expected, report.actual, report.steps, ...(report.tags ?? [])]
      .some((value) => value?.toLocaleLowerCase().includes(search))
  })
  const lastPage = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1)
  const currentPage = Math.min(page, lastPage)
  const visible = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)
  const selectedIds = reports.filter(({ id }) => selected.has(id)).map(({ id }) => id)
  const allVisibleSelected = visible.length > 0 && visible.every(({ id }) => selected.has(id))
  const actionDisabled = disabled || busy || loading
  const hiddenSelection = selectedIds.length - visible.filter(({ id }) => selected.has(id)).length
  const priorities = [...new Set([...priorityOptions, ...reports.flatMap(({ priority }) => priority ? [priority] : [])])]

  const run = async (action: (signal?: AbortSignal) => void | Promise<void>, success?: string, cancelableAction = false) => {
    if (busyRef.current || disabled) return
    busyRef.current = true
    setBusy(true)
    setError('')
    setMessage('')
    setProgress('')
    // A long mirror can be stopped, and every step of it ends in an error instead of a frozen panel.
    const controller = cancelableAction ? new AbortController() : null
    abortRef.current = controller
    setCancelable(controller !== null)
    try {
      await action(controller?.signal)
      if (success && mounted.current) setMessage(success)
    } catch (failure) { if (mounted.current) setError(errorMessage(failure)) }
    finally {
      busyRef.current = false
      abortRef.current = null
      if (mounted.current) {
        setBusy(false)
        setCancelable(false)
        setProgress('')
        await refresh()
      }
    }
  }

  const cancelRun = () => {
    abortRef.current?.abort()
    if (mounted.current) setProgress('Wird nach diesem Bericht abgebrochen …')
  }

  const toggleSelected = (id: string) => setSelected((previous) => {
    const next = new Set(previous)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const togglePageSelection = () => setSelected((previous) => {
    const next = new Set(previous)
    for (const { id } of visible) {
      if (allVisibleSelected) next.delete(id)
      else next.add(id)
    }
    return next
  })

  const deleteConfirmed = () => {
    const ids = deleteIds ?? []
    void run(async () => {
      const removed: string[] = []
      try {
        for (const id of ids) {
          await gameTesterReportStore.remove(id)
          removed.push(id)
        }
      } finally { if (removed.length) onDeleted?.(removed) }
    }, `${ids.length} Bericht${ids.length === 1 ? '' : 'e'} gelöscht.`).finally(() => setDeleteIds(null))
  }

  // Mirror every report the tester has not closed yet, so an agent sees the whole backlog in the project folder.
  // `force` ignores the remembered fingerprints and sends every report again.
  const mirrorOpenReports = (force = false) => {
    const open = reports.filter((report) => report.status !== 'resolved')
    if (!open.length) { setError(''); setMessage('Alle Berichte sind bereits erledigt.'); return }
    const titles = new Map(open.map((report) => [report.id, reportTitle(report)]))
    void run(async (signal) => {
      const summary = await syncGameTesterReports(open.map((report) => report.id), {
        force,
        signal,
        onPrepare: ({ index, total }) => { if (mounted.current) setProgress(`Bereite Bericht ${index} von ${total} vor …`) },
        onSend: ({ index, total }) => { if (mounted.current) setProgress(`Sende ${index} von ${total} …`) },
      })
      if (!mounted.current) return
      setMessage(syncSummaryMessage(summary))
      if (summary.failed.length) {
        const details = summary.failed.map(({ id, error: reason }) => `${titles.get(id) ?? id}: ${reason}`).join(' ')
        setError(`${summary.failed.length} Bericht${summary.failed.length === 1 ? '' : 'e'} nicht gespiegelt. ${details}`)
      }
    }, undefined, true)
  }

  // Read the agents' result.json files back into the local reports.
  const loadResults = () => {
    void run(async () => {
      const entries = await readGameTesterReportResults()
      const byId = new Map(entries.map((entry) => [entry.reportId, entry]))
      const updated: string[] = []
      for (const report of reports) {
        const entry = byId.get(report.id)
        if (!entry) continue
        // A closed report must never be reopened by an older result file.
        if (report.status === 'resolved') continue
        await gameTesterReportStore.update(report.id, { status: entry.status, agentNote: entry.note, agentResultAt: entry.updatedAt })
        updated.push(reportTitle(report))
      }
      if (!mounted.current) return
      setMessage(updated.length
        ? `${updated.length} Bericht${updated.length === 1 ? '' : 'e'} aktualisiert: ${updated.join(', ')}`
        : entries.length ? 'Keine neuen Ergebnisse für diese Berichte.' : 'Keine Ergebnisse im Projektordner gefunden.')
    })
  }

  return (
    <section aria-label="Berichte im Spieltester" style={{ ...sectionStyle, display: 'grid', gap: 8 }}>
      <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
        <h3 style={sectionTitleStyle}>Berichte ({reports.length})</h3>
        <button type="button" disabled={actionDisabled || !reports.length} onClick={() => mirrorOpenReports()}
          title="Spiegelt alle Berichte, die nicht erledigt sind, in den Projektordner.">Alle offenen spiegeln</button>
        <button type="button" disabled={actionDisabled || !reports.length} onClick={() => mirrorOpenReports(true)}
          title="Ignoriert die gemerkten Fingerabdrücke und spiegelt alle offenen Berichte erneut.">Erneut senden</button>
        {busy && cancelable && <button type="button" onClick={cancelRun}
          title="Beendet die Spiegelung nach dem Bericht, der gerade läuft.">Abbrechen</button>}
        <button type="button" disabled={actionDisabled} onClick={loadResults}
          title="Liest die Ergebnisse der Agenten aus dem Projektordner ein.">Ergebnisse einlesen</button>
        <button type="button" disabled={actionDisabled} onClick={() => importRef.current?.click()}>ZIP öffnen</button>
        <input ref={importRef} type="file" accept=".zip,application/zip" aria-label="Berichte aus ZIP öffnen" hidden disabled={actionDisabled} onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void run(() => onImport(file), 'Berichte geöffnet.')
        }} />
      </div>
      <input aria-label="Berichte suchen" placeholder="Berichte suchen" style={fieldStyle} value={query} onChange={(event) => { setQuery(event.target.value); setPage(0) }} />
      <div style={rowStyle}>
        <select aria-label="Nach Stand filtern" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value as GameTesterReportStatus | ''); setPage(0) }}>
          <option value="">Alle Stände</option>
          {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select aria-label="Nach Wichtigkeit filtern" value={priorityFilter} onChange={(event) => { setPriorityFilter(event.target.value); setPage(0) }}>
          <option value="">Alle Wichtigkeiten</option><option value="unspecified">Keine Angabe</option>
          {priorities.map((priority) => <option key={priority} value={priority}>{priorityLabels[priority] ?? priority}</option>)}
        </select>
        <select aria-label="Nach Art filtern" value={typeFilter} onChange={(event) => { setTypeFilter(event.target.value as GameTesterReportType | ''); setPage(0) }}>
          <option value="">Alle Arten</option><option value="bug">Fehler</option><option value="improvement">Verbesserung</option>
        </select>
      </div>
      <div style={metaStyle}>
        {storage?.usage !== undefined && storage.quota !== undefined
          ? `Speicher im Browser (ganze Webseite): ${formatBytes(storage.usage)} / ${formatBytes(storage.quota)}`
          : storage?.usage !== undefined ? `Speicher im Browser (ganze Webseite): ${formatBytes(storage.usage)}` : 'Speichergröße ist unbekannt.'}
      </div>
      {loading && <div role="status">Berichte werden geöffnet…</div>}
      {loadError && <div role="alert" style={{ color: theme.text.destructive }}>{loadError} <button type="button" onClick={() => void refresh()}>Noch einmal versuchen</button></div>}
      {!loading && !loadError && !filtered.length && <div style={metaStyle}>{reports.length ? 'Keine passenden Berichte gefunden.' : 'Noch keine Berichte.'}</div>}
      {!!visible.length && <label style={{ ...rowStyle, fontSize: 12 }}>
        <input type="checkbox" checked={allVisibleSelected} disabled={actionDisabled} onChange={togglePageSelection} /> Alle auf dieser Seite auswählen
      </label>}
      {!!reports.length && <>
        <div style={{ ...rowStyle, fontSize: 12 }}>
          <span>{selectedIds.length} ausgewählt{hiddenSelection > 0 ? ` (${hiddenSelection} auf anderen Seiten)` : ''}</span>
          <button type="button" disabled={actionDisabled || !selectedIds.length} onClick={() => setSelected(new Set())}>Auswahl aufheben</button>
        </div>
        <div style={rowStyle}>
          <button type="button" disabled={actionDisabled || !selectedIds.length} onClick={() => void run(() => onExport(selectedIds), 'ZIP gespeichert.')}>ZIP speichern</button>
          <button type="button" disabled={actionDisabled || !selectedIds.length} onClick={() => void run(() => onHandoff(selectedIds))}>An Agent übergeben</button>
          {onCopyPrompt && <button type="button" disabled={actionDisabled || selectedIds.length !== 1} onClick={() => void run(() => onCopyPrompt(selectedIds[0]))}>Agent-Auftrag kopieren</button>}
          <button type="button" disabled={actionDisabled || !selectedIds.length} onClick={() => setDeleteIds(selectedIds)}>Auswahl löschen</button>
        </div>
      </>}
      {deleteIds && <GameTesterConfirmDialog title="Berichte löschen" confirmLabel="Ja, löschen" destructive
        busy={busy} busyLabel="Berichte werden gelöscht …" onConfirm={deleteConfirmed} onCancel={() => setDeleteIds(null)}>
        {deleteIds.length} Bericht{deleteIds.length === 1 ? ' samt Aufnahmen' : 'e samt Aufnahmen'} endgültig löschen?
      </GameTesterConfirmDialog>}
      {error && <div role="alert" style={{ color: theme.text.destructive }}>{error}</div>}
      {busy && !deleteIds ? <GameTesterProgress>{progress || 'Bitte warten …'}</GameTesterProgress>
        : message && <div role="status" style={{ color: theme.text.muted }}>{message}</div>}
      {visible.map((report) => {
        const title = reportTitle(report)
        return (
          <div key={report.id} style={{ ...sectionStyle, display: 'grid', gap: 5 }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'start' }}>
              <input aria-label={`${title} auswählen`} type="checkbox" checked={selected.has(report.id)} disabled={actionDisabled} onChange={() => toggleSelected(report.id)} />
              <ReportPreview report={report} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <button type="button" aria-label={`Bericht öffnen: ${title}`} onClick={() => onOpenReport(report.id)} disabled={actionDisabled} style={{ fontWeight: 600, overflowWrap: 'anywhere', textAlign: 'left', maxWidth: '100%' }}>{title}</button>
                <div style={metaStyle}>{report.worldId ?? 'Welt ohne Namen'} · {new Date(report.createdAt).toLocaleString('de-DE')}</div>
                <div style={metaStyle}>{report.type === 'bug' ? 'Fehler' : 'Verbesserung'} · {report.priority ? priorityLabels[report.priority] ?? report.priority : 'Keine Wichtigkeit gewählt'} · {report.captureIds.length} Aufnahme{report.captureIds.length === 1 ? '' : 'n'}</div>
                {report.agentNote && <div style={{ ...metaStyle, color: theme.text.primary }}>
                  {`Ergebnis vom Agenten: ${report.agentNote}`}
                  {report.agentResultAt ? ` · ${new Date(report.agentResultAt).toLocaleString('de-DE')}` : ''}
                </div>}
              </div>
            </div>
            <div style={rowStyle}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}>Stand
                <select aria-label={`Stand von ${title}`} disabled={actionDisabled} value={report.status} onChange={(event) => {
                  const status = event.target.value as GameTesterReportStatus
                  if (status === 'open' && !report.description.trim()) { setError('Schreibe zuerst, was passiert ist.'); return }
                  void run(async () => { await gameTesterReportStore.update(report.id, { status }) }, 'Stand gespeichert.')
                }}>
                  {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key} disabled={key === 'open' && !report.description.trim()}>{label}</option>)}
                </select>
              </label>
              <button type="button" aria-label={`Aufnahme zu ${title} hinzufügen`} disabled={actionDisabled} onClick={() => void run(() => onAddCapture(report.id))}>Aufnahme hinzufügen</button>
            </div>
          </div>
        )
      })}
      {lastPage > 0 && <div style={rowStyle}>
        <button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Zurück</button>
        <span style={metaStyle}>Seite {currentPage + 1} von {lastPage + 1}</span>
        <button type="button" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>Weiter</button>
      </div>}
    </section>
  )
}
