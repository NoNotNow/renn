import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { gameTesterSaveStore } from '@/gameTester/saves/store'
import type { GameTesterSavePayload } from '@/gameTester/snapshot'
import GameTesterSaves from './GameTesterSaves'

const payload: GameTesterSavePayload = {
  world: { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities: [] },
  assets: new Map(),
  snapshot: {
    version: 1, worldId: 'test-world', worldHash: 'world-hash', buildId: 'old-build', capturedAt: '2026-01-01T04:00:00Z',
    simulation: {
      tick: 42, time: 0.7, activeAvatarId: 'player', scripts: null,
      entities: [{ id: 'player', position: [1, 2, 3], quaternion: [0, 0, 0, 1], scale: [1, 1, 1], linearVelocity: null, angularVelocity: null }],
    },
    camera: null, diagnostics: { unsupported: ['random state'] },
  },
}

afterEach(async () => {
  cleanup()
  const saves = await gameTesterSaveStore.list()
  await Promise.all(saves.map((save) => gameTesterSaveStore.remove(save.id)))
})

describe('Game Tester saved games', () => {
  it('creates a quick save without a screenshot and restores it paused', async () => {
    const capture = vi.fn(() => payload)
    const restore = vi.fn(async () => ({ ok: true, warnings: ['Physics contact cache was unavailable'] }))
    const panel = render(<GameTesterSaves capture={capture} restore={restore} currentIdentity={payload.snapshot} />)
    fireEvent.click(screen.getByRole('button', { name: 'Schnell speichern' }))
    await screen.findByText('Gespeichert: Schnellspeicherstand.')
    expect(screen.getByText('Kein Bild')).toBeVisible()
    expect(screen.queryByRole('img')).toBeNull()
    const limitations = screen.getByText('Was fehlt beim Speichern? (1)')
    expect(limitations.closest('details')).not.toHaveAttribute('open')
    fireEvent.click(limitations)
    expect(screen.getByText('Der Zufallszustand fehlt.')).toBeVisible()
    panel.unmount()

    render(<GameTesterSaves capture={capture} restore={restore} currentIdentity={payload.snapshot} />)
    await screen.findByRole('button', { name: /Spielstand auswählen: Schnellspeicherstand/ })
    fireEvent.click(screen.getByRole('button', { name: 'Schnell laden' }))
    await waitFor(() => expect(restore).toHaveBeenCalledWith(payload, true))
    const warnings = await screen.findByText('Hinweise zum Laden (1)')
    expect(warnings.closest('details')).not.toHaveAttribute('open')
    fireEvent.click(warnings)
    expect(screen.getByText('Gespeicherte Physikkontakte fehlen.')).toBeVisible()
    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('requires explicit confirmation to load a save created on a different build', async () => {
    const saved = await gameTesterSaveStore.save(payload, { name: 'Old game' })
    const capture = vi.fn(() => payload)
    const restore = vi.fn(async () => ({ ok: true, warnings: ['Ein Teil des Spielzustands konnte nicht gespeichert werden.'] }))
    render(<GameTesterSaves capture={capture} restore={restore} currentIdentity={{ ...payload.snapshot, buildId: 'new-build' }} />)
    await screen.findByRole('button', { name: /Spielstand auswählen: Old game/ })
    expect(screen.getByText(/Spielversion ist anders/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pausiert laden' }))
    fireEvent.click(screen.getByRole('button', { name: /^Laden$/ }))
    const confirm = await screen.findByRole('button', { name: 'Trotzdem laden' })
    expect(restore).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Andere Spielversion laden' })).toContainElement(confirm)
    fireEvent.click(confirm)
    await waitFor(() => expect(restore).toHaveBeenCalledWith(payload, false))
    expect(capture).not.toHaveBeenCalled()
    expect((await gameTesterSaveStore.load(saved.id)).payload.snapshot.buildId).toBe('old-build')
  })

  it('confirms deletion in a dialog and shows progress while deleting', async () => {
    await gameTesterSaveStore.save(payload, { name: 'Teststand' })
    let finish!: () => void
    const remove = vi.spyOn(gameTesterSaveStore, 'remove').mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
    render(<GameTesterSaves capture={() => payload} restore={async () => ({ ok: true, warnings: [] })} currentIdentity={payload.snapshot} />)
    await screen.findByRole('button', { name: /Spielstand auswählen: Teststand/ })
    fireEvent.click(screen.getByRole('button', { name: 'Löschen' }))
    const dialog = screen.getByRole('dialog', { name: 'Spielstand löschen' })
    expect(dialog).toHaveTextContent('Teststand')
    expect(remove).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Löschen' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ja, löschen' }))
    expect(within(screen.getByRole('dialog')).getByRole('status')).toHaveTextContent('Spielstand wird gelöscht')
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Abbrechen' })).toBeDisabled()
    finish()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    remove.mockRestore()
  })

  it('uses the screenshot and payload from one asynchronous capture for the save', async () => {
    const capture = vi.fn(() => payload)
    const screenshot = 'data:image/jpeg;base64,c2NyZWVuc2hvdA=='
    const captureWithPreview = vi.fn(async () => ({ payload, preview: screenshot }))
    const restore = vi.fn(async () => ({ ok: true, warnings: [] }))
    render(<GameTesterSaves capture={capture} captureWithPreview={captureWithPreview} restore={restore} currentIdentity={payload.snapshot} />)
    fireEvent.click(screen.getByRole('button', { name: 'Schnell speichern' }))
    await screen.findByText('Gespeichert: Schnellspeicherstand.')
    expect(await screen.findByRole('img', { name: 'Bild von Schnellspeicherstand' })).toHaveAttribute('src', screenshot)
    expect(captureWithPreview).toHaveBeenCalledOnce()
    expect(capture).not.toHaveBeenCalled()
    const [saved] = await gameTesterSaveStore.list()
    expect((await gameTesterSaveStore.load(saved.id)).payload.snapshot).toEqual(payload.snapshot)
  })

  it('shows no image when screenshot conversion is unavailable', async () => {
    const capture = vi.fn(() => payload)
    const captureWithPreview = vi.fn(async () => ({ payload, preview: null }))
    render(<GameTesterSaves capture={capture} captureWithPreview={captureWithPreview} restore={async () => ({ ok: true, warnings: [] })} currentIdentity={payload.snapshot} />)
    fireEvent.click(screen.getByRole('button', { name: 'Schnell speichern' }))
    await screen.findByText('Gespeichert: Schnellspeicherstand.')
    expect(screen.getByText('Kein Bild')).toBeVisible()
    expect(capture).not.toHaveBeenCalled()
  })

  it('groups unique limitations and keeps restore failure and build warnings visible', async () => {
    const first = 'Interner Zustand von car2 (car/1) wird nicht erfasst.'
    const second = 'Transformer car/2 enthält nicht serialisierbaren Zustand.'
    const savedPayload = { ...payload, snapshot: { ...payload.snapshot, diagnostics: { unsupported: ['random state', first, second, first] } } }
    await gameTesterSaveStore.save(savedPayload, { name: 'Partial' })
    const restore = vi.fn(async () => ({ ok: false, warnings: ['Missing entity car', 'Build identity unavailable', first] }))
    render(<GameTesterSaves capture={() => savedPayload} restore={restore} currentIdentity={savedPayload.snapshot} />)
    const summary = await screen.findByText('Was fehlt beim Speichern? (3)')
    expect(summary.closest('details')).not.toHaveAttribute('open')
    fireEvent.click(summary)
    expect(screen.getByText('Transformer (2)')).toBeVisible()
    expect(screen.getAllByText(first)).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: /^Laden$/ }))
    await waitFor(() => expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
      'Die Spielversion ist unbekannt.', expect.stringMatching(/^Das Objekt car fehlt\.(?: \(Error: Missing entity car\))?$/),
    ]))
    expect(screen.getByText('Hinweise zum Laden (3)').closest('details')).not.toHaveAttribute('open')
  })
})
