import {
  removeLayerAt,
  reorderLayer,
  type mergeLayerDown,
  type resizeTextureDocument,
  type TextureDocument,
  type TextureLayer,
} from '@/utils/textureCompositor'
import { cloneTextureMakerSnapshot, type TextureMakerSnapshot } from '@/utils/textureMakerHistory'

type LayerPatch = Partial<Pick<TextureLayer, 'opacity' | 'blendMode' | 'visible' | 'name' | 'dest'>>

export function patchDraftLayer(
  snapshot: TextureMakerSnapshot,
  layerId: string,
  patch: LayerPatch,
): TextureMakerSnapshot {
  const layers = snapshot.doc.layers.map((layer) => {
    if (layer.id !== layerId) return layer
    if ('dest' in patch && patch.dest === undefined) {
      const { dest: _omit, ...rest } = { ...layer, ...patch }
      return rest
    }
    return { ...layer, ...patch }
  })
  return { ...snapshot, doc: { ...snapshot.doc, layers } }
}

export function reorderDraftLayer(
  snapshot: TextureMakerSnapshot,
  fromIndex: number,
  toIndex: number,
): TextureMakerSnapshot {
  return { ...snapshot, doc: reorderLayer(snapshot.doc, fromIndex, toIndex) }
}

export function removeDraftLayer(snapshot: TextureMakerSnapshot, index: number): TextureMakerSnapshot {
  const removed = snapshot.doc.layers[index]
  if (!removed || snapshot.doc.layers.length <= 1) return snapshot
  const doc = removeLayerAt(snapshot.doc, index)
  const assets = new Map(snapshot.assets)
  assets.delete(removed.assetId)
  const selectedLayerId =
    snapshot.selectedLayerId === removed.id
      ? doc.layers[Math.min(index, doc.layers.length - 1)]!.id
      : snapshot.selectedLayerId
  return { doc, assets, selectedLayerId }
}

export function appendDraftLayer(
  snapshot: TextureMakerSnapshot,
  layer: Pick<TextureLayer, 'id' | 'assetId' | 'name'>,
  blob: Blob,
): TextureMakerSnapshot {
  const doc: TextureDocument = {
    ...snapshot.doc,
    layers: [
      ...snapshot.doc.layers,
      { ...layer, opacity: 1, blendMode: 'normal', visible: true },
    ],
  }
  const assets = new Map(snapshot.assets)
  assets.set(layer.assetId, blob)
  return { doc, assets, selectedLayerId: layer.id }
}

export function applyDraftResize(
  snapshot: TextureMakerSnapshot,
  result: Awaited<ReturnType<typeof resizeTextureDocument>>,
): TextureMakerSnapshot {
  if (result.layerBlobs.size === 0) return snapshot
  const assets = new Map(snapshot.assets)
  for (const [assetId, blob] of result.layerBlobs) assets.set(assetId, blob)
  return { ...snapshot, doc: result.doc, assets }
}

export function applyDraftMerge(
  snapshot: TextureMakerSnapshot,
  index: number,
  result: Awaited<ReturnType<typeof mergeLayerDown>>,
): TextureMakerSnapshot {
  const assets = new Map(snapshot.assets)
  assets.set(result.bottomAssetId, result.mergedBlob)
  assets.delete(result.removedTopAssetId)
  const removedTop = snapshot.doc.layers[index]
  const newBottom = result.doc.layers[index - 1]
  const selectedLayerId =
    removedTop?.id === snapshot.selectedLayerId && newBottom
      ? newBottom.id
      : snapshot.selectedLayerId
  return { doc: result.doc, assets, selectedLayerId }
}

export function normalizeDraftSelection(snapshot: TextureMakerSnapshot): TextureMakerSnapshot {
  const selectedLayerId = snapshot.doc.layers.some((layer) => layer.id === snapshot.selectedLayerId)
    ? snapshot.selectedLayerId
    : snapshot.doc.layers[snapshot.doc.layers.length - 1]?.id ?? null
  return selectedLayerId === snapshot.selectedLayerId ? snapshot : { ...snapshot, selectedLayerId }
}

export function restoreDraft(
  doc: TextureDocument,
  assets: ReadonlyMap<string, Blob>,
  selectedLayerId: string | null,
): TextureMakerSnapshot {
  return normalizeDraftSelection(cloneTextureMakerSnapshot(doc, new Map(assets), selectedLayerId))
}

export function replaceDraftStrokeAsset(
  snapshot: TextureMakerSnapshot,
  assetId: string,
  blob: Blob,
): TextureMakerSnapshot {
  if (!snapshot.doc.layers.some((layer) => layer.assetId === assetId)) return snapshot
  const assets = new Map(snapshot.assets)
  assets.set(assetId, blob)
  return { ...snapshot, assets }
}
