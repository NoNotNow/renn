import { describe, expect, it, vi } from 'vitest'
import { createRapierContactSample, sampleRapierContacts } from './rapierContactSampling'

type SamplingWorld = Parameters<typeof sampleRapierContacts>[0]
type Collider = Parameters<typeof sampleRapierContacts>[1]

describe('contact sampling without solver points', () => {
  it('weights solver points individually and falls back once per manifold', () => {
    const floorBody = { linvel: vi.fn(() => ({ x: 2, y: 3, z: 4 })) }
    const wallBody = {
      velocityAtPoint: vi.fn((p: { x: number }) => ({ x: p.x, y: 0, z: 0 })),
    }
    const colliders = [
      { handle: 1, parent: () => floorBody },
      { handle: 2, parent: () => floorBody },
      { handle: 3, parent: () => null },
      { handle: 4, parent: () => floorBody },
      { handle: 5, parent: () => wallBody },
      { handle: 6, parent: () => floorBody },
    ]
    const manifolds = {
      3: { contacts: 1, points: [], normalY: 0 },
      4: { contacts: 3, points: [], normalY: 1 },
      5: { contacts: 2, points: [{ x: 4 }, { x: 8 }], normalY: 0 },
      6: { contacts: 0, points: [], normalY: -1 },
    }
    const pair = vi.fn((_own: unknown, other: { handle: number }, callback: (m: unknown, flipped: boolean) => void) => {
      const m = manifolds[other.handle as keyof typeof manifolds]
      if (!m) throw new Error('Unexpected contact pair')
      callback({
        numContacts: () => m.contacts,
        numSolverContacts: () => m.points.length,
        normal: () => ({ y: m.normalY }),
        solverContactPoint: (i: number) => m.points[i],
      }, other.handle === 4)
    })
    const world = {
      contactPairsWith: (_own: unknown, callback: (other: unknown) => void) => colliders.forEach(callback),
      contactPair: pair,
    } as unknown as SamplingWorld
    const collider = {} as Collider
    const ids = new Map([[1, 'actor'], [3, 'bodyless'], [4, 'floor'], [5, 'wall'], [6, 'empty']])
    const sample = createRapierContactSample()

    sampleRapierContacts(world, collider, 'actor', ids, 'cache', sample)
    expect(pair.mock.calls.map(([, other]) => other.handle)).toEqual([3, 4, 5, 6])
    expect(sample).toMatchObject({
      touching: true, side: true, supported: true,
      velocityX: 14, velocityY: 3, velocityZ: 4, velocityCount: 3,
      groundVelocityX: 2, groundVelocityY: 3, groundVelocityZ: 4, groundVelocityCount: 1,
    })
    expect(floorBody.linvel).toHaveBeenCalledTimes(1)
    expect(wallBody.velocityAtPoint).toHaveBeenCalledTimes(2)

    pair.mockClear()
    sampleRapierContacts(world, collider, 'actor', ids, 'average', sample)
    expect(pair.mock.calls.map(([, other]) => other.handle)).toEqual([4, 5, 6])
    expect(sample).toMatchObject({
      touching: true, side: false, supported: false,
      velocityX: 14, velocityY: 3, velocityZ: 4, velocityCount: 3, groundVelocityCount: 0,
    })
    expect(floorBody.linvel).toHaveBeenCalledTimes(2)

    sampleRapierContacts(world, collider, 'actor', new Map(), 'cache', sample)
    expect(sample).toEqual(createRapierContactSample())
  })
})
