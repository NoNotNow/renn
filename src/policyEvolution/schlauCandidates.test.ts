import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchSchlauCandidates } from './schlauCandidates'

const oneLayer = { id: 'legacy', genome: Array.from({ length: 60 }, () => 0) }
const deep = { id: 'deep', net: 'schlau2', genome: Array.from({ length: 66 }, () => 0) }

function serveCandidates(file: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => file })))
}

describe('fetchSchlauCandidates', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('accepts untagged legacy files and tagged deep entries together', async () => {
    const file = { candidates: [oneLayer, deep] }
    serveCandidates(file)

    await expect(fetchSchlauCandidates('/')).resolves.toEqual(file)
  })

  it('rejects an explicitly different policy even when the genome length matches', async () => {
    serveCandidates({ policy: 'v3', candidates: [oneLayer] })

    await expect(fetchSchlauCandidates('/')).resolves.toBeNull()
  })

  it.each([
    { ...deep, net: 'schlau' },
    { ...deep, genome: [...deep.genome.slice(1), Number.NaN] },
    { ...deep, genome: [1, 2, 3] },
  ])('rejects an incompatible entry', async (entry) => {
    serveCandidates({ policy: 'schlau', candidates: [oneLayer, entry] })

    await expect(fetchSchlauCandidates('/')).resolves.toBeNull()
  })
})
