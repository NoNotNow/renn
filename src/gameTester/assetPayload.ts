export interface AssetReference {
  id: string
  hash: string
  type: string
}

function blobBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

// Blob contents are immutable. Repeated saves of the same play session can reuse these hashes
// without reading its models/textures again, and the cache does not retain the assets themselves.
const hashesByBlob = new WeakMap<Blob, Promise<string>>()

function assetHash(blob: Blob, secureContextError: string): Promise<string> {
  const cached = hashesByBlob.get(blob)
  if (cached) return cached
  const hash = (async () => {
    if (!crypto.subtle) throw new Error(secureContextError)
    const digest = await crypto.subtle.digest('SHA-256', await blobBytes(blob))
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  })().catch((error) => {
    hashesByBlob.delete(blob)
    throw error
  })
  hashesByBlob.set(blob, hash)
  return hash
}

/** Hash sequentially to bound additional memory by the largest individual asset.
 * Callers snapshot entries before awaiting any other work and finish hashing before the IDB transaction.
 */
export async function prepareAssetPayload(
  entries: Iterable<readonly [string, Blob]>,
  secureContextError: string,
) {
  const assetRefs: AssetReference[] = []
  const uniqueAssets = new Map<string, Blob>()
  for (const [id, blob] of [...entries]) {
    const hash = await assetHash(blob, secureContextError)
    assetRefs.push({ id, hash, type: blob.type })
    uniqueAssets.set(hash, blob)
  }
  return { assetRefs, assetHashes: [...uniqueAssets.keys()], uniqueAssets }
}

/** Restore the original MIME type and reuse its known content hash for subsequent captures or saves. */
export function materializeAsset({ hash, type }: AssetReference, content: Blob): Blob {
  const blob = content.type === type ? content : content.slice(0, content.size, type)
  hashesByBlob.set(blob, Promise.resolve(hash))
  return blob
}
