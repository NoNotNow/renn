/**
 * Load world and assets from static files (e.g. public/world/).
 * Used for GitHub Pages deployment where IndexedDB and upload are not available.
 */
import type { RennWorld } from '@/types/world'
import { collectReferencedAssetIds } from '@/utils/collectReferencedAssetIds'
import { validateWorldDocument } from '@/schema/validate'
import { migrateWorldDocument } from '@/scripts/migrateWorld'
import { fetchWorldAsset, isHtmlContentType } from '@/utils/fetchWorldAsset'

const ASSET_EXTS = [
  '.bin',
  '.png',
  '.jpg',
  '.jpeg',
  '.glb',
  '.gltf',
  '.mp3',
  '.wav',
  '.ogg',
  '.m4a',
  '.aac',
  '.flac',
  '.mp4',
  '.webm',
  '.mov',
]

/**
 * Candidate URLs for a static asset.
 * Export-style paths (assets/<assetId>.<ext>) are tried first so stale ref.path
 * entries do not win before valid shipped assets.
 */
function resolveAssetPaths(
  baseUrl: string,
  assetId: string,
  refPath?: string
): string[] {
  const candidates: string[] = []
  const base = baseUrl.replace(/\/$/, '') + '/world/'

  for (const ext of ASSET_EXTS) {
    candidates.push(base + 'assets/' + assetId + ext)
  }
  if (refPath) {
    const normalized = refPath.replace(/\s/g, '_').replace(/~/g, '_')
    candidates.push(base + refPath)
    candidates.push(base + normalized)
  }
  return candidates
}

/**
 * Load world.json and all referenced assets from static URLs.
 * Loads assets from world.assets and those referenced by entities (material.map, shape.model).
 * Tries assets/assetId.<ext> first (export format), then ref.path variants.
 */
export async function loadWorldFromStatic(
  baseUrl: string,
  signal?: AbortSignal,
): Promise<{ world: RennWorld; assets: Map<string, Blob> } | null> {
  const worldUrl = baseUrl.replace(/\/$/, '') + '/world/world.json'
  try {
    signal?.throwIfAborted()
    const res = await fetch(worldUrl, { signal })
    signal?.throwIfAborted()
    if (!res.ok || isHtmlContentType(res.headers.get('content-type'))) return null
    const raw = await res.json()
    signal?.throwIfAborted()
    const simplificationWarnings: string[] = []
    migrateWorldDocument(raw, simplificationWarnings)
    for (const w of simplificationWarnings) {
      console.warn('[loadWorldFromStatic] ' + w)
    }
    validateWorldDocument(raw, { tolerateAdditionalProperties: true, logAdditionalProperties: true })
    const world = raw as RennWorld

    const assets = new Map<string, Blob>()
    const assetRefs = world.assets ?? {}
    const allIds = collectReferencedAssetIds(world)

    for (const assetId of allIds) {
      if (assets.has(assetId)) continue
      const ref = assetRefs[assetId]
      const paths = resolveAssetPaths(baseUrl, assetId, ref?.path)
      for (const path of paths) {
        const blob = await fetchWorldAsset(path, ref, path, signal)
        if (blob) {
          assets.set(assetId, blob)
          break
        }
      }
    }

    signal?.throwIfAborted()
    return { world, assets }
  } catch (err) {
    if (signal?.aborted) throw signal.reason
    if (err instanceof Error && err.name === 'AbortError') throw err
    console.warn('[loadWorldFromStatic] Failed to load static world:', err)
    return null
  }
}
