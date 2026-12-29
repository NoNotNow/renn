import { expect, it } from 'vitest'
import { finishAssetWrite, reserveAssetWrite, waitForReplacementAssetWrite } from './assetWriteRevision'

it('follows a replacement even when an intermediate write is still blocked', async () => {
  const first = reserveAssetWrite('revision-chain')!
  const second = reserveAssetWrite('revision-chain')!
  const waiting = waitForReplacementAssetWrite('revision-chain', first)
  const latest = reserveAssetWrite('revision-chain')!
  finishAssetWrite('revision-chain', latest, { ok: true })
  await expect(waiting).resolves.toBeUndefined()
  finishAssetWrite('revision-chain', second, { ok: true })
  finishAssetWrite('revision-chain', first, { ok: true })
})
