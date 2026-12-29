import { useCallback, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { PersistenceAPI } from '@/persistence/types'

export interface UsePersistedAssetsResult {
  assets: Map<string, Blob>
  assetsRef: MutableRefObject<Map<string, Blob>>
  setAssets: Dispatch<SetStateAction<Map<string, Blob>>>
  updateAssets: (updater: (prev: Map<string, Blob>) => Map<string, Blob>) => Promise<void>
}

/**
 * Global asset blob map with fire-and-forget IndexedDB persistence when blobs change.
 */
export function usePersistedAssets(
  persistence: Pick<PersistenceAPI, 'saveAsset'>,
  markDirty: () => void,
): UsePersistedAssetsResult {
  const [assets, setAssetsState] = useState<Map<string, Blob>>(new Map())
  const assetsRef = useRef(assets)
  const setAssets: UsePersistedAssetsResult['setAssets'] = useCallback((action) => {
    const next = typeof action === 'function' ? action(assetsRef.current) : action
    assetsRef.current = next
    setAssetsState(next)
  }, [])

  const updateAssets = useCallback(
    async (updater: (prev: Map<string, Blob>) => Map<string, Blob>) => {
      setAssets((prev) => {
        const next = updater(prev)
        for (const [assetId, blob] of next) {
          const prevBlob = prev.get(assetId)
          if (prevBlob === undefined || prevBlob !== blob) {
            persistence.saveAsset(assetId, blob).catch((err) => {
              console.error(`Failed to save asset ${assetId}:`, err)
            })
          }
        }
        return next
      })
      markDirty()
    },
    [persistence, markDirty, setAssets],
  )

  return { assets, assetsRef, setAssets, updateAssets }
}
