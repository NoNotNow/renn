import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { RennWorld } from '@/types/world'
import WorldLightList from './WorldLightList'

const world = {
  world: {
    pointLights: [{ position: [1, 2, 3], intensity: 4 }],
    spotLights: [{ position: [4, 5, 6], target: [0, 0, 0] }],
  },
  entities: [],
} as unknown as RennWorld

describe('WorldLightList', () => {
  it('filters lights by type and search', () => {
    const { rerender } = render(<WorldLightList world={world} onWorldChange={vi.fn()} type="all" query="" hidden={false} />)
    expect(screen.getByText('Point light 1')).toBeTruthy()
    expect(screen.getByText('Spot light 1')).toBeTruthy()
    rerender(<WorldLightList world={world} onWorldChange={vi.fn()} type="spot" query="" hidden={false} />)
    expect(screen.queryByText('Point light 1')).toBeNull()
    expect(screen.getByText('Spot light 1')).toBeTruthy()
    rerender(<WorldLightList world={world} onWorldChange={vi.fn()} type="all" query="point" hidden={false} />)
    expect(screen.queryByText('Spot light 1')).toBeNull()
    expect(screen.getByText('Point light 1')).toBeTruthy()
  })

  it('updates the world light without changing other lights', () => {
    const change = vi.fn()
    render(<WorldLightList world={world} onWorldChange={change} type="all" query="" hidden={false} />)
    fireEvent.change(document.getElementById('world-spot-light-0-color')!, { target: { value: '#ff0000' } })
    expect(change).toHaveBeenCalledWith({
      ...world,
      world: { ...world.world, spotLights: [{ ...world.world.spotLights![0], color: [1, 0, 0] }] },
    })
  })
})
