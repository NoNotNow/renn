import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { validateWorldDocument } from '@/schema/validate'
import { GLOBAL_CHARACTER_NAMES, type CharacterDefinition } from './resolveGlobalCharacters'

const MAX_BYTES = 8 * 1024 * 1024
const endpoint = /^\/(?:renn\/)?__renn\/shared-characters\/([^/]+)\/?$/

function reply(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

/** Development-only, explicit writes to the fixed shared character library. */
export async function handleSharedCharacterSave(
  req: IncomingMessage, res: ServerResponse, next: () => void,
): Promise<void> {
  const match = (req.url?.split('?')[0] ?? '').match(endpoint)
  if (!match) { next(); return }
  if (req.method !== 'POST') { reply(res, 405, { error: 'POST required.' }); return }
  try {
    const origin = req.headers.origin
    if (!origin || new URL(origin).host !== req.headers.host ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) {
      reply(res, 403, { error: 'A same-origin request is required.' }); return
    }
    if (!req.headers['content-type']?.startsWith('application/json')) {
      reply(res, 415, { error: 'JSON required.' }); return
    }
    const ref = decodeURIComponent(match[1]!)
    if (!Object.prototype.hasOwnProperty.call(GLOBAL_CHARACTER_NAMES, ref)) {
      reply(res, 404, { error: 'Unknown shared character.' }); return
    }
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buf.length
      if (size > MAX_BYTES) { reply(res, 413, { error: 'Character definition is too large.' }); return }
      chunks.push(buf)
    }
    const definition = JSON.parse(Buffer.concat(chunks).toString('utf8')) as CharacterDefinition
    if (!definition || typeof definition.entity !== 'object' || !definition.entity ||
      !definition.transformers || typeof definition.transformers !== 'object' ||
      Array.isArray(definition.transformers)) throw new Error('Invalid character definition.')
    for (const key of ['id', 'name', 'position', 'rotation', 'scale', 'scripts', 'locked', 'characterRef', 'sharedCharacterSnapshot']) {
      if (key in definition.entity) throw new Error('Placement fields cannot be saved to the shared library.')
    }
    validateWorldDocument({
      version: '1.0', world: {}, entities: [{ id: 'shared-character', ...definition.entity }],
      transformers: definition.transformers,
      ...(definition.transformerPipes ? { transformerPipes: definition.transformerPipes } : {}),
    })
    for (const id of definition.entity.transformers ?? []) {
      if (!Object.prototype.hasOwnProperty.call(definition.transformers, id)) throw new Error('Missing transformer: ' + id)
    }
    const file = resolve(process.cwd(), 'src/globalCharacters/sharedCharacterDefinitions.json')
    const library = JSON.parse(readFileSync(file, 'utf8')) as Record<string, CharacterDefinition>
    library[ref] = definition
    const temporary = file + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(temporary, JSON.stringify(library, null, 2) + '\n', { flag: 'wx' })
      renameSync(temporary, file)
    } catch (error) {
      try { unlinkSync(temporary) } catch { /* No temporary file to remove. */ }
      throw error
    }
    reply(res, 200, { ok: true })
  } catch (error) {
    reply(res, 400, { error: error instanceof Error ? error.message : String(error) })
  }
}
