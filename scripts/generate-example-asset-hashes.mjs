import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

async function hashFile(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

/** Generate manifests in the build output, keeping source worlds unchanged. */
export async function generateExampleAssetHashes(publicDir, outputDir) {
  const examplesDir = path.join(publicDir, 'exampleWorlds')
  const hashes = new Map()
  let worlds = 0
  for (const entry of await readdir(examplesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const worldDir = path.join(examplesDir, entry.name)
    let json
    try { json = await readFile(path.join(worldDir, 'world.json'), 'utf8') } catch { continue }
    const world = JSON.parse(json)
    const refs = Object.entries(world.assets ?? {})
    if (!refs.length) continue
    const manifest = Object.create(null)
    for (const [id, ref] of refs) {
      const relativePath = ref.path ?? `assets/${id}.bin`
      const file = path.resolve(worldDir, relativePath)
      const relativeToPublic = path.relative(publicDir, file)
      if (relativeToPublic.startsWith(`..${path.sep}`) || relativeToPublic === '..' || path.isAbsolute(relativeToPublic)) continue
      try { await access(file) } catch { continue }
      if (!hashes.has(file)) hashes.set(file, await hashFile(file))
      manifest[relativePath] = hashes.get(file)
    }
    const target = path.join(outputDir, 'exampleWorlds', entry.name)
    await mkdir(target, { recursive: true })
    await writeFile(path.join(target, 'asset-hashes.json'), JSON.stringify(manifest))
    worlds++
  }
  return worlds
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const count = await generateExampleAssetHashes(path.resolve('public'), path.resolve('dist'))
  console.log(`[renn] Generated asset hash manifests for ${count} example worlds`)
}
