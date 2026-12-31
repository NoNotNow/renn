import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import type { RennWorld } from '@/types/world'
import { getValidationErrors, validateWorldDocument } from './validate'

// world_default is skipped: it still stores legacy inline transformers (migrated on load, not schema-valid as stored).
// Guards the world schema against pipe/stage metadata the shipped worlds carry (e.g. extended paramDefs).
describe('shipped example worlds validate against the world schema', () => {
  const root = join(process.cwd(), 'public/exampleWorlds')
  const ids = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'world_default').map((d) => d.name)
  it.each(ids)('%s', (id) => {
    const world = JSON.parse(readFileSync(join(root, id, 'world.json'), 'utf8'))
    expect(getValidationErrors(world)).toEqual([])
  })
})

// The app resolves character definitions before it validates (src/loader/loadWorld.ts), so a
// vertical-motion field that only lives in a global character definition is stripped there
// unless the schema lists it. Guards the opt-in traversal fields end to end.
describe('resolved example worlds validate without stripping fields', () => {
  const root = join(process.cwd(), 'public/exampleWorlds')
  const ids = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'world_default').map((d) => d.name)
  it.each(ids)('%s', (id) => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync(join(root, id, 'world.json'), 'utf8')) as RennWorld)
    const warnings: string[] = []
    validateWorldDocument(world, { tolerateAdditionalProperties: true, logAdditionalProperties: false, warningsOut: warnings })
    expect(warnings).toEqual([])
  })
  it('keeps the opt-in corner transfer on the Sky Steps runner', () => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync(join(root, 'sky_steps', 'world.json'), 'utf8')) as RennWorld)
    const warnings: string[] = []
    validateWorldDocument(world, { tolerateAdditionalProperties: true, logAdditionalProperties: false, warningsOut: warnings })
    const runner = world.entities.find((e) => e.id === 'runner')!
    expect(runner.characterController?.verticalMotion?.cornerTransfer).toBe(true)
    expect(runner.characterController?.verticalMotion?.traversal).toBe(true)
  })
})
