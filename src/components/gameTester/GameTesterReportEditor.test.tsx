import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collectGameTesterDiagnostics } from '@/gameTester/reports/diagnostics'
import type { GameTesterReport, GameTesterReportCaptureView, GameTesterReportPatch } from '@/gameTester/reports/types'
import type { GameTesterCameraSnapshot } from '@/gameTester/snapshot'
import GameTesterReportEditor from './GameTesterReportEditor'

const store = vi.hoisted(() => ({ loadEditor: vi.fn(), update: vi.fn() }))
vi.mock('@/gameTester/reports/store', () => ({ gameTesterReportStore: store }))

const camera: GameTesterCameraSnapshot = {
  position: [2, 4, 6], quaternion: [0, 0, 0, 1], up: [0, 1, 0], fov: 60, aspect: 1.5, focus: null,
}
const createdAt = '2026-01-01T04:00:00Z'
const reportId = 'report-1'
function capture(id: string, tick: number, screenshot: Blob | null = null): GameTesterReportCaptureView {
  return { id, capturedAt: createdAt, tick, screenshot, camera, diagnostics: collectGameTesterDiagnostics({}) }
}
function draft(id = reportId): GameTesterReport {
  return {
    id, type: 'bug', description: '', status: 'draft', createdAt, updatedAt: createdAt,
    worldId: 'test-world', worldHash: 'hash', buildId: 'build', captureIds: ['capture-1'],
  }
}
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((complete) => { resolve = complete })
  return { promise, resolve }
}

let saved: GameTesterReport
let captures: GameTesterReportCaptureView[]
const createUrl = vi.fn(() => 'blob:test-capture')
const revokeUrl = vi.fn()
const originalCreateUrl = URL.createObjectURL
const originalRevokeUrl = URL.revokeObjectURL

beforeEach(() => {
  saved = draft()
  captures = [capture('capture-1', 42, new Blob(['image'], { type: 'image/png' }))]
  store.loadEditor.mockReset().mockImplementation(async () => ({ report: structuredClone(saved), captures: [...captures] }))
  store.update.mockReset().mockImplementation(async (_id: string, patch: GameTesterReportPatch) => {
    saved = { ...saved, ...patch }
    return structuredClone(saved)
  })
  createUrl.mockClear()
  revokeUrl.mockClear()
  URL.createObjectURL = createUrl
  URL.revokeObjectURL = revokeUrl
})

afterEach(() => {
  cleanup()
  URL.createObjectURL = originalCreateUrl
  URL.revokeObjectURL = originalRevokeUrl
})

function editorProps() {
  return { reportId, onAddCapture: vi.fn(), onRestoreCamera: vi.fn(), onClose: vi.fn() }
}

describe('Bericht bearbeiten', () => {
  it('opens the captured report, auto-saves editable fields, and requires a description to mark it open', async () => {
    const props = editorProps()
    render(<GameTesterReportEditor {...props} />)
    const description = await screen.findByRole('textbox', { name: 'Beschreibung' })
    await waitFor(() => expect(description).toHaveFocus())
    expect(screen.getByRole('button', { name: 'Als offen markieren' })).toBeDisabled()
    expect(await screen.findByRole('img', { name: 'Bild der Aufnahme 1' })).toHaveAttribute('src', 'blob:test-capture')
    fireEvent.change(screen.getByRole('combobox', { name: 'Art des Berichts' }), { target: { value: 'improvement' } })
    fireEvent.change(description, { target: { value: 'Improve visibility' } })
    fireEvent.click(screen.getByRole('button', { name: 'Weitere Angaben' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Titel' }), { target: { value: 'Visibility' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Stichwörter' }), { target: { value: 'camera, game' } })
    await waitFor(() => expect(saved).toMatchObject({ type: 'improvement', description: 'Improve visibility', title: 'Visibility', tags: ['camera', 'game'] }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Als offen markieren' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Als offen markieren' }))
    await waitFor(() => expect(saved.status).toBe('open'))
    expect(await screen.findByText('Offen', { exact: true })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Gespeicherte Kamera laden' }))
    expect(props.onRestoreCamera).toHaveBeenCalledWith(camera)
    fireEvent.click(screen.getByRole('button', { name: 'Aufnahme hinzufügen' }))
    expect(props.onAddCapture).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Bericht schließen' }))
    expect(props.onClose).toHaveBeenCalledOnce()
  })

  it('serializes edits through unmount and waits for pending saves when reopening the same report', async () => {
    const delayed = deferred()
    store.update.mockImplementationOnce(async (_id: string, patch: GameTesterReportPatch) => {
      await delayed.promise
      saved = { ...saved, ...patch }
      return structuredClone(saved)
    })
    const props = editorProps()
    const first = render(<GameTesterReportEditor {...props} />)
    const description = await screen.findByRole('textbox', { name: 'Beschreibung' })
    fireEvent.change(description, { target: { value: 'First edit' } })
    fireEvent.change(description, { target: { value: 'Final edit' } })
    await waitFor(() => expect(store.update).toHaveBeenCalledTimes(1))
    first.unmount()
    expect(revokeUrl).toHaveBeenCalledWith('blob:test-capture')
    render(<GameTesterReportEditor {...props} />)
    expect(store.loadEditor).toHaveBeenCalledTimes(1)
    delayed.resolve()
    expect(await screen.findByRole('textbox', { name: 'Beschreibung' })).toHaveValue('Final edit')
    expect(saved.description).toBe('Final edit')
  })

  it('refreshes capture previews without resetting edits and exposes missing screenshots', async () => {
    const props = editorProps()
    const view = render(<GameTesterReportEditor {...props} captureVersion={0} />)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Beschreibung' }), { target: { value: 'Persistent description' } })
    captures = [...captures, capture('capture-2', 84)]
    view.rerender(<GameTesterReportEditor {...props} captureVersion={1} />)
    expect(await screen.findByText('Aufnahme 2 · Schritt 84')).toBeInTheDocument()
    expect(screen.getByText('Bild nicht verfügbar')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Beschreibung' })).toHaveValue('Persistent description')
    expect(screen.getAllByRole('button', { name: 'Gespeicherte Kamera laden' })).toHaveLength(2)
  })

  it('retains the unsaved value on storage error and retries the failed patch', async () => {
    store.update.mockRejectedValueOnce(new DOMException('Full', 'QuotaExceededError'))
    render(<GameTesterReportEditor {...editorProps()} />)
    const description = await screen.findByRole('textbox', { name: 'Beschreibung' })
    fireEvent.change(description, { target: { value: 'Keep my description' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('Browserspeicher ist voll')
    expect(description).toHaveValue('Keep my description')
    fireEvent.click(screen.getByRole('button', { name: 'Erneut speichern' }))
    await waitFor(() => expect(saved.description).toBe('Keep my description'))
    expect(await screen.findByText('Auf diesem Gerät gespeichert')).toBeInTheDocument()
  })
})
