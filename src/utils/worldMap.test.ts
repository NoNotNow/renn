import { describe, expect, it } from 'vitest'
import type { Entity } from '@/types/world'
import { fitMapScale, mapBounds, mapWorldBounds, mapFeaturesAtLivePositions, placeMapLabels, worldMapFeatures, worldMapLabels } from './worldMap'

describe('world map', () => {
  it('maps visible roads, water and model houses in world X/Z coordinates', () => {
    const entities: Entity[] = [
      { id: 'road', name: 'Main road', position: [10, 0, 20], rotation: [0, Math.PI / 2, 0],
        shape: { type: 'box', width: 30, height: .1, depth: 6 } },
      { id: 'lake', name: 'Lake', position: [0, 0, -20],
        shape: { type: 'cylinder', radius: 5, height: .2 } },
      { id: 'house', name: 'House', position: [-10, 2, 0], model: 'house',
        modelScale: [10, 10, 10], shape: { type: 'box', width: .01, height: .01, depth: .01 } },
      { id: 'hidden-road', visible: false, position: [999, 0, 0],
        shape: { type: 'box', width: 5, height: 1, depth: 5 } },
    ]
    const f = worldMapFeatures(entities)
    expect(f.map(x => x.kind)).toEqual(['road', 'water', 'building'])
    expect(f[0]).toMatchObject({ x: 10, z: 20, width: 30, depth: 6, angle: -90 })
    expect(f[1]?.round).toBe(true)
    expect(f[2]?.width).toBeGreaterThan(8)
  })

  it('uses live positions for moving features and document positions as fallback', () => {
    const features = worldMapFeatures([
      { id: 'moving', name: 'Moving statue', bodyType: 'dynamic', position: [1, 0, 2],
        shape: { type: 'box', width: 3, height: 2, depth: 3 } },
      { id: 'house', name: 'House', position: [4, 0, 5],
        shape: { type: 'box', width: 3, height: 2, depth: 3 } },
    ])
    const live = mapFeaturesAtLivePositions(features, id => id === 'moving' ? [10, 0, 20] : null)
    expect(live[0]).toMatchObject({ x: 10, z: 20, moving: true })
    expect(live[1]).toBe(features[1])
    expect(mapFeaturesAtLivePositions(features, () => null)[0]).toBe(features[0])
  })

  it('includes playable terrain and live position while excluding oversized planes and skyboxes', () => {
    const entities: Entity[] = [
      { id: 'ground', name: 'Ground', position: [0, 0, 0], scale: [100, 100, 1], shape: { type: 'plane' } },
      { id: 'ridge', name: 'Wooded ridge', position: [100, 0, 0], scale: [1, 1, 1],
        shape: { type: 'box', width: 20, height: 5, depth: 20 } },
      { id: 'skybox', name: 'Skybox terrain', position: [900, 0, 0],
        shape: { type: 'box', width: 400, height: 5, depth: 400 } },
    ]
    const bounds = mapWorldBounds([], entities, [150, 0, 0])
    expect(bounds.minX).toBeGreaterThan(0)
    expect(bounds.maxX).toBe(150)
    expect(bounds.maxZ).toBeLessThan(30)
  })

  it('fits the overview and includes a player outside the mapped features', () => {
    const bounds = mapBounds([], [100, 4, -80])
    expect(bounds).toEqual({ minX: 100, maxX: 100, minZ: -80, maxZ: -80 })
    expect(fitMapScale(bounds, 800, 480)).toBeGreaterThan(0)
    expect(mapBounds([])).toEqual({ minX: -50, maxX: 50, minZ: -50, maxZ: 50 })
  })

  it('includes large named terrain and uses generic ground when it is the only extent', () => {
    const terrain: Entity = { id: 'terrain', name: 'Mountain terrain', position: [0, 0, 0],
      shape: { type: 'box', width: 4000, height: 20, depth: 2000 } }
    const ground: Entity = { id: 'ground', name: 'Ground', position: [0, 0, 0],
      shape: { type: 'plane' }, scale: [100, 100, 1] }
    expect(mapWorldBounds([], [terrain, ground]).maxX).toBeGreaterThan(2000)
    expect(mapWorldBounds([], [ground]).maxX).toBeGreaterThan(10000)
  })

  it('labels settlement centers without labeling their decorations', () => {
    const entities: Entity[] = [
      { id: 'center', name: 'Lantern Meadow • roundabout', position: [1, 0, 2] },
      { id: 'lamp', name: 'Lantern Meadow • lamp base', position: [3, 0, 4] },
      { id: 'hidden', name: 'Hidden • plaza base', position: [0, 0, 0], visible: false },
    ]
    expect(worldMapLabels(entities)).toEqual([{ id: 'center', name: 'Lantern Meadow', x: 1, z: 2 }])
  })

  it('shows explicit fixed landmark labels and ignores hidden landmarks', () => {
    expect(worldMapLabels([
      { id: 'shrine', mapLabel: '  Navigation shrine  ', position: [10, 0, 20] },
      { id: 'hidden', mapLabel: 'Hidden', position: [0, 0, 0], visible: false },
    ])).toEqual([{ id: 'shrine', name: 'Navigation shrine', x: 10, z: 20, kind: 'landmark' }])
  })

  it('separates nearby settlement labels in the overview', () => {
    const labels = [
      { id: 'a', name: 'Koi Harbor', x: 0, z: 0 },
      { id: 'b', name: 'Saffron Court', x: 1, z: 1 },
    ]
    const placed = placeMapLabels(labels, 0, 0, .5, 800, 480)
    expect(placed).toHaveLength(2)
    expect(Math.abs(placed[0]!.y - placed[1]!.y)).toBeGreaterThanOrEqual(17)
  })
})
