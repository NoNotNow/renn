import { useRef } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PlayGameTesterControls from './PlayGameTesterControls'
import { sampleWorld } from '@/data/sampleWorld'

vi.mock('@/components/gameTester/GameTesterSaves', () => ({ default: () => null }))
vi.mock('@/components/gameTester/GameTesterReportEditor', () => ({ default: ({ reportId }: { reportId: string }) => <div>Draft {reportId}</div> }))
const reportStore = vi.hoisted(() => ({
  list: vi.fn(async () => []),
  createDraft: vi.fn(async () => ({ id: 'draft-1' })),
  addCapture: vi.fn(async () => ({ id: 'draft-1' })),
}))
vi.mock('@/gameTester/reports/store', () => ({ gameTesterReportStore: reportStore }))

function Host({ onPausedChange = () => {} }: { onPausedChange?: (paused: boolean) => void }) {
  const hostRef = useRef<HTMLDivElement>(null)
  return <div ref={hostRef}><PlayGameTesterControls hostRef={hostRef} world={sampleWorld} worldId={null} assets={new Map()}
    captureSnapshot={() => null} captureWithPreview={async () => { throw new Error('not ready') }}
    captureMoment={async () => ({ screenshot: new Blob(['png']) } as never)} restoreCamera={() => true}
    restore={async () => ({ ok: true, warnings: [] })} paused={false} restoring={false} onPausedChange={onPausedChange} /></div>
}

afterEach(() => {
  document.cookie = 'rennGameTesterLayout=; max-age=0; path=/'
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('optional play tester', () => {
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
})
