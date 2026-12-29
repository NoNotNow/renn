import { useCallback, useMemo, useRef, useState, type RefObject } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import GameTesterControls from './GameTesterControls'
import type { GameTesterSession } from './useGameTesterSession'
import { sampleWorld } from '@/data/sampleWorld'
import { GAME_TESTER_SPEED_DEFAULT, type GameTesterSpeedFactor } from '@/runtime/sceneFrameLoop'

vi.mock('@/components/gameTester/GameTesterSaves', () => ({ default: () => null }))
vi.mock('@/components/gameTester/GameTesterReportEditor', () => ({ default: ({ reportId }: { reportId: string }) => <div>Draft {reportId}</div> }))
const reportStore = vi.hoisted(() => ({
  list: vi.fn(async () => []),
  createDraft: vi.fn(async () => ({ id: 'draft-1' })),
  addCapture: vi.fn(async () => ({ id: 'draft-1' })),
}))
vi.mock('@/gameTester/reports/store', () => ({ gameTesterReportStore: reportStore }))

interface HostProps {
  onPausedChange?: (paused: boolean) => void
  paused?: boolean
  onStep?: () => boolean
  speed?: GameTesterSpeedFactor
  onSpeedChange?: (speed: GameTesterSpeedFactor) => void
}

/** Panel host: local session state, the same way Play and the Builder provide it. */
function Host({
  onPausedChange = () => {},
  paused = false,
  onStep = () => true,
  speed = GAME_TESTER_SPEED_DEFAULT,
  onSpeedChange = () => {},
}: HostProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  // The session (`useGameTesterSession`) owns the toggle, including releasing pointer lock; see its own test.
  const toggle = useCallback(() => {
    setOpen((isOpen) => !isOpen)
    if (document.pointerLockElement) document.exitPointerLock?.()
  }, [])
  const session = useMemo<GameTesterSession>(() => ({
    open, setOpen, toggle, paused, setPaused: onPausedChange, speed, setSpeed: onSpeedChange, restoring: false,
    world: sampleWorld, assets: new Map(), worldId: null, generation: 0, getRestoreGeneration: () => 0, snapshot: null,
    onSceneRestored: () => {},
    captureSnapshot: () => null,
    captureWithPreview: async () => { throw new Error('not ready') },
    captureMoment: async () => ({ screenshot: new Blob(['png']) } as never),
    restoreCamera: () => true,
    restore: async () => ({ ok: true, warnings: [] }),
    step: onStep,
  }), [onPausedChange, onSpeedChange, onStep, open, paused, speed, toggle])
  return <div ref={hostRef as RefObject<HTMLDivElement>}><GameTesterControls session={session} hostRef={hostRef} /></div>
}

afterEach(() => {
  document.cookie = 'rennGameTesterLayout=; max-age=0; path=/'
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('optional play tester', () => {
  it('switches between recording, saves and reports without hiding simulation controls', async () => {
    render(<Host />)
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester' }))
    expect(screen.getByRole('tab', { name: 'Aufnahme' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'Problem melden' })).toBeVisible()
    fireEvent.click(screen.getByRole('tab', { name: 'Spielstände' }))
    expect(screen.getByRole('tab', { name: 'Spielstände' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('combobox', { name: 'Zeitlupe' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Problem melden' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Berichte' }))
    expect(screen.getByRole('tab', { name: 'Berichte' })).toHaveAttribute('aria-selected', 'true')
    await screen.findByText('Noch keine Berichte.')
    fireEvent.click(screen.getByRole('tab', { name: 'Aufnahme' }))
    expect(screen.getByRole('button', { name: 'Problem melden' })).toBeVisible()
  })

  it('supports keyboard navigation between the tester tabs', async () => {
    render(<Host />)
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester' }))
    const recording = screen.getByRole('tab', { name: 'Aufnahme' })
    recording.focus()
    fireEvent.keyDown(recording, { key: 'End' })
    expect(screen.getByRole('tab', { name: 'Berichte' })).toHaveFocus()
    await screen.findByText('Noch keine Berichte.')
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Berichte' }), { key: 'ArrowRight' })
    expect(recording).toHaveFocus()
    expect(recording).toHaveAttribute('aria-selected', 'true')
  })

  it('captures a draft with the report shortcut while the panel is hidden and pauses on request', async () => {
    const pause = vi.fn()
    render(<Host onPausedChange={pause} />)
    fireEvent.keyDown(window, { code: 'KeyR', altKey: true, shiftKey: true })
    await waitFor(() => expect(reportStore.createDraft).toHaveBeenCalledOnce())
    expect(pause).toHaveBeenCalledWith(true)
    expect(await screen.findByText('Draft draft-1')).toBeInTheDocument()
    expect(screen.getByTestId('game-tester-panel')).toBeInTheDocument()
  })

  it('starts hidden and opens and hides with the shortcut or launcher', () => {
    render(<Host />)
    expect(screen.queryByTestId('game-tester-panel')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester' }))
    expect(screen.getByTestId('game-tester-panel')).toBeInTheDocument()
    fireEvent.keyDown(window, { code: 'KeyT', altKey: true, shiftKey: true })
    expect(screen.queryByTestId('game-tester-panel')).toBeNull()
    fireEvent.keyDown(window, { code: 'KeyT', altKey: true, shiftKey: true, repeat: true })
    expect(screen.queryByTestId('game-tester-panel')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester' }))
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester ausblenden' }))
    expect(screen.queryByTestId('game-tester-panel')).toBeNull()
  })

  it('releases pointer lock when opening and restores layout preferences', () => {
    const exit = vi.fn()
    const descriptor = Object.getOwnPropertyDescriptor(document, 'pointerLockElement')
    const exitDescriptor = Object.getOwnPropertyDescriptor(document, 'exitPointerLock')
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: document.body })
    Object.defineProperty(document, 'exitPointerLock', { configurable: true, value: exit })
    try {
      const { unmount } = render(<Host />)
      fireEvent.click(screen.getByRole('button', { name: 'Spieltester' }))
      expect(exit).toHaveBeenCalledOnce()
      fireEvent.click(screen.getByRole('button', { name: 'Spieltester minimieren' }))
      expect(screen.queryByRole('slider', { name: 'Deckkraft des Fensters' })).toBeNull()
      unmount()
      render(<Host />)
      fireEvent.click(screen.getByRole('button', { name: 'Spieltester' }))
      expect(screen.getByRole('button', { name: 'Spieltester aufklappen' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Spieltester aufklappen' }))
      fireEvent.click(screen.getByRole('button', { name: 'Layout einstellen' }))
      fireEvent.click(screen.getByRole('button', { name: 'Layout zurücksetzen' }))
      expect(screen.getByRole('slider', { name: 'Deckkraft des Fensters' })).toHaveValue('0.95')
    } finally {
      if (descriptor) Object.defineProperty(document, 'pointerLockElement', descriptor)
      else Reflect.deleteProperty(document, 'pointerLockElement')
      if (exitDescriptor) Object.defineProperty(document, 'exitPointerLock', exitDescriptor)
      else Reflect.deleteProperty(document, 'exitPointerLock')
    }
  })

  it('offers Schritt only while paused and reports each click to the runtime', () => {
    const onStep = vi.fn(() => true)
    const { unmount } = render(<Host onStep={onStep} />)
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester' }))
    expect(screen.getByRole('button', { name: 'Schritt' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Schritt' }))
    expect(onStep).not.toHaveBeenCalled()
    unmount()

    render(<Host paused onStep={onStep} />)
    // The launcher is labelled "Spieltester · Pausiert" while the simulation is held.
    fireEvent.click(screen.getByRole('button', { name: /^Spieltester/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Schritt' }))
    fireEvent.click(screen.getByRole('button', { name: 'Schritt' }))
    expect(onStep).toHaveBeenCalledTimes(2)
  })

  it('keeps Zeitlupe at 1x and resets it when the panel closes', async () => {
    const onSpeedChange = vi.fn()
    render(<Host speed={1} onSpeedChange={onSpeedChange} />)
    expect(onSpeedChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Zeitlupe' }), { target: { value: '0.5' } })
    expect(onSpeedChange).toHaveBeenCalledWith(0.5)
  })

  it('resets a chosen Zeitlupe factor to 1x while the panel is closed', async () => {
    const onSpeedChange = vi.fn()
    render(<Host speed={0.25} onSpeedChange={onSpeedChange} />)
    await waitFor(() => expect(onSpeedChange).toHaveBeenCalledWith(1))
  })
})
