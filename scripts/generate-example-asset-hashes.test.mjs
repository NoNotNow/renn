import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { generateExampleAssetHashes } from './generate-example-asset-hashes.mjs'

test('build manifests hash referenced files, including shared assets', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'renn-asset-hashes-'))
  try {
    const publicDir = path.join(root, 'public')
    const worldDir = path.join(publicDir, 'exampleWorlds', 'demo')
    const outputDir = path.join(root, 'dist')
    await mkdir(worldDir, { recursive: true })
    await mkdir(path.join(publicDir, 'world'), { recursive: true })
    await writeFile(path.join(publicDir, 'world', 'shared.bin'), 'abc')
    await writeFile(path.join(worldDir, 'world.json'), JSON.stringify({ assets: {
      shared: { path: '../../world/shared.bin' },
      missing: { path: 'missing.bin' },
      outside: { path: '../../../outside.bin' },
    } }))
    assert.equal(await generateExampleAssetHashes(publicDir, outputDir), 1)
    const manifest = JSON.parse(await readFile(path.join(outputDir, 'exampleWorlds', 'demo', 'asset-hashes.json'), 'utf8'))
    assert.deepEqual(manifest, { '../../world/shared.bin': createHash('sha256').update('abc').digest('hex') })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
