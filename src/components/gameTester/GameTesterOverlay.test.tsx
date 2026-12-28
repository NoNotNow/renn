import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import GameTesterOverlay from './GameTesterOverlay'
import { DEFAULT_GAME_TESTER_LAYOUT, GAME_TESTER_LAYOUT_COOKIE, readGameTesterLayout } from './gameTesterLayout'

function createHost(width = 1000, height = 800) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const setSize = (nextWidth: number, nextHeight: number) => {
    Object.defineProperty(host, 'clientWidth', { configurable: true, value: nextWidth })
    Object.defineProperty(host, 'clientHeight', { configurable: true, value: nextHeight })
  }
  setSize(width, height)
  return { host, setSize }
}

afterEach(() => {
  cleanup()
  document.cookie = `${GAME_TESTER_LAYOUT_COOKIE}=; max-age=0; path=/`
})

function drag(element: HTMLElement, dx: number, dy: number) {
  fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
  fireEvent.pointerMove(element, { pointerId: 1, clientX: 100 + dx, clientY: 100 + dy })
  fireEvent.pointerUp(element, { pointerId: 1 })
}

describe('Game Tester overlay', () => {
  it('restores position, size, opacity and minimization after remount and resets all layout settings', () => {
    const { host } = createHost()
    const props = { portalTarget: host, visible: true, onHide: vi.fn() }
    const first = render(<GameTesterOverlay {...props}>Tester content</GameTesterOverlay>)
    const drawer = screen.getByTestId('game-tester-panel')
    drag(drawer.firstElementChild as HTMLElement, 80, 60)
    drag(drawer.querySelector('[data-testid="resize-handle-corner"]') as HTMLElement, 30, 40)
    expect(screen.queryByRole('slider')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Layout einstellen' }))
    fireEvent.change(screen.getByRole('slider', { name: 'Deckkraft des Fensters' }), { target: { value: '0.55' } })
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester minimieren' }))
    expect(screen.queryByText('Tester content')).toBeNull()
    expect(readGameTesterLayout()).toEqual({ x: 96, y: 124, width: 420, height: 480, opacity: 0.55, zoom: 1, collapsed: true })
    first.unmount()

    render(<GameTesterOverlay {...props}>Tester content</GameTesterOverlay>)
    const restored = screen.getByTestId('game-tester-panel')
    expect(restored).toHaveStyle({ left: '96px', top: '124px', width: '420px', opacity: '0.55', height: '29px' })
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester aufklappen' }))
    expect(restored).toHaveStyle({ height: '480px' })
    fireEvent.click(screen.getByRole('button', { name: 'Layout einstellen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Layout zurücksetzen' }))
    expect(readGameTesterLayout()).toEqual(DEFAULT_GAME_TESTER_LAYOUT)
    expect(screen.getByTestId('game-tester-panel')).toHaveStyle({ left: '16px', top: '64px', width: '390px', height: '440px' })
  })

  it('fits a smaller viewport, updates persisted geometry and cannot be dragged outside', () => {
    const { host, setSize } = createHost()
    render(<GameTesterOverlay portalTarget={host} visible onHide={vi.fn()} />)
    const drawer = screen.getByTestId('game-tester-panel')
    drag(drawer.firstElementChild as HTMLElement, 500, 300)
    setSize(250, 140)
    fireEvent.resize(window)
    expect(drawer).toHaveStyle({ left: '0px', top: '0px', width: '250px', height: '140px' })
    drag(drawer.firstElementChild as HTMLElement, 100, 100)
    expect(drawer).toHaveStyle({ left: '0px', top: '0px' })
    expect(readGameTesterLayout()).toMatchObject({ x: 0, y: 0, width: 250, height: 140 })
  })

  it('hides without discarding the layout and reports the hide request', () => {
    const { host } = createHost()
    const onHide = vi.fn()
    const { rerender } = render(<GameTesterOverlay portalTarget={host} visible onHide={onHide} />)
    fireEvent.click(screen.getByRole('button', { name: 'Spieltester ausblenden' }))
    expect(onHide).toHaveBeenCalledOnce()
    rerender(<GameTesterOverlay portalTarget={host} visible={false} onHide={onHide} />)
    expect(screen.queryByTestId('game-tester-panel')).toBeNull()
    rerender(<GameTesterOverlay portalTarget={host} visible onHide={onHide} />)
    expect(screen.getByTestId('game-tester-panel')).toHaveStyle({ left: '16px', top: '64px' })
  })
})
