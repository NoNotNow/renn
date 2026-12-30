const CACHE_NAME = 'renn-world-assets-v1'
const SHA256 = /^[a-f0-9]{64}$/

export class WorldAssetIntegrityError extends Error {}

export function isAssetHash(value: unknown): value is string {
  return typeof value === 'string' && SHA256.test(value)
}

/** Cache raw assets by their contents so a new application build can reuse them. */
export async function fetchCachedWorldAsset(
  url: string,
  hash: string | undefined,
  signal?: AbortSignal,
): Promise<Response> {
  signal?.throwIfAborted()
  if (!isAssetHash(hash)) return fetch(url, { signal })

  const versionedUrl = new URL(url, location.href)
  versionedUrl.searchParams.set('v', hash)
  const key = new URL(`/__renn_asset_cache__/sha256/${hash}`, location.origin).href
  let cache: Cache | undefined
  try {
    if (typeof caches !== 'undefined') {
      cache = await caches.open(CACHE_NAME)
      const hit = await cache.match(key)
      signal?.throwIfAborted()
      if (hit) return hit
    }
  } catch (error) {
    if (signal?.aborted) throw error
    cache = undefined
  }

  const response = await fetch(versionedUrl.href, { signal })
  signal?.throwIfAborted()
  const contentType = response.headers.get('content-type')?.toLowerCase().split(';')[0].trim()
  if (!cache || !globalThis.crypto?.subtle || !response.ok || contentType === 'text/html' || contentType === 'application/xhtml+xml') {
    return response
  }

  // A deployment can change the file between reading the manifest and fetching it.
  // Never store bytes under a hash that does not match them.
  const bytes = await response.clone().arrayBuffer()
  signal?.throwIfAborted()
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  signal?.throwIfAborted()
  const actualHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (actualHash !== hash) throw new WorldAssetIntegrityError('Asset changed during deployment; reload the page to retry')
  try { await cache.put(key, response.clone()) } catch { /* Storage may be full or unavailable. */ }
  signal?.throwIfAborted()
  return response
}
