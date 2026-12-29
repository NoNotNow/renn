import { useCallback, useMemo, useRef, useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import GameTesterControls from './GameTesterControls'
import type { GameTesterSession } from './useGameTesterSession'
import { sampleWorld } from '@/data/sampleWorld'
import { gameTesterWorldHash, type GameTesterSavePayload } from '@/gameTester/snapshot'
import { collectGameTesterDiagnostics } from '@/gameTester/reports/diagnostics'
import type { GameTesterReportCaptureInput } from '@/gameTester/reports/types'

const store = vi.hoisted(() => ({
  list: vi.fn(async () => []),
  createDraft: vi.fn(async () => ({ id: 'report' })),
  loadEditor: vi.fn(),
  listRetests: vi.fn(async () => []),
  loadCapture: vi.fn(),
  addRetest: vi.fn(async () => {}),
}))
vi.mock('@/gameTester/reports/store', () => ({ gameTesterReportStore: store }))
vi.mock('./GameTesterReportEditor', () => ({ default: () => null }))
vi.mock('./GameTesterSaves', () => ({
  default: ({ restore }: { restore: GameTesterSession['restore'] }) => (
    <button type="button" onClick={() => void restore(otherSave, false)}>Anderen Spielstand laden</button>
  ),
}))

const worldHash = gameTesterWorldHash(sampleWorld)
const diagnostics = collectGameTesterDiagnostics({ worldId: 'current', worldHash, buildId: 'current-build' })
const snapshot: GameTesterSavePayload['snapshot'] = {
  version: 1, worldId: 'current', worldHash, buildId: 'current-build', capturedAt: '2026-01-01T00:00:00Z',
  simulation: { tick: 10, time: 0.1, entities: [], activeAvatarId: null, scripts: null },
  camera: null, diagnostics: { unsupported: [] },
}
const payload: GameTesterSavePayload = { world: sampleWorld, assets: new Map(), snapshot }
const otherSave: GameTesterSavePayload = { ...payload, snapshot: { ...snapshot, simulation: { ...snapshot.simulation, tick: 99 } } }
const foreignOriginal: GameTesterSavePayload = {
  ...payload, snapshot: { ...snapshot, worldId: 'foreign', worldHash: 'fnv1a32:12345678', buildId: 'old-build' },
}
const capture: GameTesterReportCaptureInput = { payload, screenshot: null, diagnostics }
const assets = new Map<string, Blob>()
const currentWorldId = 'current'

function Host({ captureMoment, restoreSpy }: {
  captureMoment: GameTesterSession['captureMoment']
  restoreSpy: (payload: GameTesterSavePayload) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const generationRef = useRef(0)
  const [generation, setGeneration] = useState(0)
  const [open, setOpen] = useState(true)
  const [paused, setPaused] = useState(false)
  const restore = useCallback<GameTesterSession['restore']>(async (next) => {
    restoreSpy(next)
    setGeneration(++generationRef.current)
    return { ok: true, warnings: [] }
  }, [restoreSpy])
  const session = useMemo<GameTesterSession>(() => ({
    open, setOpen, toggle: () => setOpen(previous => !previous), paused, setPaused,
    speed: 1, setSpeed: () => {}, restoring: false, world: sampleWorld, assets, worldId: currentWorldId,
    generation, getRestoreGeneration: () => generationRef.current, snapshot: null, onSceneRestored: () => {},
    captureSnapshot: () => snapshot, captureWithPreview: async () => ({ payload, preview: null }),
    captureMoment, restoreCamera: () => true, restore, step: () => true,
  }), [open, paused, generation, captureMoment, restore])
  return <div ref={hostRef}><GameTesterControls session={session} hostRef={hostRef} /></div>
}

async function openRetest(captureMoment = vi.fn(async () => capture)) {
  store.loadEditor.mockResolvedValue({
    captures: [{ id: 'original', tick: 10, capturedAt: snapshot.capturedAt, screenshot: null, camera: null, diagnostics,
      snapshotIdentity: { version: 1, worldId: 'foreign', worldHash: foreignOriginal.snapshot.worldHash,
        buildId: 'old-build', privacyRedacted: false, hasUnsupported: false } }],
  })
  store.loadCapture.mockResolvedValue({ payload: foreignOriginal })
  const restoreSpy = vi.fn()
  render(<Host captureMoment={captureMoment} restoreSpy={restoreSpy} />)
  fireEvent.keyDown(window, { code: 'KeyR', altKey: true, shiftKey: true })
  await screen.findByRole('button', { name: 'Nachtesten' })
  fireEvent.click(screen.getByRole('button', { name: 'Nachtesten' }))
  await screen.findByRole('button', { name: 'Alte Situation laden' })
  return { restoreSpy, captureMoment }
}

async function startRetest(captureMoment = vi.fn(async () => capture)) {
  const result = await openRetest(captureMoment)
  fireEvent.click(screen.getByRole('button', { name: 'Alte Situation laden' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeEnabled())
  return result
}

afterEach(() => {
  cleanup()
  document.cookie = 'rennGameTesterLayout=; max-age=0; path=/'
  vi.clearAllMocks()
})

describe('retest restore ownership', () => {
  it('saves a comparison after a successful cross-world attempt', async () => {
    const { restoreSpy } = await startRetest()
    expect(restoreSpy).toHaveBeenCalledWith(expect.objectContaining({
      world: sampleWorld, snapshot: expect.objectContaining({ worldId: currentWorldId, worldHash: foreignOriginal.snapshot.worldHash }),
    }))
    fireEvent.click(screen.getByRole('button', { name: 'Neues Bild aufnehmen' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Notiz' })).toBeEnabled())
    fireEvent.change(screen.getByRole('combobox', { name: 'Was ist das Ergebnis?' }), { target: { value: 'fixed' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Notiz' }), { target: { value: 'Behoben' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ergebnis speichern' }))
    await waitFor(() => expect(store.addRetest).toHaveBeenCalledWith('report', 'original', capture, 'fixed', 'Behoben'))
  })

  it('allows cross-world attempts but invalidates the retest when another save is loaded in the same world', async () => {
    const { restoreSpy, captureMoment } = await startRetest()
    expect(restoreSpy).toHaveBeenCalledWith(expect.objectContaining({
      world: sampleWorld, snapshot: expect.objectContaining({ worldId: currentWorldId, worldHash: foreignOriginal.snapshot.worldHash }),
    }))
    fireEvent.click(screen.getByRole('button', { name: 'Neues Bild aufnehmen' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Notiz' })).toBeEnabled())
    fireEvent.change(screen.getByRole('combobox', { name: 'Was ist das Ergebnis?' }), { target: { value: 'fixed' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Notiz' }), { target: { value: 'Vergleich' } })
    expect(screen.getByRole('button', { name: 'Ergebnis speichern' })).toBeEnabled()

    fireEvent.click(screen.getByRole('tab', { name: 'Spielstände' }))
    fireEvent.click(screen.getByRole('button', { name: 'Anderen Spielstand laden' }))
    expect(restoreSpy).toHaveBeenLastCalledWith(otherSave)
    fireEvent.click(screen.getByRole('tab', { name: 'Aufnahme' }))
    expect(screen.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Ergebnis speichern' })).toBeDisabled()
    expect(store.addRetest).not.toHaveBeenCalled()
    expect(captureMoment).toHaveBeenCalledTimes(2)
  })

  it('discards a capture that finishes after another save is loaded', async () => {
    let finishCapture!: (value: GameTesterReportCaptureInput) => void
    const captureMoment = vi.fn<() => Promise<GameTesterReportCaptureInput>>()
      .mockResolvedValueOnce(capture)
      .mockImplementationOnce(() => new Promise(resolve => { finishCapture = resolve }))
    await startRetest(captureMoment)
    fireEvent.click(screen.getByRole('button', { name: 'Neues Bild aufnehmen' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Spielstände' }))
    fireEvent.click(screen.getByRole('button', { name: 'Anderen Spielstand laden' }))
    await act(async () => { finishCapture(capture) })
    fireEvent.click(screen.getByRole('tab', { name: 'Aufnahme' }))
    expect(screen.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Ergebnis speichern' })).toBeDisabled()
    expect(store.addRetest).not.toHaveBeenCalled()
  })

  it('does not replace a newer save when loading the original finishes late', async () => {
    const { restoreSpy } = await openRetest()
    let finishLoad!: (value: { payload: GameTesterSavePayload }) => void
    store.loadCapture.mockImplementationOnce(() => new Promise(resolve => { finishLoad = resolve }))
    fireEvent.click(screen.getByRole('button', { name: 'Alte Situation laden' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Spielstände' }))
    fireEvent.click(screen.getByRole('button', { name: 'Anderen Spielstand laden' }))
    await act(async () => { finishLoad({ payload: foreignOriginal }) })
    expect(restoreSpy).toHaveBeenCalledTimes(1)
    expect(restoreSpy).toHaveBeenCalledWith(otherSave)
    fireEvent.click(screen.getByRole('tab', { name: 'Aufnahme' }))
    expect(screen.getByRole('button', { name: 'Neues Bild aufnehmen' })).toBeDisabled()
  })
})
