import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GameWorldMap } from './GameWorldMap'

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('GameWorldMap', () => {
  it('shows the live mini-map and opens the full map with overview and close controls', () => {
    const readPose = vi.fn(() => ({
      position: [12, 3, -45] as [number, number, number],
      forward: [0, 0, -1] as [number, number, number],
      source: 'player' as const,
    }))
    render(<GameWorldMap entities={[]} readPose={readPose} />)
    expect(screen.getByRole('img', { name: 'Live mini-map' })).toBeTruthy()
    expect(screen.getByText('Live')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Expand world map' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Top-down world map' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'World overview' }))
    fireEvent.click(screen.getByRole('button', { name: 'My position' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(readPose).toHaveBeenCalled()
  })

  it('persists options and zoom', () => {
    render(<GameWorldMap entities={[]} readPose={() => null} />)
    fireEvent.click(screen.getByRole('button', { name: 'Map options' }))
    fireEvent.click(screen.getByLabelText('Heading up'))
    fireEvent.click(screen.getByLabelText('Place labels'))
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: 'large' } })
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in mini-map' }))
    expect(JSON.parse(localStorage.getItem('gameHubMapOptions')!)).toMatchObject({
      headingUp: true, labels: false, size: 'large', range: 72,
    })
  })

  it('refreshes the live pose on a timer', () => {
    vi.useFakeTimers()
    let x = 0
    const readPose = () => ({ position: [x, 0, 0] as [number, number, number],
      forward: [0, 0, -1] as [number, number, number], source: 'player' as const })
    const { container } = render(<GameWorldMap entities={[]} readPose={readPose} />)
    const first = container.querySelector('pattern')?.getAttribute('x')
    x = 25
    act(() => vi.advanceTimersByTime(200))
    // The mini-map follows the player; the world grid shifts beneath the marker.
    expect(container.querySelector('pattern')?.getAttribute('x')).not.toBe(first)
  })
})
