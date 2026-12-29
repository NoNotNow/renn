// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { prepareAssetPayload } from './assetPayload'

describe('game tester asset payload preparation', () => {
  it('shares an in-flight read failure and retries successfully on the next preparation', async () => {
    const blob = new Blob(['hello'], { type: 'text/plain' })
    const bytes = vi.spyOn(blob, 'arrayBuffer').mockRejectedValueOnce(new Error('Asset read failed'))
    const entries = new Map([['asset', blob]])
    const rejected = await Promise.allSettled([
      prepareAssetPayload(entries, 'Secure context required'),
      prepareAssetPayload(entries, 'Secure context required'),
    ])
    expect(rejected.map(result => result.status)).toEqual(['rejected', 'rejected'])
    expect(bytes).toHaveBeenCalledTimes(1)

    const prepared = await prepareAssetPayload(entries, 'Secure context required')
    expect(bytes).toHaveBeenCalledTimes(2)
    expect(prepared.assetRefs).toEqual([{
      id: 'asset', hash: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824', type: 'text/plain',
    }])
  })
})
