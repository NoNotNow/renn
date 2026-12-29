import { describe, expect, it } from 'vitest'
import type { TextureLayer } from './textureCompositor'
import type { TextureMakerSnapshot } from './textureMakerHistory'
import {
  appendDraftLayer,
  applyDraftMerge,
  applyDraftResize,
  normalizeDraftSelection,
  patchDraftLayer,
  removeDraftLayer,
  reorderDraftLayer,
  replaceDraftStrokeAsset,
  restoreDraft,
} from './textureMakerDraftEdits'

function makeSnapshot(selectedLayerId = 'middle'): TextureMakerSnapshot {
  const layers: TextureLayer[] = ['bottom', 'middle', 'top'].map((id) => ({
    id,
    name: id,
    assetId: `asset-${id}`,
    opacity: 1,
    blendMode: 'normal',
    visible: true,
  }))
  return {
    doc: {
      version: '1',
      compositeAssetId: 'composite',
      width: 64,
      height: 64,
      layers,
    },
    assets: new Map(layers.map((layer) => [layer.assetId, new Blob([layer.id])])),
    selectedLayerId,
  }
}

describe('Texture Maker draft edits', () => {
  it('patches one layer and omits cleared dest', () => {
    const snapshot = makeSnapshot()
    const positioned = patchDraftLayer(snapshot, 'middle', { dest: { x: 1, y: 1, w: 4, h: 4 } })
    const patched = patchDraftLayer(positioned, 'middle', { dest: undefined, opacity: 0.5 })
    expect(patched.doc.layers[1]).not.toHaveProperty('dest')
    expect(patched.doc.layers[1]?.opacity).toBe(0.5)
    expect(positioned.doc.layers[1]?.dest).toBeDefined()
    expect(patched.doc.layers[0]).toBe(snapshot.doc.layers[0])
    expect(patched.assets).toBe(snapshot.assets)
    expect(patched.selectedLayerId).toBe('middle')
  })

  it('reorders without changing selected layer identity', () => {
    const snapshot = makeSnapshot()
    const reordered = reorderDraftLayer(snapshot, 1, 0)
    expect(reordered.doc.layers.map((layer) => layer.id)).toEqual(['middle', 'bottom', 'top'])
    expect(reordered.selectedLayerId).toBe('middle')
    expect(reordered.assets).toBe(snapshot.assets)
  })

  it('removes assets immutably and chooses the layer at the removed selection index', () => {
    const snapshot = makeSnapshot()
    const removed = removeDraftLayer(snapshot, 1)
    expect(removed.selectedLayerId).toBe('top')
    expect(removed.assets.has('asset-middle')).toBe(false)
    expect(snapshot.assets.has('asset-middle')).toBe(true)
    expect(removeDraftLayer(removed, 1).selectedLayerId).toBe('bottom')
    expect(removeDraftLayer(snapshot, 0).selectedLayerId).toBe('middle')
    expect(removeDraftLayer(snapshot, 3)).toBe(snapshot)
    const last = removeDraftLayer(removed, 0)
    expect(removeDraftLayer(last, 0)).toBe(last)
  })

  it('adds a default layer, selects it, and retains existing blobs', () => {
    const snapshot = makeSnapshot()
    const blob = new Blob(['new'])
    const added = appendDraftLayer(snapshot, { id: 'new', assetId: 'asset-new', name: 'New' }, blob)
    expect(added.doc.layers[3]).toEqual({
      id: 'new', assetId: 'asset-new', name: 'New', visible: true, opacity: 1, blendMode: 'normal',
    })
    expect(added.selectedLayerId).toBe('new')
    expect(added.assets.get('asset-new')).toBe(blob)
    expect(added.assets.get('asset-top')).toBe(snapshot.assets.get('asset-top'))
    expect(snapshot.assets.has('asset-new')).toBe(false)
  })

  it('applies merged raster and changes a removed top selection to the merged bottom', () => {
    const snapshot = makeSnapshot('top')
    const result = {
      doc: { ...snapshot.doc, layers: snapshot.doc.layers.slice(0, 2) },
      mergedBlob: new Blob(['merged']),
      bottomAssetId: 'asset-middle',
      removedTopAssetId: 'asset-top',
    }
    const merged = applyDraftMerge(snapshot, 2, result)
    expect(merged.doc).toBe(result.doc)
    expect(merged.assets.get('asset-middle')).toBe(result.mergedBlob)
    expect(merged.assets.has('asset-top')).toBe(false)
    expect(snapshot.assets.has('asset-top')).toBe(true)
    expect(snapshot.assets.get('asset-middle')).not.toBe(result.mergedBlob)
    expect(merged.selectedLayerId).toBe('middle')
    expect(applyDraftMerge({ ...snapshot, selectedLayerId: 'bottom' }, 2, result).selectedLayerId).toBe('bottom')
  })

  it('applies resized blobs and dimensions as a single edit', () => {
    const snapshot = makeSnapshot()
    const blob = new Blob(['resized'])
    const doc = { ...snapshot.doc, width: 128 }
    const resized = applyDraftResize(snapshot, { doc, layerBlobs: new Map([['asset-middle', blob]]) })
    expect(resized.doc).toBe(doc)
    expect(resized.assets.get('asset-middle')).toBe(blob)
    expect(resized.assets.get('asset-bottom')).toBe(snapshot.assets.get('asset-bottom'))
    expect(snapshot.assets.get('asset-middle')).not.toBe(blob)
    expect(resized.selectedLayerId).toBe('middle')
    expect(applyDraftResize(snapshot, { doc, layerBlobs: new Map() })).toBe(snapshot)
  })

  it('restores a baseline with independent doc and map and normalizes selection', () => {
    const snapshot = makeSnapshot()
    const restored = restoreDraft(snapshot.doc, snapshot.assets, 'removed')
    expect(restored.selectedLayerId).toBe('top')
    expect(restored.doc).toEqual(snapshot.doc)
    expect(restored.doc.layers[0]).not.toBe(snapshot.doc.layers[0])
    expect(restored.assets).not.toBe(snapshot.assets)
    expect(restored.assets.get('asset-top')).toBe(snapshot.assets.get('asset-top'))
    expect(restoreDraft(snapshot.doc, snapshot.assets, 'bottom').selectedLayerId).toBe('bottom')
    expect(normalizeDraftSelection(snapshot)).toBe(snapshot)
  })

  it('replaces only an asset belonging to a layer during a paint stroke', () => {
    const snapshot = makeSnapshot()
    const blob = new Blob(['painted'])
    const painted = replaceDraftStrokeAsset(snapshot, 'asset-middle', blob)
    expect(painted.assets.get('asset-middle')).toBe(blob)
    expect(snapshot.assets.get('asset-middle')).not.toBe(blob)
    expect(painted.doc).toBe(snapshot.doc)
    expect(painted.selectedLayerId).toBe('middle')
    expect(replaceDraftStrokeAsset(snapshot, 'unrelated', blob)).toBe(snapshot)
  })
})
