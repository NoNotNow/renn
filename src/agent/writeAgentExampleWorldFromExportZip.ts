/**
 * Node-only: unpack an export-shaped project zip into public/exampleWorlds/<id>/.
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'
import { resolveAgentExampleWorldDirectory } from '@/agent/loadAgentExampleWorldFromDisk'
import { invalidateAgentDevExampleWorldIdCache } from '@/agent/agentDevExampleWorlds'

const EXAMPLE_WORLD_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/
const worldsBeingWritten = new Set<string>()

export function isValidExampleWorldFolderId(exampleWorldId: string): boolean {
  const trimmed = exampleWorldId.trim()
  if (!trimmed || trimmed.length > 120) return false
  return EXAMPLE_WORLD_ID_PATTERN.test(trimmed)
}

function assertSafeZipEntryPath(relPath: string): void {
  const normalized = relPath.replace(/\\/g, '/')
  if (path.isAbsolute(normalized) || normalized.split('/').includes('..')) {
    throw new Error(`Unsafe zip entry path: ${relPath}`)
  }
}

/** Readers must not see a truncated JSON or asset when a save is in progress. */
async function writeFileAtomically(destPath: string, data: Buffer): Promise<void> {
  const tmpPath = `${destPath}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(tmpPath, data)
    await fs.rename(tmpPath, destPath)
  } finally {
    await fs.rm(tmpPath, { force: true })
  }
}

export type WriteAgentExampleWorldResult = {
  exampleWorldId: string
  folderPath: string
  worldJsonPath: string
  assetFileCount: number
}

export async function writeAgentExampleWorldFromExportZip(
  exampleWorldId: string,
  zipBytes: Buffer | Uint8Array,
): Promise<WriteAgentExampleWorldResult> {
  const trimmed = exampleWorldId.trim()
  if (!isValidExampleWorldFolderId(trimmed)) {
    throw new Error(
      `Invalid exampleWorldId "${exampleWorldId}" — use letters, digits, hyphen, underscore`,
    )
  }

  if (worldsBeingWritten.has(trimmed)) {
    throw new Error(`Example world "${trimmed}" is already being saved. Try again when the save finishes.`)
  }
  worldsBeingWritten.add(trimmed)
  try {
    const zip = await JSZip.loadAsync(zipBytes)
    const worldFile = zip.file('world.json')
    if (!worldFile) {
      throw new Error('Invalid export zip: missing world.json at zip root')
    }
    const worldJson = await worldFile.async('nodebuffer')
    JSON.parse(worldJson.toString('utf8'))
    const folderPath = resolveAgentExampleWorldDirectory(trimmed)
    const resolvedRoot = path.resolve(folderPath)
    const entries = Object.values(zip.files).filter((entry) => !entry.dir)
    for (const entry of entries) {
      assertSafeZipEntryPath(entry.unsafeOriginalName ?? entry.name)
      const resolvedDest = path.resolve(folderPath, entry.name)
      if (!resolvedDest.startsWith(`${resolvedRoot}${path.sep}`)) {
        throw new Error(`Zip entry escapes example world folder: ${entry.name}`)
      }
    }
    await fs.mkdir(folderPath, { recursive: true })

    // Save assets before publishing the replacement document that references them.
    let assetFileCount = 0
    for (const entry of entries) {
      if (entry.name === 'world.json') continue
      const destPath = path.resolve(folderPath, entry.name)
      await fs.mkdir(path.dirname(destPath), { recursive: true })
      await writeFileAtomically(destPath, await entry.async('nodebuffer'))
      if (entry.name.startsWith('assets/')) assetFileCount += 1
    }
    const worldJsonPath = path.join(folderPath, 'world.json')
    await writeFileAtomically(worldJsonPath, worldJson)
    invalidateAgentDevExampleWorldIdCache()

    return { exampleWorldId: trimmed, folderPath, worldJsonPath, assetFileCount }
  } finally {
    worldsBeingWritten.delete(trimmed)
  }
}
