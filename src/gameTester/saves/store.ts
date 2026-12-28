import { openDB, type DBSchema } from 'idb'
import type { GameTesterSnapshot, GameTesterSavePayload } from '../snapshot'

export type GameTesterIdentity = Pick<GameTesterSnapshot, 'worldId' | 'worldHash' | 'buildId'>

export interface GameTesterSaveInfo extends GameTesterIdentity {
  id: string
  name: string
  savedAt: number
  favorite: boolean
  quick: boolean
  tick: number | null
  time: number
  unsupported: string[]
}

type SaveData = Omit<GameTesterSavePayload, 'assets'>

/** Pre-v2 payloads retain the original embedded ArrayBuffers until replaced or deleted. */
interface LegacyStoredPayload {
  payload: SaveData
  assets: { id: string; bytes: ArrayBuffer; type: string }[]
}

interface AssetReference {
  id: string
  hash: string
  type: string
}

interface ReferencedStoredPayload {
  payload: SaveData
  assetRefs: AssetReference[]
  /** Multi-entry IndexedDB index provides atomic reference tracking across saves. */
  assetHashes: string[]
}

type StoredPayload = LegacyStoredPayload | ReferencedStoredPayload

interface SaveDatabase extends DBSchema {
  saves: { key: string; value: GameTesterSaveInfo }
  payloads: { key: string; value: StoredPayload; indexes: { byAssetHash: string } }
  assets: { key: string; value: Blob }
  previews: { key: string; value: string }
}

export function quickSaveId(identity: GameTesterIdentity): string {
  return `quick:${identity.worldId === null ? `hash:${identity.worldHash}` : `world:${identity.worldId}`}`
}

export function gameTesterVersionConflict(saved: GameTesterIdentity, current: GameTesterIdentity): string | null {
  const differences: string[] = []
  if (saved.worldId !== current.worldId) differences.push('World ID differs')
  if (saved.worldHash !== current.worldHash) differences.push('World content differs')
  if (saved.buildId !== current.buildId) differences.push('Build differs')
  return differences.length ? `${differences.join('. ')}. Exact reproduction cannot be assured.` : null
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

function assetHash(blob: Blob): Promise<string> {
  const cached = hashesByBlob.get(blob)
  if (cached) return cached
  const hash = (async () => {
    if (!crypto.subtle) throw new Error('Asset hashing requires a secure browser context (HTTPS or localhost).')
    const digest = await crypto.subtle.digest('SHA-256', await blobBytes(blob))
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  })().catch((error) => {
    hashesByBlob.delete(blob)
    throw error
  })
  hashesByBlob.set(blob, hash)
  return hash
}

function storedHashes(payload: StoredPayload | undefined): string[] {
  return payload && 'assetHashes' in payload ? payload.assetHashes : []
}

export function createGameTesterSaveStore(databaseName = 'renn-game-tester-saves') {
  const getDb = () => openDB<SaveDatabase>(databaseName, 2, {
    upgrade(db, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        db.createObjectStore('saves', { keyPath: 'id' })
        db.createObjectStore('payloads')
        db.createObjectStore('previews')
      }
      if (oldVersion < 2) {
        db.createObjectStore('assets')
        tx.objectStore('payloads').createIndex('byAssetHash', 'assetHashes', { multiEntry: true })
      }
    },
  })

  async function list(worldId: GameTesterIdentity['worldId'] | undefined = undefined): Promise<GameTesterSaveInfo[]> {
    const db = await getDb()
    try {
      return (await db.getAll('saves'))
        .filter((save) => worldId === undefined || save.worldId === worldId)
        .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.savedAt - a.savedAt)
    } finally { db.close() }
  }

  async function save(payload: GameTesterSavePayload, options: { name: string; quick?: boolean; preview?: string | null }): Promise<GameTesterSaveInfo> {
    const name = options.name.trim()
    if (!name) throw new Error('Enter a save name.')
    const { assets, ...data } = payload
    const captured = structuredClone(data)
    const snapshot = captured.snapshot
    const assetRefs: AssetReference[] = []
    const uniqueAssets = new Map<string, Blob>()
    // Hash sequentially to bound additional memory by the largest individual asset, rather than
    // holding hundreds of entire model/texture buffers at once. Hashes finish before the IDB tx.
    for (const [id, blob] of [...assets]) {
      const hash = await assetHash(blob)
      assetRefs.push({ id, hash, type: blob.type })
      uniqueAssets.set(hash, blob)
    }
    const stored: ReferencedStoredPayload = { payload: captured, assetRefs, assetHashes: [...uniqueAssets.keys()] }
    const id = options.quick ? quickSaveId(snapshot) : `save:${crypto.randomUUID()}`
    const db = await getDb()
    const tx = db.transaction(['saves', 'payloads', 'previews', 'assets'], 'readwrite')
    // Observe asynchronous transaction failure even if an earlier request rejects first.
    void tx.done.catch(() => {})
    try {
      const payloadStore = tx.objectStore('payloads')
      const assetStore = tx.objectStore('assets')
      const [existing, previous] = await Promise.all([tx.objectStore('saves').get(id), payloadStore.get(id)])
      for (const [hash, blob] of uniqueAssets) {
        if (await assetStore.getKey(hash) === undefined) await assetStore.put(blob, hash)
      }
      const info: GameTesterSaveInfo = {
        id, name, savedAt: Date.now(), favorite: existing?.favorite ?? false, quick: Boolean(options.quick),
        worldId: snapshot.worldId, worldHash: snapshot.worldHash, buildId: snapshot.buildId,
        tick: snapshot.simulation.tick, time: snapshot.simulation.time,
        unsupported: [...snapshot.diagnostics.unsupported],
      }
      await Promise.all([tx.objectStore('saves').put(info), payloadStore.put(stored, id),
        options.preview ? tx.objectStore('previews').put(options.preview, id) : tx.objectStore('previews').delete(id)])
      for (const hash of storedHashes(previous)) {
        if (!uniqueAssets.has(hash) && await payloadStore.index('byAssetHash').count(hash) === 0) await assetStore.delete(hash)
      }
      await tx.done
      return info
    } catch (error) {
      try { tx.abort() } catch { /* IndexedDB may already have aborted the transaction. */ }
      await tx.done.catch(() => {})
      throw error
    } finally { db.close() }
  }

  async function load(id: string): Promise<{ info: GameTesterSaveInfo; payload: GameTesterSavePayload; preview: string | null }> {
    const db = await getDb()
    try {
      const tx = db.transaction(['saves', 'payloads', 'previews', 'assets'], 'readonly')
      const [info, stored, preview] = await Promise.all([tx.objectStore('saves').get(id), tx.objectStore('payloads').get(id), tx.objectStore('previews').get(id)])
      if (!info || !stored) throw new Error('This save is no longer available.')
      const assets = new Map<string, Blob>()
      if ('assetRefs' in stored) {
        const assetStore = tx.objectStore('assets')
        const uniqueAssets = new Map<string, Blob>()
        for (const hash of stored.assetHashes) {
          const blob = await assetStore.get(hash)
          if (!(blob instanceof Blob)) throw new Error(`Saved asset data is unavailable (${hash}).`)
          uniqueAssets.set(hash, blob)
        }
        for (const { id, hash, type } of stored.assetRefs) {
          const content = uniqueAssets.get(hash)
          if (!content) throw new Error(`Saved asset is missing (${id}).`)
          const blob = content.type === type ? content : content.slice(0, content.size, type)
          hashesByBlob.set(blob, Promise.resolve(hash))
          assets.set(id, blob)
        }
      } else {
        for (const { id, bytes, type } of stored.assets) assets.set(id, new Blob([bytes], { type }))
      }
      await tx.done
      return { info, preview: preview ?? null, payload: { ...stored.payload, assets } }
    } finally { db.close() }
  }

  async function update(id: string, patch: { name?: string; favorite?: boolean }): Promise<void> {
    const name = patch.name?.trim()
    if (name === '') throw new Error('Enter a save name.')
    const db = await getDb()
    try {
      const tx = db.transaction('saves', 'readwrite')
      const info = await tx.store.get(id)
      if (!info) throw new Error('This save is no longer available.')
      await Promise.all([tx.store.put({ ...info, name: name ?? info.name, favorite: patch.favorite ?? info.favorite }), tx.done])
    } finally { db.close() }
  }

  async function remove(id: string): Promise<void> {
    const db = await getDb()
    const tx = db.transaction(['saves', 'payloads', 'previews', 'assets'], 'readwrite')
    // Observe asynchronous transaction failure even if an earlier request rejects first.
    void tx.done.catch(() => {})
    try {
      const payloadStore = tx.objectStore('payloads')
      const previous = await payloadStore.get(id)
      await Promise.all([tx.objectStore('saves').delete(id), payloadStore.delete(id), tx.objectStore('previews').delete(id)])
      for (const hash of storedHashes(previous)) {
        if (await payloadStore.index('byAssetHash').count(hash) === 0) await tx.objectStore('assets').delete(hash)
      }
      await tx.done
    } catch (error) {
      try { tx.abort() } catch { /* IndexedDB may already have aborted the transaction. */ }
      await tx.done.catch(() => {})
      throw error
    } finally { db.close() }
  }

  async function getPreview(id: string): Promise<string | null> {
    const db = await getDb()
    try { return (await db.get('previews', id)) ?? null } finally { db.close() }
  }

  return { list, save, load, update, remove, getPreview }
}

export const gameTesterSaveStore = createGameTesterSaveStore()
