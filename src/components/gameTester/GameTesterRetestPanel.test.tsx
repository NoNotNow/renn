import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collectGameTesterDiagnostics } from '@/gameTester/reports/diagnostics'
import type { GameTesterReportCaptureInput, GameTesterReportCaptureView } from '@/gameTester/reports/types'
import type { GameTesterIdentity } from '@/gameTester/saves/store'
import GameTesterRetestPanel, { type GameTesterRetestPanelProps, type GameTesterRetestHistoryItem } from './GameTesterRetestPanel'

const identity: GameTesterIdentity = { worldId: 'test-world', worldHash: 'hash', buildId: 'new-build' }
const oldImage = new Blob(['old'], { type: 'image/png' })
const secondOldImage = new Blob(['second-old'], { type: 'image/png' })
const newImage = new Blob(['new'], { type: 'image/png' })
const date = '2026-01-01T04:00:00Z'
const camera = { position: [1, 2, 3] as [number, number, number], quaternion: [0, 0, 0, 1] as [number, number, number, number], up: [0, 1, 0] as [number, number, number], fov: 60, aspect: 1.5, focus: null }
const original = (id: string, tick: number, screenshot: Blob): GameTesterReportCaptureView => ({
  id, tick, screenshot, camera, capturedAt: date,
  diagnostics: collectGameTesterDiagnostics({ worldId: 'test-world', buildId: 'old-build' }),
})
const originals = [original('first', 10, oldImage), original('second', 20, secondOldImage)]
const fresh: GameTesterReportCaptureInput = {
  payload: {
    world: { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities: [] }, assets: new Map(),
    snapshot: {
      ...identity, version: 1, capturedAt: date, simulation: { tick: 30, time: .5, entities: [], activeAvatarId: null, scripts: null }, camera,
      diagnostics: { unsupported: [] },
    },
  },
  screenshot: newImage, diagnostics: collectGameTesterDiagnostics({ worldId: 'test-world' }),
}
const originalCreateUrl = URL.createObjectURL
const originalRevokeUrl = URL.revokeObjectURL
const revoke = vi.fn()

beforeEach(() => {
  URL.createObjectURL = vi.fn((blob) => blob === oldImage ? 'blob:old' : blob === secondOldImage ? 'blob:second-old' : 'blob:new')
  revoke.mockClear()
  URL.revokeObjectURL = revoke
})

afterEach(() => {
  cleanup()
  URL.createObjectURL = originalCreateUrl
  URL.revokeObjectURL = originalRevokeUrl
})

function props(): GameTesterRetestPanelProps & {
  onLoadOriginal: ReturnType<typeof vi.fn<GameTesterRetestPanelProps['onLoadOriginal']>>
  onCapture: ReturnType<typeof vi.fn<GameTesterRetestPanelProps['onCapture']>>
  onSaveResult: ReturnType<typeof vi.fn<GameTesterRetestPanelProps['onSaveResult']>>
} {
  return {
    reportId: 'test-report', originals, currentIdentity: identity, history: [],
    compatibility: { first: { allowed: true }, second: { allowed: true } },
    onLoadOriginal: vi.fn(async () => ({ message: 'Situation geladen.', warnings: ['Physics contact cache and suspension internals'] })),
    onCapture: vi.fn(async () => fresh), onSaveResult: vi.fn(async () => {}), onClose: vi.fn(),
  }
}

describe('Game Tester retest panel', () => {
  it('selects an immutable original, requires loading it, compares a new screenshot and saves outcome and note', async () => {
    const callbacks = props()
    render(<GameTesterRetestPanel {...callbacks} />)
    expect(await screen.findByRole('img', { name: 'Altes Bild' })).toHaveAttribute('src', 'blob:old')
    expect(screen.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeDisabled()
    fireEvent.change(screen.getByRole('combobox', { name: 'Alte Aufnahme' }), { target: { value: 'second' } })
    expect(await screen.findByRole('img', { name: 'Altes Bild' })).toHaveAttribute('src', 'blob:second-old')
    expect(revoke).toHaveBeenCalledWith('blob:old')
    fireEvent.click(screen.getByRole('button', { name: 'Alte Situation laden' }))
    await waitFor(() => expect(callbacks.onLoadOriginal).toHaveBeenCalledWith('second', false))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeEnabled())
    expect(screen.getByText('Hinweise zum Laden (1)')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Neues Bild aufnehmen' }))
    expect(await screen.findByRole('img', { name: 'Neues Bild' })).toHaveAttribute('src', 'blob:new')
    expect(screen.getByRole('img', { name: 'Altes Bild' })).toHaveAttribute('src', 'blob:second-old')
    fireEvent.change(screen.getByRole('combobox', { name: 'Was ist das Ergebnis?' }), { target: { value: 'fixed' } })
    expect(screen.getByRole('button', { name: 'Ergebnis speichern' })).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox', { name: 'Notiz' }), { target: { value: ' Der Fehler ist weg. ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ergebnis speichern' }))
    await waitFor(() => expect(callbacks.onSaveResult).toHaveBeenCalledWith({ originalCaptureId: 'second', outcome: 'fixed', note: 'Der Fehler ist weg.', capture: fresh }))
    expect(await screen.findByText('Dein Ergebnis ist gespeichert.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Ergebnis speichern' })).toBeDisabled()
  })

  it('blocks incompatible worlds, requires explicit confirmation for another build and exposes loading errors', async () => {
    const callbacks = props()
    callbacks.compatibility = {
      first: { allowed: false, message: 'Die Welt passt nicht zu dieser Aufnahme.' },
      second: { allowed: true, requiresConfirmation: true, message: 'Die Spielversion ist anders.' },
    }
    let reject!: (error: Error) => void
    callbacks.onLoadOriginal.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    render(<GameTesterRetestPanel {...callbacks} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Die Welt passt nicht')
    expect(screen.getByRole('button', { name: 'Alte Situation laden' })).toBeDisabled()
    fireEvent.change(screen.getByRole('combobox', { name: 'Alte Aufnahme' }), { target: { value: 'second' } })
    fireEvent.click(screen.getByRole('button', { name: 'Alte Situation laden' }))
    expect(callbacks.onLoadOriginal).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Andere Spielversion verwenden' })).toHaveTextContent('Die Spielversion ist anders.')
    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem laden' }))
    expect(callbacks.onLoadOriginal).toHaveBeenCalledWith('second', true)
    expect(screen.getByRole('combobox', { name: 'Alte Aufnahme' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Nachtest schließen' })).toBeDisabled()
    reject(new Error('Die alte Situation konnte nicht geladen werden.'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Die alte Situation konnte nicht geladen werden.')
    expect(screen.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeDisabled()
  })

  it('keeps unsaved comparisons and notes after persistence failure and prevents saving after identity changes', async () => {
    const callbacks = props()
    callbacks.onSaveResult.mockRejectedValueOnce(new DOMException('Full', 'QuotaExceededError'))
    const panel = render(<GameTesterRetestPanel {...callbacks} />)
    fireEvent.click(screen.getByRole('button', { name: 'Alte Situation laden' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Neues Bild aufnehmen' }))
    await screen.findByRole('img', { name: 'Neues Bild' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Was ist das Ergebnis?' }), { target: { value: 'notReproducible' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Notiz' }), { target: { value: 'Fehler nicht mehr sichtbar.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ergebnis speichern' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Browserspeicher ist voll')
    expect(screen.getByRole('textbox', { name: 'Notiz' })).toHaveValue('Fehler nicht mehr sichtbar.')
    expect(screen.getByRole('img', { name: 'Neues Bild' })).toHaveAttribute('src', 'blob:new')
    panel.rerender(<GameTesterRetestPanel {...callbacks} currentIdentity={{ ...identity, worldHash: 'different' }} />)
    expect(screen.getByRole('button', { name: 'Ergebnis speichern' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeDisabled()
    expect(callbacks.onSaveResult).toHaveBeenCalledOnce()
  })

  it('allows viewing a prior comparison without changing the report or reusing its saved result', async () => {
    const callbacks = props()
    const history: GameTesterRetestHistoryItem[] = [{ id: 'result-1', originalCaptureId: 'second', outcome: 'stillPresent', note: 'Immer noch da.', createdAt: date, screenshot: newImage, tick: 50 }]
    render(<GameTesterRetestPanel {...callbacks} history={history} />)
    expect(screen.getByText('Immer noch da.')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Bilder ansehen' }))
    expect(await screen.findByRole('img', { name: 'Altes Bild' })).toHaveAttribute('src', 'blob:second-old')
    expect(await screen.findByRole('img', { name: 'Neues Bild' })).toHaveAttribute('src', 'blob:new')
    expect(screen.getByRole('button', { name: 'Ergebnis speichern' })).toBeDisabled()
    expect(callbacks.onLoadOriginal).not.toHaveBeenCalled()
    expect(callbacks.onSaveResult).not.toHaveBeenCalled()
  })

  it('translates unexpected runtime errors into a simple German message and allows a retry', async () => {
    const callbacks = props()
    callbacks.onLoadOriginal.mockRejectedValueOnce(new Error('Runtime is still initializing'))
    render(<GameTesterRetestPanel {...callbacks} />)
    fireEvent.click(screen.getByRole('button', { name: 'Alte Situation laden' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Das Spiel startet noch. Versuche es gleich noch einmal.')
    expect(screen.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Alte Situation laden' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeEnabled())
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
