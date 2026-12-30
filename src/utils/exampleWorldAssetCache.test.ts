import { createHash, webcrypto } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadExampleWorldFromPublicBase } from './loadExampleWorldFromPublicBase'

describe('example world asset reuse across deployments', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('reuses unchanged assets across loads and downloads changed contents', async () => {
    const stored = new Map<string, Response>()
    vi.stubGlobal('caches', {
      open: async () => ({
        match: async (key: string) => stored.get(key)?.clone(),
        put: async (key: string, value: Response) => { stored.set(key, value.clone()) },
      }),
    })
    vi.stubGlobal('crypto', webcrypto)
    vi.stubEnv('PROD', true)
    let bytes = new Uint8Array([1, 2, 3])
    let downloads = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('world.json')) {
        return new Response(JSON.stringify({ version: '1.0', world: {}, entities: [], assets: { mesh: { path: 'assets/mesh.glb' } } }))
      }
      if (url.includes('asset-hashes.json')) {
        const hash = createHash('sha256').update(bytes).digest('hex')
        return new Response(JSON.stringify({ 'assets/mesh.glb': hash }))
      }
      downloads++
      return new Response(bytes, { headers: { 'content-type': 'model/gltf-binary' } })
    }))

    expect((await loadExampleWorldFromPublicBase('/renn/', 'demo')).assets.get('mesh')?.size).toBe(3)
    await loadExampleWorldFromPublicBase('/renn/', 'demo')
    expect(downloads).toBe(1)
    bytes = new Uint8Array([4, 5, 6, 7])
    expect((await loadExampleWorldFromPublicBase('/renn/', 'demo')).assets.get('mesh')?.size).toBe(4)
    expect(downloads).toBe(2)
  })

  it('falls back to the network when browser storage is unavailable', async () => {
    vi.stubEnv('PROD', true)
    vi.stubGlobal('caches', { open: async () => { throw new Error('Storage unavailable') } })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('world.json')) return new Response(JSON.stringify({ assets: { mesh: { path: 'assets/mesh.glb' } } }))
      if (url.includes('asset-hashes.json')) return new Response(JSON.stringify({ 'assets/mesh.glb': 'a'.repeat(64) }))
      return new Response(new Uint8Array([1, 2, 3]))
    }))
    expect((await loadExampleWorldFromPublicBase('/', 'demo')).assets.get('mesh')?.size).toBe(3)
  })

  it('rejects mismatched bytes instead of caching them under the wrong hash', async () => {
    const put = vi.fn()
    vi.stubEnv('PROD', true)
    vi.stubGlobal('crypto', webcrypto)
    vi.stubGlobal('caches', { open: async () => ({ match: async () => undefined, put }) })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('world.json')) return new Response(JSON.stringify({ assets: { mesh: { path: 'assets/mesh.glb' } } }))
      if (url.includes('asset-hashes.json')) return new Response(JSON.stringify({ 'assets/mesh.glb': 'a'.repeat(64) }))
      return new Response(new Uint8Array([1, 2, 3]))
    }))
    await expect(loadExampleWorldFromPublicBase('/', 'demo')).rejects.toThrow(/changed during deployment/)
    expect(put).not.toHaveBeenCalled()
  })
})
