import { applyLogicVerificationWorldPatch } from '@/agent/applyLogicVerificationWorldPatch'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { RennWorld } from '@/types/world'
import { EXPLORER, EXPLORER_FAST } from '@/globalCharacters/explorer'
import {
  compactGlobalCharacters, enforceGlobalCharacters, findGlobalCharacterEditConflict, globalCharacterAssetPath, resolveGlobalCharacters,
} from '@/globalCharacters/resolveGlobalCharacters'

const readWorld = (id: string) => JSON.parse(readFileSync('public/exampleWorlds/' + id + '/world.json', 'utf8')) as RennWorld

describe('global characters', () => {
  it('ships the same explorer rig with world-specific running speeds', () => {
    for (const id of ['self_hunt_rebuild', 'terrace_village']) {
      const raw = readWorld(id)
      const fast = id === 'self_hunt_rebuild'
      const expectedWalking = fast ? EXPLORER_FAST.transformers['explorer-fast-walking'] : EXPLORER.transformers['explorer-walking']
      const placement = raw.entities.find(e => e.characterRef === (fast ? 'explorer-fast' : 'explorer'))!
      expect(placement).toBeDefined()
      expect(placement.model).toBeUndefined()
      expect(raw.transformers?.['explorer-walking']).toBeUndefined()
      const resolved = resolveGlobalCharacters(raw)
      const explorer = resolved.entities.find(e => e.id === placement.id)!
      expect(explorer.model).toBe(EXPLORER.entity.model)
      expect(explorer.characterController).toEqual(EXPLORER.entity.characterController)
      const walking = fast ? 'explorer-fast-walking' : 'explorer-walking'
      expect(resolved.transformers?.[walking]).toEqual(expectedWalking)
      expect(resolved.transformers?.[walking]?.params?.runSpeed).toBe(fast ? 7.56 : 5.04)
      expect(compactGlobalCharacters(resolved).entities.find(e => e.id === placement.id)).toEqual(placement)
    }
    expect(globalCharacterAssetPath(EXPLORER.entity.model!)).toBe('global/characters/explorer.glb')
  })

  it('keeps Self Hunt gravity and the faster run scoped to the intended worlds', () => {
    expect(readWorld('self_hunt_flexible').world.gravity).toEqual([0, -60, 0])
    const rebuild = resolveGlobalCharacters(readWorld('self_hunt_rebuild'))
    expect(rebuild.world.gravity).toEqual([0, -60, 0])
    expect(rebuild.transformers?.['explorer-fast-walking']?.params?.runSpeed).toBe(7.56)
    const terrace = resolveGlobalCharacters(readWorld('terrace_village'))
    expect(terrace.transformers?.['explorer-walking']?.params?.runSpeed).toBe(5.04)
    expect(terrace.transformers?.['explorer-fast-walking']).toBeUndefined()
  })

  it('keeps placement edits while discarding local changes to shared properties and stages', () => {
    const world = resolveGlobalCharacters(readWorld('terrace_village'))
    const edited = structuredClone(world)
    const runner = edited.entities.find(e => e.characterRef === 'explorer')!
    runner.position = [4, 2, 1]
    runner.characterRef = undefined
    runner.model = 'local-model'
    runner.characterController = { maxStepHeight: 99 }
    edited.transformers!['explorer-walking'] = { type: 'custom', code: 'local edit' }
    const enforced = enforceGlobalCharacters(world, edited)
    const result = enforced.entities.find(e => e.id === runner.id)!
    expect(result.characterRef).toBe('explorer')
    expect(result.position).toEqual([4, 2, 1])
    expect(result.model).toBe(EXPLORER.entity.model)
    expect(result.characterController).toEqual(EXPLORER.entity.characterController)
    expect(enforced.transformers!['explorer-walking']).toEqual(EXPLORER.transformers['explorer-walking'])
    expect(compactGlobalCharacters(enforced).transformers?.['explorer-walking']).toBeUndefined()
  })

  it('removes expanded global stages when the last linked character is deleted', () => {
    const world = resolveGlobalCharacters(readWorld('terrace_village'))
    const withoutRunner = { ...world, entities: world.entities.filter(e => !e.characterRef) }
    const saved = compactGlobalCharacters(enforceGlobalCharacters(world, withoutRunner))
    expect(saved.transformers?.['explorer-input']).toBeUndefined()
    expect(saved.transformers?.['explorer-walking']).toBeUndefined()
  })

  it('rejects shared character edits through the verification patch API', () => {
    const world = resolveGlobalCharacters(readWorld('terrace_village'))
    const runner = world.entities.find(entity => entity.characterRef)!
    expect(applyLogicVerificationWorldPatch(world, {
      entities: { update: { [runner.id]: { modelScale: [2, 2, 2] } } },
    }).ok).toBe(false)
    expect(applyLogicVerificationWorldPatch(world, {
      transformers: { 'explorer-walking': { params: { runSpeed: 20 } } },
    }).ok).toBe(false)
    const moved = applyLogicVerificationWorldPatch(world, {
      entities: { update: { [runner.id]: { position: [1, 2, 3] } } },
    })
    expect(moved.ok).toBe(true)
    if (moved.ok) expect(moved.nextWorld.entities.find(e => e.id === runner.id)?.position).toEqual([1, 2, 3])
  })

  it('uses the linked entities’ stage references when classifying world edits', () => {
    const world = readWorld('terrace_village')
    const runner = world.entities.find(entity => entity.characterRef)!
    expect(findGlobalCharacterEditConflict(world, {
      transformers: { 'explorer-walking': {} },
    })).toBeUndefined()
    runner.transformers = ['attached-stage']
    expect(findGlobalCharacterEditConflict(world, {
      transformers: { 'attached-stage': {} },
    })).toEqual({ kind: 'transformer', id: 'attached-stage' })
    expect(findGlobalCharacterEditConflict(world, {
      entities: { update: { [runner.id]: { name: 'Runner', position: [1, 2, 3], rotation: [0, 0, 0], scripts: undefined } } },
    })).toBeUndefined()
  })

  it('rejects identity edits before shared stage edits and pipe-stack edits', () => {
    const world = resolveGlobalCharacters(readWorld('terrace_village'))
    const runner = world.entities.find(entity => entity.characterRef)!
    const transformers = { 'explorer-walking': { params: { runSpeed: 20 } } }
    const entityPipeStack = [{ entityId: runner.id, enabled: false }]
    for (const fields of [{ id: runner.id }, { characterRef: runner.characterRef }]) {
      expect(applyLogicVerificationWorldPatch(world, {
        entities: { update: { [runner.id]: fields } },
        transformers,
        entityPipeStack,
      })).toEqual({ ok: false, message: `Entity ${runner.id} uses a global character. Edit its shared definition in src/globalCharacters/.` })
    }
    expect(applyLogicVerificationWorldPatch(world, { transformers, entityPipeStack })).toEqual({
      ok: false, message: 'Transformer explorer-walking belongs to a global character. Edit it in src/globalCharacters/.',
    })
    expect(applyLogicVerificationWorldPatch(world, { entityPipeStack })).toEqual({
      ok: false, message: 'Global character movement cannot be edited in a world.',
    })
  })

  it('fails clearly for an unknown character and leaves ordinary entities unchanged', () => {
    const world = readWorld('terrace_village')
    const invalid = structuredClone(world)
    for (const ref of ['missing', 'constructor', '__proto__']) {
      invalid.entities.find(e => e.characterRef)!.characterRef = ref
      expect(() => resolveGlobalCharacters(invalid)).toThrow('Unknown global character: ' + ref)
    }
    expect(resolveGlobalCharacters(world).entities[0]).toEqual(world.entities[0])
  })
})
