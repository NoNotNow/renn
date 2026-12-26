import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GameWorldMap } from './GameWorldMap'

describe('GameWorldMap', () => {
  it('opens the map with the live player position and supports overview and closing', () => {
    const readPose = vi.fn(() => ({
      position: [12, 3, -45] as [number, number, number],
      forward: [0, 0, -1] as [number, number, number],
      source: 'player' as const,
    }))
    render(<GameWorldMap entities={[]} readPose={readPose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Game Hub · Map' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('Player · X 12.0 · Y 3.0 · Z -45.0')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Top-down world map' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'World overview' }))
    fireEvent.click(screen.getByRole('button', { name: 'My position' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(readPose).toHaveBeenCalled()
  })
})
