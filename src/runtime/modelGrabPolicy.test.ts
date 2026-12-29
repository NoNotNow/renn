import { Mesh, Object3D } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { initVisualBaseFromShape } from '@/utils/visualBaseQuaternion'
import { ModelGrabPolicy } from './modelGrabPolicy'

describe('model grab socket coordinates', () => {
  it('strips the visual base while preserving model scale and enforcing forward distance', () => {
    const mesh = new Mesh()
    mesh.position.set(7, 8, 9)
    mesh.scale.set(2, 3, 4)
    initVisualBaseFromShape(mesh, 'plane')
    const socket = new Object3D()
    socket.name = 'Socket'
    socket.position.set(1, 2, 3)
    mesh.add(socket)

    const updateGrab = vi.fn((_owner: string, request?: { localPoint: { toArray(): number[] } }) => request?.localPoint.toArray())
    const physics = {
      updateGrab,
      getGrabbedEntityId: () => undefined,
      throwGrab: vi.fn(),
      nearestFreeDynamicBodyId: () => undefined,
    }
    const item = { entity: { id: 'owner' }, mesh }
    const policy = new ModelGrabPolicy()
    policy.apply(physics, item, {
      targetId: 'target', socketName: 'Socket', reach: 2, minForwardDistance: 8,
    }, undefined)

    expect(updateGrab).toHaveBeenCalledOnce()
    const point = updateGrab.mock.results[0]!.value as number[]
    expect(point[0]).toBeCloseTo(2)
    expect(point[1]).toBeCloseTo(12)
    expect(point[2]).toBeCloseTo(-8)
  })
})
