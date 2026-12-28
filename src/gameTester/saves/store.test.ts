// @vitest-environment node
import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { describe, expect, it, vi } from 'vitest'
import type { GameTesterSavePayload } from '../snapshot'
import { createGameTesterSaveStore, gameTesterVersionConflict, quickSaveId } from './store'

function fixture(worldId: string | null = 'world-a', tick = 42): GameTesterSavePayload {
  return {
    world: { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities: [] },
    assets: new Map([['example', new Blob(['image content'], { type: 'image/png' })]]),
    snapshot: {
      version: 1, worldId, worldHash: 'hash-a', buildId: 'build-a', capturedAt: '2026-01-01T04:00:00Z',
      simulation: { tick, time: tick / 60, entities: [], activeAvatarId: null, scripts: null },
      camera: null, diagnostics: { unsupported: ['seed'] },
    },
  }
}

const databaseName = () => `game-tester-test-${crypto.randomUUID()}`

// Physical asset count is the storage-size contract: the same bytes occupy one row, irrespective
// of how many saves or asset ids refer to them. Payload loading verifies each logical reference.
async function assetCount(name: string): Promise<number> {
  const db = await openDB(name, 2)
  try { return await db.count('assets') } finally { db.close() }
}

describe('game saves', () => {
  it('reopens a named save with independent world, binary assets, snapshot and preview', async () => {
    const dbName = databaseName()
    const original = fixture()
    const saved = await createGameTesterSaveStore(dbName).save(original, { name: 'Driving', preview: 'data:image/png;base64,abc' })
    original.world.entities.push({ id: 'later', bodyType: 'dynamic', shape: { type: 'sphere', radius: 1 } })
    const reopened = createGameTesterSaveStore(dbName)
    expect(await reopened.list()).toEqual([saved])
    const loaded = await reopened.load(saved.id)
    expect(loaded.payload.world.entities).toEqual([])
    expect(loaded.payload.snapshot.simulation.tick).toBe(42)
    expect(loaded.payload.assets.get('example')?.type).toBe('image/png')
    expect(await loaded.payload.assets.get('example')?.text()).toBe('image content')
    expect(await reopened.getPreview(saved.id)).toBe('data:image/png;base64,abc')
    expect(saved.unsupported).toEqual(['seed'])
  })

  it('replaces quick saves only for the same world and leaves named saves intact', async () => {
    const store = createGameTesterSaveStore(databaseName())
    const old = await store.save(fixture(), { name: 'Quick save', quick: true, preview: 'old preview' })
    await store.update(old.id, { favorite: true })
    const named = await store.save(fixture(), { name: 'Named' })
    const other = await store.save(fixture('world-b'), { name: 'Quick save', quick: true })
    const replacement = await store.save(fixture('world-a', 99), { name: 'Quick save', quick: true })
    expect(old.id).toBe(replacement.id)
    expect(replacement.favorite).toBe(true)
    expect(await store.list('world-a')).toEqual([replacement, named])
    expect(await store.list('world-b')).toEqual([other])
    expect((await store.load(replacement.id)).payload.snapshot.simulation.tick).toBe(99)
    expect(await store.getPreview(replacement.id)).toBeNull()
    expect(quickSaveId(fixture(null).snapshot)).not.toBe(quickSaveId({ ...fixture(null).snapshot, worldHash: 'different' }))
  })

  it('renames and favorites without changing the saved snapshot, then removes all saved data', async () => {
    const store = createGameTesterSaveStore(databaseName())
    const saved = await store.save(fixture(), { name: 'Old name', preview: 'a preview' })
    await store.update(saved.id, { name: ' New name ', favorite: true })
    expect(await store.list()).toEqual([{ ...saved, name: 'New name', favorite: true }])
    expect((await store.load(saved.id)).payload.snapshot).toEqual(fixture().snapshot)
    expect(await store.getPreview(saved.id)).toBe('a preview')
    await store.remove(saved.id)
    expect(await store.list()).toEqual([])
    expect(await store.getPreview(saved.id)).toBeNull()
    await expect(store.load(saved.id)).rejects.toThrow('no longer available')
  })

  it('deduplicates byte-identical assets across different ids, MIME types and simultaneous saves', async () => {
    const dbName = databaseName()
    const store = createGameTesterSaveStore(dbName)
    const first = fixture()
    first.assets.set('alias', new Blob(['image content'], { type: 'application/octet-stream' }))
    const second = fixture('world-b')
    const [saved, other] = await Promise.all([
      store.save(first, { name: 'First' }),
      createGameTesterSaveStore(dbName).save(second, { name: 'Second' }),
    ])
    expect(await assetCount(dbName)).toBe(1)
    const contents = (await store.load(saved.id)).payload.assets
    expect(contents.get('example')?.type).toBe('image/png')
    expect(contents.get('alias')?.type).toBe('application/octet-stream')
    expect(await contents.get('alias')?.text()).toBe('image content')
    await store.remove(saved.id)
    expect(await assetCount(dbName)).toBe(1)
    expect(await (await store.load(other.id)).payload.assets.get('example')?.text()).toBe('image content')
    await store.remove(other.id)
    expect(await assetCount(dbName)).toBe(0)
  })

  it('preserves earlier content on an asset-id collision and collects only unreferenced quick-save assets', async () => {
    const dbName = databaseName()
    const store = createGameTesterSaveStore(dbName)
    const initial = fixture()
    const named = await store.save(initial, { name: 'Named' })
    const quick = await store.save(initial, { quick: true, name: 'Quick' })
    expect(await assetCount(dbName)).toBe(1)

    const changed = fixture()
    changed.assets.set('example', new Blob(['changed image'], { type: 'image/png' }))
    await store.save(changed, { quick: true, name: 'Quick' })
    expect(await assetCount(dbName)).toBe(2)
    expect(await (await store.load(named.id)).payload.assets.get('example')?.text()).toBe('image content')
    expect(await (await store.load(quick.id)).payload.assets.get('example')?.text()).toBe('changed image')

    await store.save(initial, { quick: true, name: 'Quick' })
    expect(await assetCount(dbName)).toBe(1)
    await store.remove(named.id)
    expect(await assetCount(dbName)).toBe(1)
    await store.remove(quick.id)
    expect(await assetCount(dbName)).toBe(0)
  })

  it('hashes an immutable Blob once and reuses the hash after loading it from storage', async () => {
    const store = createGameTesterSaveStore(databaseName())
    const payload = fixture()
    const bytes = vi.spyOn(payload.assets.get('example')!, 'arrayBuffer')
    const first = await store.save(payload, { name: 'First' })
    await store.save(payload, { name: 'Second' })
    expect(bytes).toHaveBeenCalledTimes(1)
    const loaded = await store.load(first.id)
    const loadedBytes = vi.spyOn(loaded.payload.assets.get('example')!, 'arrayBuffer')
    await store.save(loaded.payload, { name: 'Third' })
    expect(loadedBytes).not.toHaveBeenCalled()
  })

  it('reads legacy embedded assets after schema upgrade and replaces a legacy quick save', async () => {
    const dbName = databaseName()
    const original = fixture()
    const id = quickSaveId(original.snapshot)
    const legacy = await openDB(dbName, 1, {
      upgrade(db) {
        db.createObjectStore('saves', { keyPath: 'id' })
        db.createObjectStore('payloads')
        db.createObjectStore('previews')
      },
    })
    const { assets, ...payload } = original
    await legacy.put('saves', {
      id, name: 'Legacy', favorite: true, quick: true, savedAt: 1,
      worldId: original.snapshot.worldId, worldHash: original.snapshot.worldHash, buildId: original.snapshot.buildId,
      tick: 42, time: 0.7, unsupported: ['seed'],
    })
    await legacy.put('payloads', {
      payload,
      assets: [{ id: 'example', bytes: await assets.get('example')!.arrayBuffer(), type: 'image/png' }],
    }, id)
    legacy.close()

    const store = createGameTesterSaveStore(dbName)
    expect(await (await store.load(id)).payload.assets.get('example')?.text()).toBe('image content')
    expect(await assetCount(dbName)).toBe(0)
    const replacement = await store.save(original, { quick: true, name: 'Quick' })
    expect(replacement.favorite).toBe(true)
    expect(replacement.id).toBe(id)
    expect(await assetCount(dbName)).toBe(1)
    expect(await (await store.load(id)).payload.assets.get('example')?.text()).toBe('image content')
    await store.remove(id)
    expect(await assetCount(dbName)).toBe(0)
  })

  it('identifies conflicts in any part of the world/build identity', () => {
    const current = fixture().snapshot
    expect(gameTesterVersionConflict(current, current)).toBeNull()
    expect(gameTesterVersionConflict({ ...current, worldId: 'other' }, current)).toContain('World ID differs')
    expect(gameTesterVersionConflict({ ...current, worldHash: 'other' }, current)).toContain('World content differs')
    expect(gameTesterVersionConflict({ ...current, buildId: 'older' }, current)).toContain('Build differs')
  })
})
