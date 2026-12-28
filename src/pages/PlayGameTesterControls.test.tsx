import { useRef } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PlayGameTesterControls from './PlayGameTesterControls'
import { sampleWorld } from '@/data/sampleWorld'

vi.mock('@/components/gameTester/GameTesterSaves', () => ({ default: () => null }))

function Host() {
  const hostRef = useRef<HTMLDivElement>(null)
  return <div ref={hostRef}><PlayGameTesterControls hostRef={hostRef} world={sampleWorld} worldId={null} assets={new Map()}
    captureSnapshot={() => null} restore={async () => ({ ok: true, warnings: [] })} paused={false} restoring={false} onPausedChange={() => {}} /></div>
}

afterEach(() => {
  document.cookie = 'rennGameTesterLayout=; max-age=0; path=/'
  vi.restoreAllMocks()
})

describe('optional play tester', () => {
  it('starts hidden and opens and hides with the shortcut or launcher', () => {
    render(<Host />)
    expect(screen.queryByTestId('game-tester-panel')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Game Tester' }))
    expect(screen.getByTestId('game-tester-panel')).toBeInTheDocument()
    fireEvent.keyDown(window, { code: 'KeyT', altKey: true, shiftKey: true })
    expect(screen.queryByTestId('game-tester-panel')).toBeNull()
    fireEvent.keyDown(window, { code: 'KeyT', altKey: true, shiftKey: true, repeat: true })
    expect(screen.queryByTestId('game-tester-panel')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Game Tester' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hide Game Tester' }))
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
      fireEvent.click(screen.getByRole('button', { name: 'Game Tester' }))
      expect(exit).toHaveBeenCalledOnce()
      fireEvent.click(screen.getByRole('button', { name: 'Minimize Game Tester' }))
      expect(screen.queryByRole('slider', { name: 'Overlay opacity' })).toBeNull()
      unmount()
      render(<Host />)
      fireEvent.click(screen.getByRole('button', { name: 'Game Tester' }))
      expect(screen.getByRole('button', { name: 'Expand Game Tester' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Expand Game Tester' }))
      fireEvent.click(screen.getByRole('button', { name: 'Reset layout' }))
      expect(screen.getByRole('slider', { name: 'Overlay opacity' })).toHaveValue('0.95')
    } finally {
      if (descriptor) Object.defineProperty(document, 'pointerLockElement', descriptor)
      else Reflect.deleteProperty(document, 'pointerLockElement')
      if (exitDescriptor) Object.defineProperty(document, 'exitPointerLock', exitDescriptor)
      else Reflect.deleteProperty(document, 'exitPointerLock')
    }
  })
})
