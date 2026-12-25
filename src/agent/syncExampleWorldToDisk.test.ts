import { afterEach, describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import type { RennWorld } from '@/types/world'
import { syncExampleWorldToDisk } from './syncExampleWorldToDisk'

vi.mock('./logicVerificationBrowserAttachClient', () => ({ resolveBrowserDevToken: () => 'test-token' }))

const world: RennWorld = {
  version: '1.0',
  world: {},
  entities: [],
  assets: {
    first: { type: 'texture', path: 'assets/catalog/texture.png' },
    second: { type: 'texture', path: 'assets/catalog/texture.png' },
    legacy: { type: 'texture', path: '../../world/assets/legacy.png' },
  },
}

describe('syncExampleWorldToDisk', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('exports declared assets and their actual paths, including colliding names', async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const zip = await JSZip.loadAsync(init.body as Blob)
      const exported = JSON.parse(await zip.file('world.json')!.async('string')) as RennWorld
      expect(exported.assets).toEqual({
        first: { type: 'texture', path: 'assets/catalog/texture.png' },
        second: { type: 'texture', path: 'assets/catalog/texture_2.png' },
        legacy: world.assets!.legacy,
      })
      expect(await zip.file(exported.assets!.first.path!)!.async('string')).toBe('first')
      expect(await zip.file(exported.assets!.second.path!)!.async('string')).toBe('second')
      expect(zip.file('assets/global.png')).toBeNull()
      return new Response(JSON.stringify({ exampleWorldId: 'test-world' }))
    })
    vi.stubGlobal('fetch', fetch)
    const assets = new Map([
      ['first', new Blob(['first'], { type: 'image/png' })],
      ['second', new Blob(['second'], { type: 'image/png' })],
      ['global', new Blob(['global'], { type: 'image/png' })],
    ])

    await syncExampleWorldToDisk('test-world', world, assets)
    expect(fetch).toHaveBeenCalledWith('/__renn-agent/dev/example-world/test-world/import', expect.objectContaining({
      method: 'POST',
      headers: { 'Content-Type': 'application/zip', 'X-Renn-Mcp-Dev-Token': 'test-token' },
    }))
    expect(world.assets!.second.path).toBe('assets/catalog/texture.png')
  })

  it('reports server failure to the caller', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Permission denied' }), { status: 400 })))
    await expect(syncExampleWorldToDisk('test-world', world, new Map())).rejects.toThrow('Permission denied')
  })

  it('rejects a missing asset without a disk path before uploading', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const incomplete = { ...world, assets: { missing: { type: 'texture' as const } } }
    await expect(syncExampleWorldToDisk('test-world', incomplete, new Map())).rejects.toThrow('missing asset "missing"')
    expect(fetch).not.toHaveBeenCalled()
  })
})
