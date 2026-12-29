import { describe, expect, it, vi } from 'vitest'
import type { Entity } from '@/types/world'
import { createRegistryGameAPI } from './registryGameApi'

function makeRegistry(offset: number) {
  return {
    get: vi.fn(() => undefined),
    getPosition: vi.fn((): [number, number, number] => [offset, 2, 3]),
    getRotation: vi.fn((): [number, number, number] => [4, offset, 6]),
    getUpVector: vi.fn((): [number, number, number] => [0, 1, 0]),
    getForwardVector: vi.fn((): [number, number, number] => [0, 0, -1]),
    setPositionXYZ: vi.fn(),
    setRotationEuler: vi.fn(),
    resetRotation: vi.fn(),
    addVectorToPosition: vi.fn(),
    setColor: vi.fn(),
    getColor: vi.fn(() => null),
  }
}

describe('createRegistryGameAPI', () => {
  it('resolves the current registry for each pose operation', () => {
    const first = makeRegistry(1)
    const second = makeRegistry(9)
    let registry: ReturnType<typeof makeRegistry> | null = first
    const api = createRegistryGameAPI({
      getRegistry: () => registry,
      getPhysicsWorld: () => null,
      entities: [],
      timeRef: { current: 0 },
    })

    expect(api.getPosition('car')).toEqual([1, 2, 3])
    expect(first.getPosition).toHaveBeenCalledWith('car')
    registry = second
    expect(api.getRotation('car')).toEqual([4, 9, 6])
    expect(second.getRotation).toHaveBeenCalledWith('car')
    expect(api.getUpVector('car')).toEqual([0, 1, 0])
    expect(api.getForwardVector('car')).toEqual([0, 0, -1])
    expect(second.getUpVector).toHaveBeenCalledWith('car')
    expect(second.getForwardVector).toHaveBeenCalledWith('car')
    api.setPosition('car', 7, 8, 9)
    api.setRotation('car', 0.1, 0.2, 0.3)
    expect(second.setPositionXYZ).toHaveBeenCalledWith('car', 7, 8, 9)
    expect(second.setRotationEuler).toHaveBeenCalledWith('car', 0.1, 0.2, 0.3)
    expect(first.setPositionXYZ).not.toHaveBeenCalled()
  })

  it('returns null for pose reads and ignores writes without a registry', () => {
    const api = createRegistryGameAPI({
      getRegistry: () => null,
      getPhysicsWorld: () => null,
      entities: [],
      timeRef: { current: 0 },
    })
    expect(api.getPosition('missing')).toBeNull()
    expect(api.getRotation('missing')).toBeNull()
    expect(api.getUpVector('missing')).toBeNull()
    expect(api.getForwardVector('missing')).toBeNull()
    expect(() => {
      api.setPosition('missing', 1, 2, 3)
      api.setRotation('missing', 1, 2, 3)
    }).not.toThrow()
  })

  it('exposes current entities and time and forwards host callbacks', () => {
    let entities = [{ id: 'one' } as Entity]
    const timeRef = { current: 1 }
    const onSnackbar = vi.fn()
    const onHudPatch = vi.fn()
    const api = createRegistryGameAPI({
      getRegistry: () => null,
      getPhysicsWorld: () => null,
      entities: () => entities,
      timeRef,
      onSnackbar,
      onHudPatch,
    })
    expect(api.getEntity('one')).toBe(entities[0])
    entities = [{ id: 'two' } as Entity]
    timeRef.current = 4
    expect(api.entities).toBe(entities)
    expect(api.getEntity('one')).toBeUndefined()
    expect(api.getEntity('two')).toBe(entities[0])
    expect(api.time).toBe(4)
    api.snackbar('hello')
    api.setScore(3.9)
    expect(onSnackbar).toHaveBeenCalledWith('hello', 10)
    expect(onHudPatch).toHaveBeenCalledWith({ score: 3 })
  })
})
