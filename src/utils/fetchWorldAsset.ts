import type { AssetRef } from '@/types/world'
import { rehydrateImportedAssetBlob } from './rehydrateImportedAssetBlob'
import { fetchCachedWorldAsset, WorldAssetIntegrityError } from './cachedWorldAsset'

export function isHtmlContentType(contentType: string | null): boolean {
  const lower = contentType?.toLowerCase().split(';')[0].trim()
  return lower === 'text/html' || lower === 'application/xhtml+xml'
}

/** Optional assets may be missing, but an HTML fallback is never an asset. */
export async function fetchWorldAsset(
  url: string,
  ref: AssetRef | undefined,
  relativePath: string,
  signal?: AbortSignal,
  contentHash?: string,
): Promise<Blob | null> {
  try {
    signal?.throwIfAborted()
    const response = await fetchCachedWorldAsset(url, contentHash, signal)
    signal?.throwIfAborted()
    if (!response.ok) return null
    if (isHtmlContentType(response.headers.get('content-type'))) {
      console.warn('Rejected HTML asset response (likely SPA fallback):', url)
      return null
    }
    const blob = await response.blob()
    signal?.throwIfAborted()
    if (isHtmlContentType(blob.type)) {
      console.warn('Rejected HTML asset blob (likely SPA fallback):', url)
      return null
    }
    const hydrated = await rehydrateImportedAssetBlob(blob, ref, relativePath)
    signal?.throwIfAborted()
    return hydrated
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    if (error instanceof Error && error.name === 'AbortError') throw error
    if (error instanceof WorldAssetIntegrityError) throw error
    return null
  }
}
