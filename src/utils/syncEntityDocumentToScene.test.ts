import { describe, expect, it, vi } from 'vitest'
import type { Entity, RennWorld } from '@/types/world'
import { syncEntityDocumentToScene } from './syncEntityDocumentToScene'

describe('entity visibility and collider synchronization', () => {
  it('rebuilds the collider when only compound boxes change', () => {
    const scene = {
      updateEntityPose: vi.fn(), updateEntityPhysics: vi.fn(),
      updateEntityShape: vi.fn(() => true), updateEntityMaterial: vi.fn(async () => {}),
      updateEntityModelTransform: vi.fn(), refreshEntityAppearance: vi.fn(),
      syncEntityTransformers: vi.fn(),
    }
    const original: Entity = { id: 'shell', bodyType: 'static', shape: { type: 'box', width: 1, height: 1, depth: 1 } }
    const next: Entity = { ...original, compoundBoxes: [{ position: [2, 0, 0], width: 2, height: 1, depth: 1 }] }
    const world = { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities: [next] } as RennWorld
    syncEntityDocumentToScene(scene, world, original, next)
    expect(scene.updateEntityShape).toHaveBeenLastCalledWith('shell', next)
    syncEntityDocumentToScene(scene, world, next, original)
    expect(scene.updateEntityShape).toHaveBeenLastCalledWith('shell', original)
  })

  it('updates both flags and restores defaults on document edits', () => {
    const scene = {
      updateEntityPose: vi.fn(), updateEntityPhysics: vi.fn(),
      updateEntityShape: vi.fn(() => true), updateEntityMaterial: vi.fn(async () => {}),
      updateEntityModelTransform: vi.fn(), refreshEntityAppearance: vi.fn(),
      syncEntityTransformers: vi.fn(),
    }
    const original: Entity = { id: 'proxy', shape: { type: 'box', width: 1, height: 1, depth: 1 } }
    const hidden: Entity = { ...original, visible: false, colliderEnabled: false }
    const world = { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities: [hidden] } as RennWorld
    syncEntityDocumentToScene(scene, world, original, hidden)
    expect(scene.updateEntityPhysics).toHaveBeenLastCalledWith('proxy', expect.objectContaining({ colliderEnabled: false }))
    expect(scene.refreshEntityAppearance).toHaveBeenLastCalledWith('proxy', hidden)
    syncEntityDocumentToScene(scene, world, hidden, original)
    expect(scene.updateEntityPhysics).toHaveBeenLastCalledWith('proxy', expect.objectContaining({ colliderEnabled: true }))
    expect(scene.refreshEntityAppearance).toHaveBeenLastCalledWith('proxy', original)
  })
})
