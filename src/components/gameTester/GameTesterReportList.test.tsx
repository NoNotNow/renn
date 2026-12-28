import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GameTesterReport, GameTesterReportPatch } from '@/gameTester/reports/types'
import GameTesterReportList from './GameTesterReportList'

const store = vi.hoisted(() => ({ list: vi.fn(), loadEditor: vi.fn(), update: vi.fn(), remove: vi.fn() }))
vi.mock('@/gameTester/reports/store', () => ({ gameTesterReportStore: store }))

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
