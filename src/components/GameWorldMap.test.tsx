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
  it('lets phone users show and hide the mini-map', () => {
    const { container } = render(<GameWorldMap entities={[]} readPose={() => null} />)
    const toggle = screen.getByRole('button', { name: 'Show mini-map' })
    expect(container.querySelector('.game-hub-map-mobile-collapsed')).toBeTruthy()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('.game-hub-map-mobile-collapsed')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Hide mini-map' }))
    expect(container.querySelector('.game-hub-map-mobile-collapsed')).toBeTruthy()
  })

  it('shows the live mini-map and opens the full map with overview and close controls', () => {
    const readPose = vi.fn(() => ({
      position: [12, 3, -45] as [number, number, number],
      forward: [0, 0, -1] as [number, number, number],
      source: 'player' as const,
    }))
    render(<GameWorldMap entities={[]} readPose={readPose} />)
    expect(screen.getByRole('group', { name: 'Live mini-map' })).toBeTruthy()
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
    fireEvent.click(screen.getByLabelText('Place markers'))
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: 'large' } })
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in mini-map' }))
    expect(JSON.parse(localStorage.getItem('gameHubMapOptions')!)).toMatchObject({
      headingUp: true, labels: false, size: 'large', range: 72,
    })
  })

  it('uses compact map icons with hover, keyboard and touch tooltips', () => {
    render(<GameWorldMap entities={[
      { id: 'shrine', mapLabel: 'Fox shrine', position: [0, 0, 0] },
      { id: 'town', name: 'Sunstone Court • plaza base', position: [10, 0, 0] },
    ]} readPose={() => ({ position: [0, 0, 0], forward: [0, 0, -1], source: 'player' })} />)
    const shrine = screen.getByRole('button', { name: 'Fox shrine' })
    expect(screen.queryByText('Fox shrine')).toBeNull()
    fireEvent.mouseEnter(shrine)
    expect(screen.getByRole('tooltip').textContent).toBe('Fox shrine')
    fireEvent.mouseLeave(shrine)
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.keyDown(shrine, { key: 'Enter' })
    expect(screen.getByRole('tooltip').textContent).toBe('Fox shrine')
    fireEvent.click(shrine)
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Sunstone Court' }))
    expect(screen.getByRole('tooltip').textContent).toBe('Sunstone Court')
  })

  it('switches to the fitted world view from zoom or options and returns to local view', () => {
    localStorage.setItem('gameHubMapOptions', JSON.stringify({ range: 300, size: 'medium', labels: true }))
    render(<GameWorldMap entities={[]} readPose={() => ({
      position: [12, 0, 10], forward: [0, 0, -1], source: 'player',
    })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out mini-map' }))
    expect(JSON.parse(localStorage.getItem('gameHubMapOptions')!)).toMatchObject({ world: true })
    expect(screen.getByText('World')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in mini-map' }))
    expect(JSON.parse(localStorage.getItem('gameHubMapOptions')!)).toMatchObject({ world: false })
    fireEvent.click(screen.getByRole('button', { name: 'Map options' }))
    fireEvent.click(screen.getByRole('button', { name: 'World overview' }))
    fireEvent.click(screen.getByRole('button', { name: 'Local view' }))
    expect(JSON.parse(localStorage.getItem('gameHubMapOptions')!)).toMatchObject({ world: false, range: 90 })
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
