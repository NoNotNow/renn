// @vitest-environment node
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { createGlobalCharacterPlacement, createSharedCharacterDefinition, GLOBAL_CHARACTER_NAMES, resolveGlobalCharacters } from './resolveGlobalCharacters'
import { handleSharedCharacterSave } from './sharedCharacterSaveServer'

function definition() {
  const world = resolveGlobalCharacters({
    version: '1.0', world: {}, entities: [createGlobalCharacterPlacement('explorer', 'test')],
  })
  return createSharedCharacterDefinition(world, world.entities[0]!)
}

async function request(body: unknown, origin = 'http://localhost:5173', ref = 'explorer') {
  const req = Object.assign(Readable.from([JSON.stringify(body)]), {
    method: 'POST', url: '/renn/__renn/shared-characters/' + ref,
    headers: { origin, host: 'localhost:5173', 'content-type': 'application/json' },
  })
  let result = ''
  const res = {
    statusCode: 0, setHeader: vi.fn(), end: (value: string) => { result = value },
  }
  await handleSharedCharacterSave(req as unknown as IncomingMessage, res as unknown as ServerResponse, () => {
    throw new Error('Unexpected next')
  })
  return { status: res.statusCode, body: JSON.parse(result) as { ok?: boolean; error?: string } }
}

describe('shared character library save', () => {
  it('validates and writes only the selected definition to the fixed library file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'renn-character-test-'))
    const libraryDir = join(dir, 'src/globalCharacters')
    mkdirSync(libraryDir, { recursive: true })
    const file = join(libraryDir, 'sharedCharacterDefinitions.json')
    writeFileSync(file, '{}')
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(dir)
    try {
      const current = definition()
      expect(await request(current)).toEqual({ status: 200, body: { ok: true } })
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ explorer: current })
      expect((await request(current, 'https://other.example')).status).toBe(403)
      expect((await request(current, 'http://localhost:5173', '__proto__')).status).toBe(404)
      expect((await request({ ...current, entity: { ...current.entity, position: [1, 2, 3] } })).status).toBe(400)
      expect((await request({ ...current, entity: { ...current.entity, bodyType: 'invalid' } })).status).toBe(400)
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ explorer: current })
      for (const ref of Object.keys(GLOBAL_CHARACTER_NAMES)) {
        const world = resolveGlobalCharacters({
          version: '1.0', world: {}, entities: [createGlobalCharacterPlacement(ref, 'test')],
        })
        const result = await request(createSharedCharacterDefinition(world, world.entities[0]!), 'http://localhost:5173', ref)
        expect(result, ref).toEqual({ status: 200, body: { ok: true } })
      }
    } finally {
      cwd.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
