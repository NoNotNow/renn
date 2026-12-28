import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import GameTesterSimControls from './GameTesterSimControls'
import { gameTesterSpeedLabel } from './gameTesterSimLabels'

describe('game tester simulation controls', () => {
  it('labels the Zeitlupe factors in German and defaults to 1x', () => {
    expect(gameTesterSpeedLabel(1)).toBe('1x')
    expect(gameTesterSpeedLabel(0.5)).toBe('0,5x')
    expect(gameTesterSpeedLabel(0.25)).toBe('0,25x')
    expect(gameTesterSpeedLabel(0.1)).toBe('0,1x')
    render(<GameTesterSimControls paused restoring={false} speed={1} onSpeedChange={() => {}} onStep={() => true} />)
    const select = screen.getByRole('combobox', { name: 'Zeitlupe' })
    expect(select).toHaveValue('1')
    expect(screen.getByRole('option', { name: '1x' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: '0,5x' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: '0,25x' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: '0,1x' })).toBeInTheDocument()
  })

  it('reports a chosen Zeitlupe factor', () => {
    const onSpeedChange = vi.fn()
    render(<GameTesterSimControls paused restoring={false} speed={1} onSpeedChange={onSpeedChange} onStep={() => true} />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Zeitlupe' }), { target: { value: '0.25' } })
    expect(onSpeedChange).toHaveBeenCalledWith(0.25)
  })

  it('only offers Schritt while the simulation is paused by the tester', () => {
    const onStep = vi.fn(() => true)
    const { unmount } = render(<GameTesterSimControls paused={false} restoring={false} speed={1} onSpeedChange={() => {}} onStep={onStep} />)
    expect(screen.getByRole('button', { name: 'Schritt' })).toBeDisabled()
    expect(screen.getByText('Schritt ist nur bei pausiertem Spiel möglich.')).toBeInTheDocument()
    unmount()

    render(<GameTesterSimControls paused restoring={false} speed={1} onSpeedChange={() => {}} onStep={onStep} />)
    const step = screen.getByRole('button', { name: 'Schritt' })
    expect(step).toBeEnabled()
    fireEvent.click(step)
    expect(onStep).toHaveBeenCalledOnce()
  })

  it('blocks Schritt while a save is being restored', () => {
    render(<GameTesterSimControls paused restoring speed={1} onSpeedChange={() => {}} onStep={() => true} />)
    expect(screen.getByRole('button', { name: 'Schritt' })).toBeDisabled()
  })
})
