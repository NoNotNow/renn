/**
 * Publish `dist` to the `gh-pages` branch, carrying the previous generation of
 * hashed assets forward.
 *
 * GitHub Pages serves `index.html` with `cache-control: max-age=600`, so a
 * browser can keep running the previous document for up to ten minutes after a
 * deploy. `gh-pages` replaces the branch content wholesale, so the chunk hashes
 * that document names disappear the moment the new build lands: the next lazy
 * import fails with "Failed to fetch dynamically imported module". Merging the
 * live branch's `assets/` into `dist/assets` first keeps those hashes
 * resolvable, and since the names are content hashes a carried file is always
 * byte-identical to the one it shadows. Only one previous generation is kept,
 * so the branch does not grow without bound.
 */

import { execFileSync, execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(repoRoot, 'dist')

function countAssets(dir) {
  try {
    return Number(execFileSync('sh', ['-c', `ls "${dir}"/assets 2>/dev/null | wc -l`], { encoding: 'utf8' }).trim())
  } catch {
    return 0
  }
}

function carryPreviousAssets() {
  try {
    execSync('git fetch --depth=1 origin gh-pages', { cwd: repoRoot, stdio: 'ignore' })
  } catch {
    console.log('[deploy] no gh-pages branch to carry over yet; publishing a fresh tree')
    return 0
  }
  const before = countAssets(distDir)
  try {
    execSync('git archive --format=tar FETCH_HEAD assets | tar -x -C dist', {
      cwd: repoRoot,
      stdio: 'pipe',
    })
  } catch {
    console.log('[deploy] could not read previous assets; publishing the current build alone')
    return 0
  }
  const carried = countAssets(distDir) - before
  console.log(`[deploy] carried ${carried} previous asset(s) forward so cached documents still resolve`)
  return carried
}

if (!existsSync(distDir)) {
  console.error('[deploy] dist/ is missing; run the build first')
  process.exit(1)
}

carryPreviousAssets()
execSync('npx gh-pages -d dist', { cwd: repoRoot, stdio: 'inherit' })
