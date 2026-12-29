import type { AssetRef } from '@/types/world'
import { inferAssetExtension } from '@/utils/assetExport'
import { assetMimeForExtension } from './assetFormats'
import { VideoManager, isVideoAssetPath } from '@/utils/videoManager'

async function readBlobSliceAsArrayBuffer(blob: Blob, start: number, end: number): Promise<ArrayBuffer> {
  const slice = blob.slice(start, end)
  if (typeof slice.arrayBuffer === 'function') {
    return await slice.arrayBuffer()
  }
  return await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(slice)
  })
}

function fileExtFromPath(p: string): string {
  const base = p.replace(/^.*\//, '')
  const dot = base.lastIndexOf('.')
  return dot >= 0 ? base.slice(dot).toLowerCase() : ''
}

/**
 * MIME to assign to blobs read from ZIP (JSZip often yields `application/octet-stream` or empty type).
 * Uses `world.assets` ref and/or the zip entry path so video maps load via VideoTexture, not TextureLoader.
 */
export function resolveImportMimeType(
  blob: Blob,
  ref: AssetRef | undefined,
  zipRelativePath: string,
): string | undefined {
  const path = ref?.path ?? zipRelativePath
  const ext = fileExtFromPath(path)
  const current = (blob.type || '').toLowerCase()
  const looksBinaryButTyped =
    current &&
    current !== 'application/octet-stream' &&
    !current.startsWith('text/')

  const inferred = assetMimeForExtension(ext.slice(1))
  if (ref?.type === 'audio') {
    if (looksBinaryButTyped && current.startsWith('audio/')) return undefined
    if (ext === '.mp4') return 'audio/mp4'
    if (ext === '.webm') return 'audio/webm'
    return inferred?.startsWith('audio/') ? inferred : 'audio/mpeg'
  }
  if (ref?.type === 'video' || isVideoAssetPath(path)) {
    if (looksBinaryButTyped && current.startsWith('video/')) return undefined
    return inferred?.startsWith('video/') ? inferred : 'video/mp4'
  }
  if (ref?.type === 'texture' || ref?.type === 'cubeTexture') {
    if (looksBinaryButTyped && current.startsWith('image/')) return undefined
    return inferred?.startsWith('image/') ? inferred : 'image/png'
  }
  if (ref?.type === 'model') {
    if (inferred?.startsWith('model/')) return inferred
    if (looksBinaryButTyped && (current.includes('gltf') || current === 'model/gltf-binary')) return undefined
    return 'model/gltf-binary'
  }
  return inferred

}

export async function rehydrateImportedAssetBlob(
  blob: Blob,
  ref: AssetRef | undefined,
  zipRelativePath: string,
): Promise<Blob> {
  const mime = resolveImportMimeType(blob, ref, zipRelativePath)
  if (!mime || blob.type === mime) return blob
  const buf =
    typeof blob.arrayBuffer === 'function'
      ? await blob.arrayBuffer()
      : await new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result as ArrayBuffer)
          reader.onerror = () => reject(reader.error)
          reader.readAsArrayBuffer(blob)
        })
  return new Blob([buf], { type: mime })
}

/** Registry entry for an exported blob that had no `world.assets` row (e.g. map-only reference). */
export async function synthesizeAssetRefForExport(assetId: string, blob: Blob): Promise<AssetRef> {
  if (VideoManager.isVideoBlob(blob)) {
    const ext = inferAssetExtension(blob)
    return { type: 'video', path: `assets/${assetId}.${ext}` }
  }
  if (blob.type.startsWith('audio/')) {
    const ext = inferAssetExtension(blob)
    return { type: 'audio', path: `assets/${assetId}.${ext}` }
  }
  const head = new Uint8Array(await readBlobSliceAsArrayBuffer(blob, 0, 12))
  if (head.length >= 8 && head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70) {
    return { type: 'video', path: `assets/${assetId}.mp4` }
  }
  if (blob.type.startsWith('image/')) {
    const ext = inferAssetExtension(blob)
    return { type: 'texture', path: `assets/${assetId}.${ext}` }
  }
  const ext = inferAssetExtension(blob)
  return { type: 'model', path: `assets/${assetId}.${ext}` }
}
