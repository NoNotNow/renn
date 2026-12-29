// @vitest-environment node
import 'fake-indexeddb/auto'
import { IDBObjectStore } from 'fake-indexeddb'
import { expect, it, vi } from 'vitest'
import type { RennWorld } from '@/types/world'
import { createIndexedDbPersistence } from './indexedDb'
import { captureAssetWriteRevision } from './assetWriteRevision'

const world: RennWorld = { version: '1.0', world: {}, entities: [] }
const image = (text: string) => new Blob([text], { type: 'image/png' })

/** Hold an older write at blob conversion, after it has started. */
function delayedImage(text: string) {
  let release!: () => void
  let started!: () => void
  const entered = new Promise<void>(resolve => { started = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  const blob = new Blob([text], { type: 'image/png' })
  const read = blob.arrayBuffer.bind(blob)
  blob.arrayBuffer = async () => { started(); await gate; return read() }
  return { blob, entered, release }
}

/** A serialized implementation may wait for the older write to finish. */
async function releaseAfterNewWriteCanRun(newer: Promise<void>, release: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      newer,
      new Promise<void>(resolve => { timer = setTimeout(resolve, 150) }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
    release()
  }
}

it('keeps a newer asset edit when an older project snapshot finishes later', async () => {
  const first = createIndexedDbPersistence()
  const second = createIndexedDbPersistence()
  const id = 'ordering-project-asset'
  await first.saveAsset(id, image('initial'), image('preview'))
  const old = delayedImage('old snapshot')
  const saving = first.saveProject('ordering-project', 'Ordering', { world, assets: new Map([[id, old.blob]]) })
  await old.entered
  const editing = second.saveAsset(id, image('new edit'))
  await releaseAfterNewWriteCanRun(editing, old.release)
  await Promise.all([saving, editing])
  expect(await (await second.loadAllAssets()).get(id)?.text()).toBe('new edit')
  expect(await (await second.loadAssetPreview(id))?.text()).toBe('preview')
})

it('keeps the newest asset and preview across concurrent asset saves', async () => {
  const first = createIndexedDbPersistence()
  const second = createIndexedDbPersistence()
  const id = 'ordering-asset-edits'
  const old = delayedImage('old edit')
  const saving = first.saveAsset(id, old.blob, image('old preview'))
  await old.entered
  const editing = second.saveAsset(id, image('new edit'), image('new preview'))
  await releaseAfterNewWriteCanRun(editing, old.release)
  await Promise.all([saving, editing])
  expect(await (await second.loadAllAssets()).get(id)?.text()).toBe('new edit')
  expect(await (await second.loadAssetPreview(id))?.text()).toBe('new preview')
})

it('does not resurrect an asset deleted after an earlier save started', async () => {
  const first = createIndexedDbPersistence()
  const second = createIndexedDbPersistence()
  const id = 'ordering-deleted-asset'
  const old = delayedImage('old edit')
  const saving = first.saveAsset(id, old.blob)
  await old.entered
  const deleting = second.deleteAsset(id)
  await releaseAfterNewWriteCanRun(deleting, old.release)
  await Promise.all([saving, deleting])
  expect((await second.loadAllAssets()).has(id)).toBe(false)
})

it('preserves edits made while a project snapshot is waiting to be saved', async () => {
  const first = createIndexedDbPersistence()
  const second = createIndexedDbPersistence()
  const id = 'ordering-delayed-snapshot'
  const assets = new Map([[id, image('snapshot')]])
  const assetWriteRevision = captureAssetWriteRevision()
  await second.saveAsset(id, image('new edit'))
  await first.saveProject('ordering-delayed-project', 'Ordering', { world, assets, assetWriteRevision })
  expect(await (await second.loadAllAssets()).get(id)?.text()).toBe('new edit')
})

it('fails a project save when its replacement asset write failed', async () => {
  const first = createIndexedDbPersistence()
  const second = createIndexedDbPersistence()
  const id = 'ordering-failed-replacement'
  const assets = new Map([[id, image('snapshot')]])
  const assetWriteRevision = captureAssetWriteRevision()
  const failure = new Error('Asset storage failed')
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw failure })
  try {
    await expect(second.saveAsset(id, image('new edit'))).rejects.toThrow('Asset storage failed')
  } finally {
    put.mockRestore()
  }
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await expect(first.saveProject('ordering-failed-project', 'Ordering', { world, assets, assetWriteRevision }))
      .rejects.toThrow('Asset storage failed')
  } finally {
    log.mockRestore()
  }
})
