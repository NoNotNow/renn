/** Browser-side live-world save using the existing Vite dev ZIP import endpoint. */
import type { AssetRef, RennWorld } from '@/types/world'
import { agentDevExampleWorldImportApiPath } from './agentDevBootstrapParams'
import { resolveBrowserDevToken } from './logicVerificationBrowserAttachClient'
import { addAssetsToZipFolder, resolveAssetFilename } from '@/utils/assetExport'
import { collectReferencedAssetIds } from '@/utils/collectReferencedAssetIds'
import { synthesizeAssetRefForExport } from '@/utils/rehydrateImportedAssetBlob'

/** Keep asset filenames portable and relative to the exported assets directory. */
function safeAssetFilename(assetId: string, blob: Blob, ref: AssetRef): string {
  const filename = resolveAssetFilename(assetId, blob, { ...ref, path: ref.path?.replace(/\\/g, '/') })
  const segments = filename.split('/').filter((s) => s && s !== '.' && s !== '..')
  if (segments.length === 0) return resolveAssetFilename(encodeURIComponent(assetId), blob)
  return segments.map((segment) => segment.replace(/[<>:"|?*\x00-\x1f]/g, '_')).join('/')
}

export async function syncExampleWorldToDisk(
  exampleWorldId: string,
  world: RennWorld,
  assets: Map<string, Blob>,
): Promise<void> {
  if (!import.meta.env.DEV) throw new Error('Repository sync requires the local Vite dev server')

  const JSZip = (await import('jszip')).default
  const zip = new JSZip()
  const exportAssets = new Map<string, Blob>()
  const exportRefs = { ...world.assets }
  for (const id of collectReferencedAssetIds(world)) {
    const blob = assets.get(id)
    if (!blob) {
      // Some legacy worlds refer to assets already on disk, outside this world folder.
      if (exportRefs[id]?.path?.trim()) continue
      throw new Error(`Cannot sync missing asset "${id}". Import the asset or remove its reference first.`)
    }
    const ref = exportRefs[id] ?? await synthesizeAssetRefForExport(id, blob)
    exportRefs[id] = { ...ref, path: `assets/${safeAssetFilename(id, blob, ref)}` }
    exportAssets.set(id, blob)
  }

  const filenames = await addAssetsToZipFolder(zip.folder('assets')!, exportAssets, exportRefs)
  for (const [id, filename] of filenames) {
    exportRefs[id].path = `assets/${filename}`
  }
  zip.file('world.json', JSON.stringify({ ...world, assets: exportRefs }, null, 2))

  const body = await zip.generateAsync({ type: 'blob' })
  const response = await fetch(agentDevExampleWorldImportApiPath(exampleWorldId), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/zip',
      'X-Renn-Mcp-Dev-Token': resolveBrowserDevToken(),
    },
    body,
  })
  const result = await response.json().catch(() => null) as { error?: string; exampleWorldId?: string } | null
  if (!response.ok || result?.exampleWorldId !== exampleWorldId) {
    throw new Error(result?.error ?? `Repository sync failed (${response.status}). Check the local Vite dev server.`)
  }
}
