/**
 * Browser: fetch example world.json + asset blobs from public/exampleWorlds/<id>/.
 */

import type { RennWorld } from '@/types/world'
import { rehydrateImportedAssetBlob } from '@/utils/rehydrateImportedAssetBlob'
import { resolveShippedStageCodeReferences } from '@/globalPipeline/browserStageCodeIndex'

export type LoadedExampleWorldFromPublic = {
  exampleWorldId: string
  world: RennWorld
  assets: Map<string, Blob>
}

export type ExampleWorldLoadProgress = {
  phase: 'download' | 'prepare' | 'assets'
  loaded: number
  total?: number
}

type ProgressListener = (progress: ExampleWorldLoadProgress) => void

async function yieldToLoadingIndicator(): Promise<void> {
  if (typeof requestAnimationFrame === 'function' && typeof document !== 'undefined' && !document.hidden) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  }
}

async function readWorldJson(response: Response, onProgress?: ProgressListener): Promise<RennWorld> {
  if (!onProgress || !response.body?.getReader) return await response.json() as RennWorld
  const length = Number(response.headers.get('content-length'))
  // Fetch exposes decoded bytes, while Content-Length may describe compressed bytes.
  const encoding = response.headers.get('content-encoding')
  const total = length > 0 && (!encoding || encoding === 'identity') ? length : undefined
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const chunks: string[] = []
  let loaded = 0
  onProgress({ phase: 'download', loaded, total })
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      loaded += value.byteLength
      chunks.push(decoder.decode(value, { stream: true }))
      onProgress({ phase: 'download', loaded, total })
    }
    chunks.push(decoder.decode())
  } finally {
    reader.releaseLock()
  }
  onProgress({ phase: 'prepare', loaded: 0 })
  await yieldToLoadingIndicator()
  return JSON.parse(chunks.join('')) as RennWorld
}

function normalizeExampleWorldPublicRoot(baseUrl: string, exampleWorldId: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return `${base}exampleWorlds/${encodeURIComponent(exampleWorldId)}/`
}

async function fetchAssetBlob(
  assetRoot: string,
  relPath: string,
  ref: import('@/types/world').AssetRef | undefined,
  signal?: AbortSignal,
): Promise<Blob | null> {
  const url = `${assetRoot}${relPath.split('/').map(encodeURIComponent).join('/')}`
  try {
    const res = await fetch(url, { signal })
    if (!res.ok) return null
    let blob = await res.blob()
    blob = await rehydrateImportedAssetBlob(blob, ref, relPath)
    return blob
  } catch {
    if (signal?.aborted) throw signal.reason
    return null
  }
}

async function loadExampleWorldAssetsFromPublicRoot(
  assetRoot: string,
  world: RennWorld,
  onProgress?: ProgressListener,
  signal?: AbortSignal,
): Promise<Map<string, Blob>> {
  const assets = new Map<string, Blob>()
  const worldAssets = world.assets ?? {}

  const entries = Object.entries(worldAssets)
  let loaded = 0
  if (entries.length) onProgress?.({ phase: 'assets', loaded, total: entries.length })
  for (const [assetId, ref] of entries) {
    const relPath = ref.path ?? `assets/${assetId}.bin`
    const blob = await fetchAssetBlob(assetRoot, relPath, ref, signal)
    if (blob) assets.set(assetId, blob)
    onProgress?.({ phase: 'assets', loaded: ++loaded, total: entries.length })
  }

  return assets
}

export async function loadExampleWorldFromPublicBase(
  baseUrl: string,
  exampleWorldId: string,
  onProgress?: ProgressListener,
  signal?: AbortSignal,
): Promise<LoadedExampleWorldFromPublic> {
  const trimmed = exampleWorldId.trim()
  if (!trimmed) {
    throw new Error('exampleWorldId is required')
  }
  const assetRoot = normalizeExampleWorldPublicRoot(baseUrl, trimmed)
  // revalidate: GitHub Pages serves max-age=600, so a plain fetch could hand out the previous deploy's world.json
  const buildTag = typeof __BUILD_SHA__ === 'string' ? `?v=${encodeURIComponent(__BUILD_SHA__)}` : ''
  onProgress?.({ phase: 'download', loaded: 0 })
  const worldRes = await fetch(`${assetRoot}world.json${buildTag}`, { cache: 'no-cache', signal })
  if (!worldRes.ok) {
    throw new Error(`Example world not found: ${trimmed}`)
  }
  const rawWorld = await readWorldJson(worldRes, onProgress)
  onProgress?.({ phase: 'prepare', loaded: 0 })
  // Reader tolerance: example worlds saved with stage code references resolve against the shipped library
  // (legacy worlds with embedded stage code load unchanged, without a library fetch).
  const world = await resolveShippedStageCodeReferences(rawWorld)
  const assets = await loadExampleWorldAssetsFromPublicRoot(assetRoot, world, onProgress, signal)
  return { exampleWorldId: trimmed, world, assets }
}
