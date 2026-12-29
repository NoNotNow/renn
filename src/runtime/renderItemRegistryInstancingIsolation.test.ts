import { describe, expect, it, vi } from 'vitest'
import { createPrimitiveMesh } from '@/loader/createPrimitive'
import { releaseAll } from '@/loader/sharedAssets'
import type { Entity, MaterialRef, Shape } from '@/types/world'
import { RenderItemRegistry } from './renderItemRegistry'

const shape: Shape = { type: 'box', width: 1, height: 1, depth: 1 }
const material: MaterialRef = { color: [0.2, 0.4, 0.6] }

async function createPair() {
  const entries = await Promise.all(['a', 'b', 'c'].map(async (id, index) => {
    const entity: Entity = { id, shape, material, position: [index * 2, 0, 0] }
    const mesh = await createPrimitiveMesh(shape, material)
    mesh.position.set(index * 2, 0, 0)
    return { entity, mesh }
  }))
  return { registry: RenderItemRegistry.create(entries, null), entries }
}

describe('registry instancing isolation', () => {
  it('keeps selection, draw-alone state, visibility and disposal local to each registry', async () => {
    releaseAll()
    const first = await createPair()
    const second = await createPair()
    try {
      first.registry.syncInstanceBatches()
      second.registry.syncInstanceBatches()
      const firstBatch = first.registry.instanceBatches.batches[0]!
      const secondBatch = second.registry.instanceBatches.batches[0]!
      expect(firstBatch.geometry).toBe(secondBatch.geometry)
      expect(firstBatch.mesh).not.toBe(secondBatch.mesh)
      const secondDispose = vi.fn()
      secondBatch.mesh.addEventListener('dispose', secondDispose)

      first.registry.setInstancingExclusions(['a'])
      first.registry.setMustDrawAlone('b', true)
      first.registry.syncInstanceBatches()
      expect(first.registry.isInstanced('a')).toBe(false)
      expect(first.registry.isInstanced('b')).toBe(false)
      expect(first.registry.isInstanced('c')).toBe(false)
      expect(firstBatch.disposed).toBe(true)
      expect(first.entries.every(({ mesh }) => mesh.visible)).toBe(true)

      first.registry.setInstancingExclusions([])
      first.registry.patchEntityAppearance('c', { ...first.entries[2]!.entity, visible: false })
      first.registry.syncInstanceBatches()
      expect(first.registry.isInstanced('b')).toBe(false)
      expect(first.entries[2]!.mesh.visible).toBe(false)
      expect(first.registry.isInstanced('a')).toBe(false)

      second.registry.syncInstanceBatches()
      expect(second.registry.instanceBatches.batches[0]).toBe(secondBatch)
      expect(second.registry.isInstanced('a')).toBe(true)
      expect(second.registry.resolveInstancePick(secondBatch.mesh, secondBatch.slotOf.get('b')!)).toBe('b')
      first.registry.clear()
      expect(secondDispose).not.toHaveBeenCalled()
      expect(second.registry.isInstanced('c')).toBe(true)
    } finally {
      first.registry.clear()
      second.registry.clear()
      releaseAll()
    }
  })

  it('uploads changed poses only to the owning registry', async () => {
    releaseAll()
    const first = await createPair()
    const second = await createPair()
    try {
      first.registry.syncInstanceBatches()
      second.registry.syncInstanceBatches()
      const firstMatrix = first.registry.instanceBatches.batches[0]!.mesh.instanceMatrix
      const secondMatrix = second.registry.instanceBatches.batches[0]!.mesh.instanceMatrix
      const firstVersion = firstMatrix.version
      const secondVersion = secondMatrix.version
      first.registry.syncInstanceBatches()
      second.registry.syncInstanceBatches()
      expect(firstMatrix.version).toBe(firstVersion)
      expect(secondMatrix.version).toBe(secondVersion)
      first.registry.setPosition('a', [5, 0, 0])
      first.registry.syncInstanceBatches()
      second.registry.syncInstanceBatches()
      expect(firstMatrix.version).toBeGreaterThan(firstVersion)
      expect(secondMatrix.version).toBe(secondVersion)
    } finally {
      first.registry.clear()
      second.registry.clear()
      releaseAll()
    }
  })
})
