import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GameTesterReport, GameTesterReportPatch } from '@/gameTester/reports/types'
import type { GameTesterAgentResult, GameTesterReportSyncOptions, GameTesterReportSyncSummary } from '@/gameTester/reports/handoff'
import GameTesterReportList from './GameTesterReportList'

const store = vi.hoisted(() => ({ list: vi.fn(), loadEditor: vi.fn(), update: vi.fn(), remove: vi.fn() }))
const handoff = vi.hoisted(() => ({ syncGameTesterReports: vi.fn(), readGameTesterReportResults: vi.fn() }))
vi.mock('@/gameTester/reports/store', () => ({ gameTesterReportStore: store }))
vi.mock('@/gameTester/reports/handoff', () => handoff)
const summary = (patch: Partial<GameTesterReportSyncSummary> = {}): GameTesterReportSyncSummary => ({
  synced: 0, unchanged: 0, skipped: 0, failed: [], paths: [], entries: [], cancelled: false, includeAssets: false, ...patch,
})
const agentResult = (patch: Partial<GameTesterAgentResult>): GameTesterAgentResult => ({
  reportId: 'one', status: 'readyForRetest', note: '', commit: '', updatedAt: '2026-02-03T04:05:06.000Z', folder: 'one-123456789012', ...patch,
})

const createdAt = '2026-01-01T04:00:00Z'
const baseReport: GameTesterReport = {
  id: 'one', title: 'Broken camera', description: 'Camera freezes after driving', type: 'bug', priority: 'high', tags: ['vehicle'],
  status: 'open', createdAt, updatedAt: createdAt, worldId: 'game-a', worldHash: 'hash', buildId: 'build', captureIds: ['capture-1'],
}
let reports: GameTesterReport[]
const originalCreateUrl = URL.createObjectURL
const originalRevokeUrl = URL.revokeObjectURL
const originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage')
const revoke = vi.fn()

beforeEach(() => {
  reports = [baseReport,
    { ...baseReport, id: 'two', title: 'More lighting', description: 'Add lights', type: 'improvement', priority: 'low', status: 'draft', tags: ['light'], worldId: 'game-b' },
    { ...baseReport, id: 'three', title: 'Missing marker', description: 'Marker disappears', type: 'bug', priority: undefined, status: 'resolved', tags: [] }]
  store.list.mockReset().mockImplementation(async () => reports.map((report) => structuredClone(report)))
  store.loadEditor.mockReset().mockImplementation(async (id: string) => ({
    report: reports.find((report) => report.id === id),
    captures: [{ screenshot: id === 'one' ? new Blob(['image'], { type: 'image/png' }) : null }],
  }))
  store.update.mockReset().mockImplementation(async (id: string, patch: GameTesterReportPatch) => {
    reports = reports.map((report) => report.id === id ? { ...report, ...patch } : report)
    return reports.find((report) => report.id === id)
  })
  store.remove.mockReset().mockImplementation(async (id: string) => { reports = reports.filter((report) => report.id !== id) })
  handoff.syncGameTesterReports.mockReset().mockResolvedValue(summary())
  handoff.readGameTesterReportResults.mockReset().mockResolvedValue([])
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  revoke.mockClear()
  URL.revokeObjectURL = revoke
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { estimate: async () => ({ usage: 2 * 1024 ** 2, quota: 4 * 1024 ** 2 }) } })
})

afterEach(() => {
  cleanup()
  URL.createObjectURL = originalCreateUrl
  URL.revokeObjectURL = originalRevokeUrl
  if (originalStorage) Object.defineProperty(navigator, 'storage', originalStorage)
  else Reflect.deleteProperty(navigator, 'storage')
})

function props() {
  return {
    onOpenReport: vi.fn(), onAddCapture: vi.fn(async () => {}), onExport: vi.fn(async () => {}),
    onImport: vi.fn(async () => {}), onHandoff: vi.fn(async () => {}), onCopyPrompt: vi.fn(async () => {}), onDeleted: vi.fn(),
  }
}

describe('Game Tester report list', () => {
  it('displays report details and previews and filters by search, status, priority and type', async () => {
    const callbacks = props()
    render(<GameTesterReportList {...callbacks} />)
    expect(await screen.findByRole('button', { name: 'Bericht öffnen: Broken camera' })).toBeVisible()
    expect(await screen.findByRole('img', { name: 'Vorschau: Broken camera' })).toHaveAttribute('src', 'blob:preview')
    expect(screen.getAllByText(/game-a/)).toHaveLength(2)
    expect(await screen.findByText('Speicher im Browser (ganze Webseite): 2 MB / 4 MB')).toBeVisible()

    fireEvent.change(screen.getByRole('textbox', { name: 'Berichte suchen' }), { target: { value: 'vehicle' } })
    expect(screen.getByRole('button', { name: 'Bericht öffnen: Broken camera' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Bericht öffnen: More lighting' })).toBeNull()
    fireEvent.change(screen.getByRole('textbox', { name: 'Berichte suchen' }), { target: { value: '' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Nach Stand filtern' }), { target: { value: 'draft' } })
    expect(screen.getByRole('button', { name: 'Bericht öffnen: More lighting' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Bericht öffnen: Broken camera' })).toBeNull()
    fireEvent.change(screen.getByRole('combobox', { name: 'Nach Stand filtern' }), { target: { value: '' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Nach Wichtigkeit filtern' }), { target: { value: 'unspecified' } })
    expect(screen.getByRole('button', { name: 'Bericht öffnen: Missing marker' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Bericht öffnen: More lighting' })).toBeNull()
    fireEvent.change(screen.getByRole('combobox', { name: 'Nach Wichtigkeit filtern' }), { target: { value: '' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Nach Art filtern' }), { target: { value: 'improvement' } })
    expect(screen.getByRole('button', { name: 'Bericht öffnen: More lighting' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Bericht öffnen: Missing marker' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Bericht öffnen: More lighting' }))
    expect(callbacks.onOpenReport).toHaveBeenCalledWith('two')
    expect(revoke).toHaveBeenCalledWith('blob:preview')
  })

  it('routes single and multiple exports, handoff, prompt, import and extra captures through callbacks', async () => {
    const callbacks = props()
    render(<GameTesterReportList {...callbacks} />)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Broken camera auswählen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Agent-Auftrag kopieren' }))
    await waitFor(() => expect(callbacks.onCopyPrompt).toHaveBeenCalledWith('one'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'ZIP speichern' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'ZIP speichern' }))
    await waitFor(() => expect(callbacks.onExport).toHaveBeenCalledWith(['one']))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'More lighting auswählen' })).toBeEnabled())
    fireEvent.click(screen.getByRole('checkbox', { name: 'More lighting auswählen' }))
    expect(screen.getByRole('button', { name: 'Agent-Auftrag kopieren' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'ZIP speichern' }))
    await waitFor(() => expect(callbacks.onExport).toHaveBeenCalledWith(['one', 'two']))
    await waitFor(() => expect(screen.getByRole('button', { name: 'An Agent übergeben' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'An Agent übergeben' }))
    await waitFor(() => expect(callbacks.onHandoff).toHaveBeenCalledWith(['one', 'two']))
    const add = screen.getByRole('button', { name: 'Aufnahme zu Missing marker hinzufügen' })
    await waitFor(() => expect(add).toBeEnabled())
    fireEvent.click(add)
    await waitFor(() => expect(callbacks.onAddCapture).toHaveBeenCalledWith('three'))
    const file = new File(['report archive'], 'reports.zip', { type: 'application/zip' })
    await waitFor(() => expect(screen.getByLabelText('Berichte aus ZIP öffnen')).toBeEnabled())
    fireEvent.change(screen.getByLabelText('Berichte aus ZIP öffnen'), { target: { files: [file] } })
    await waitFor(() => expect(callbacks.onImport).toHaveBeenCalledWith(file))
  })

  it('updates status and deletes only confirmed report selections', async () => {
    const callbacks = props()
    render(<GameTesterReportList {...callbacks} />)
    const status = await screen.findByRole('combobox', { name: 'Stand von Broken camera' })
    fireEvent.change(status, { target: { value: 'readyForRetest' } })
    await waitFor(() => expect(store.update).toHaveBeenCalledWith('one', { status: 'readyForRetest' }))
    await waitFor(() => expect(status).toHaveValue('readyForRetest'))
    const checkbox = screen.getByRole('checkbox', { name: 'Broken camera auswählen' })
    await waitFor(() => expect(checkbox).toBeEnabled())
    fireEvent.click(checkbox)
    fireEvent.click(screen.getByRole('button', { name: 'Auswahl löschen' }))
    expect(store.remove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(store.remove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox', { name: 'More lighting auswählen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Auswahl löschen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ja, löschen' }))
    await waitFor(() => expect(callbacks.onDeleted).toHaveBeenCalledWith(['one', 'two']))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Bericht öffnen: Broken camera' })).toBeNull())
    expect(screen.getByRole('button', { name: 'Bericht öffnen: Missing marker' })).toBeVisible()
  })

  it('shows callback errors and refreshes the list on another successful operation', async () => {
    const callbacks = props()
    callbacks.onExport.mockRejectedValueOnce(new Error('ZIP konnte nicht gespeichert werden.'))
    render(<GameTesterReportList {...callbacks} />)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Broken camera auswählen' }))
    fireEvent.click(screen.getByRole('button', { name: 'ZIP speichern' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('ZIP konnte nicht gespeichert werden.')
    await waitFor(() => expect(screen.getByRole('button', { name: 'ZIP speichern' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'ZIP speichern' }))
    expect(await screen.findByText('ZIP gespeichert.')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('Game Tester report list sync buttons', () => {
  it('mirrors every report that is not resolved, shows progress and reports failures per report', async () => {
    const callbacks = props()
    let finish: ((value: GameTesterReportSyncSummary) => void) | null = null
    handoff.syncGameTesterReports.mockImplementation(() => new Promise<GameTesterReportSyncSummary>((resolve) => { finish = resolve }))
    render(<GameTesterReportList {...callbacks} />)
    const mirror = await screen.findByRole('button', { name: 'Alle offenen spiegeln' })
    await waitFor(() => expect(mirror).toBeEnabled())
    fireEvent.click(mirror)
    await waitFor(() => expect(mirror).toBeDisabled())
    const options = handoff.syncGameTesterReports.mock.calls[0][1] as GameTesterReportSyncOptions
    expect(handoff.syncGameTesterReports).toHaveBeenCalledWith(['one', 'two'], expect.objectContaining({ force: false }))
    expect(options.signal?.aborted).toBe(false)
    // A running batch stops after the current report instead of freezing the panel.
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(options.signal?.aborted).toBe(true)
    expect(screen.getByRole('status')).toHaveTextContent('Wird nach diesem Bericht abgebrochen …')
    finish!(summary({
      synced: 1, unchanged: 1, paths: ['/projekt/one', '/projekt/two'],
      entries: [{ id: 'one', path: '/projekt/one', unchanged: false }, { id: 'two', path: '/projekt/two', unchanged: true }],
      failed: [{ id: 'two', error: 'Die lokale Übergabe ist nicht verfügbar.' }],
    }))
    expect(await screen.findByText('Spiegelung: 1 neu geschrieben, 1 unverändert.')).toBeVisible()
    expect(await screen.findByRole('alert')).toHaveTextContent('1 Bericht nicht gespiegelt. More lighting: Die lokale Übergabe ist nicht verfügbar.')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Alle offenen spiegeln' })).toBeEnabled())
    expect(store.update).not.toHaveBeenCalled()
  })

  it('says so when there is nothing open to mirror', async () => {
    reports = reports.map((report) => ({ ...report, status: 'resolved' as const }))
    const callbacks = props()
    render(<GameTesterReportList {...callbacks} />)
    const mirror = await screen.findByRole('button', { name: 'Alle offenen spiegeln' })
    await waitFor(() => expect(mirror).toBeEnabled())
    fireEvent.click(mirror)
    expect(await screen.findByText('Alle Berichte sind bereits erledigt.')).toBeVisible()
    expect(handoff.syncGameTesterReports).not.toHaveBeenCalled()
  })

  it('sends unchanged reports again on demand and names them as skipped', async () => {
    const callbacks = props()
    handoff.syncGameTesterReports.mockResolvedValue(summary({ unchanged: 2, skipped: 2 }))
    render(<GameTesterReportList {...callbacks} />)
    const again = await screen.findByRole('button', { name: 'Erneut senden' })
    await waitFor(() => expect(again).toBeEnabled())
    fireEvent.click(again)
    await waitFor(() => expect(handoff.syncGameTesterReports)
      .toHaveBeenCalledWith(['one', 'two'], expect.objectContaining({ force: true })))
    expect(await screen.findByText(
      'Spiegelung: 0 neu geschrieben, 2 unverändert. Davon 2 übersprungen, weil sie sich nicht geändert haben.')).toBeVisible()
  })

  it('reads results into status, note and date without reopening a resolved report', async () => {
    const callbacks = props()
    handoff.readGameTesterReportResults.mockResolvedValue([
      agentResult({ reportId: 'one', status: 'readyForRetest', note: 'Kollision behoben', commit: 'abc1234', folder: 'one-123456789012' }),
      agentResult({ reportId: 'two', status: 'resolved', note: 'Licht ergänzt', folder: 'two-123456789012' }),
      agentResult({ reportId: 'three', status: 'readyForRetest', note: 'Alt', folder: 'three-123456789012' }),
    ])
    render(<GameTesterReportList {...callbacks} />)
    const read = await screen.findByRole('button', { name: 'Ergebnisse einlesen' })
    await waitFor(() => expect(read).toBeEnabled())
    fireEvent.click(read)
    expect(await screen.findByText('2 Berichte aktualisiert: Broken camera, More lighting')).toBeVisible()
    expect(store.update).toHaveBeenCalledWith('one', {
      status: 'readyForRetest', agentNote: 'Kollision behoben', agentResultAt: '2026-02-03T04:05:06.000Z',
    })
    expect(store.update).toHaveBeenCalledWith('two', {
      status: 'resolved', agentNote: 'Licht ergänzt', agentResultAt: '2026-02-03T04:05:06.000Z',
    })
    expect(store.update).not.toHaveBeenCalledWith('three', expect.anything())
    expect(await screen.findByText(/Ergebnis vom Agenten: Kollision behoben/)).toBeVisible()
  })

  it('reports when no agent result is available', async () => {
    const callbacks = props()
    render(<GameTesterReportList {...callbacks} />)
    const read = await screen.findByRole('button', { name: 'Ergebnisse einlesen' })
    await waitFor(() => expect(read).toBeEnabled())
    fireEvent.click(read)
    expect(await screen.findByText('Keine Ergebnisse im Projektordner gefunden.')).toBeVisible()
  })

  it('shows a read-back error from the local service', async () => {
    const callbacks = props()
    handoff.readGameTesterReportResults.mockRejectedValue(new Error('Die lokale Übergabe ist nicht verfügbar. Berichte lassen sich als ZIP speichern.'))
    render(<GameTesterReportList {...callbacks} />)
    const read = await screen.findByRole('button', { name: 'Ergebnisse einlesen' })
    await waitFor(() => expect(read).toBeEnabled())
    fireEvent.click(read)
    expect(await screen.findByRole('alert')).toHaveTextContent('Die lokale Übergabe ist nicht verfügbar.')
    expect(store.update).not.toHaveBeenCalled()
  })
})
