import { applyLogicVerificationWorldPatch } from '@/agent/applyLogicVerificationWorldPatch'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { RennWorld } from '@/types/world'
import { EXPLORER, EXPLORER_FAST } from '@/globalCharacters/explorer'
import {
  compactGlobalCharacters, enforceGlobalCharacters, createGlobalCharacterPlacement, createSharedCharacterDefinition, globalCharacterAssetPath, resolveGlobalCharacters,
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

  it('preserves shared edits in project copies and synchronizes placements', () => {
    const world = resolveGlobalCharacters(readWorld('terrace_village'))
    const runner = world.entities.find(e => e.characterRef === 'explorer')!
    const second = { ...structuredClone(runner), id: 'second-explorer', position: [1, 0, 0] as [number, number, number] }
    const before = { ...world, entities: [...world.entities, second] }
    const edited = structuredClone(before)
    const first = edited.entities.find(e => e.id === runner.id)!
    first.modelScale = [2, 2, 2]
    first.position = [4, 2, 1]
    edited.transformers!['explorer-walking']!.params!.runSpeed = 9
    const enforced = enforceGlobalCharacters(before, edited)
    expect(enforced.entities.find(e => e.id === second.id)?.modelScale).toEqual([2, 2, 2])
    expect(enforced.entities.find(e => e.id === second.id)?.position).toEqual([1, 0, 0])
    const saved = compactGlobalCharacters(enforced)
    expect(saved.entities.find(e => e.id === runner.id)?.sharedCharacterSnapshot).toBe(true)
    const reloaded = resolveGlobalCharacters(JSON.parse(JSON.stringify(saved)) as RennWorld)
    const result = reloaded.entities.find(e => e.id === runner.id)!
    expect(result.modelScale).toEqual([2, 2, 2])
    expect(result.position).toEqual([4, 2, 1])
    expect(reloaded.transformers!['explorer-walking']!.params!.runSpeed).toBe(9)
    const definition = createSharedCharacterDefinition(reloaded, result)
    expect(definition.entity.modelScale).toEqual([2, 2, 2])
    expect(definition.entity.position).toBeUndefined()
    expect(definition.transformers['explorer-walking']!.params!.runSpeed).toBe(9)
  })

  it('places a new instance using the current project copy', () => {
    const world = resolveGlobalCharacters(readWorld('terrace_village'))
    const runner = world.entities.find(e => e.characterRef === 'explorer')!
    const edited = structuredClone(world)
    edited.entities.find(e => e.id === runner.id)!.modelScale = [3, 3, 3]
    const current = enforceGlobalCharacters(world, edited)
    const placed = enforceGlobalCharacters(current, {
      ...current, entities: [...current.entities, createGlobalCharacterPlacement('explorer', 'new-explorer')],
    })
    expect(placed.entities.find(e => e.id === 'new-explorer')?.modelScale).toEqual([3, 3, 3])
  })

  it('preserves removal of shared fields in a project snapshot', () => {
    const world = resolveGlobalCharacters(readWorld('terrace_village'))
    const edited = structuredClone(world)
    const runner = edited.entities.find(e => e.characterRef === 'explorer')!
    delete runner.avatar
    const saved = compactGlobalCharacters(enforceGlobalCharacters(world, edited))
    expect(resolveGlobalCharacters(saved).entities.find(e => e.id === runner.id)?.avatar).toBeUndefined()
  })

  it('removes expanded global stages when the last linked character is deleted', () => {
    const world = resolveGlobalCharacters(readWorld('terrace_village'))
    const withoutRunner = { ...world, entities: world.entities.filter(e => !e.characterRef) }
    const saved = compactGlobalCharacters(enforceGlobalCharacters(world, withoutRunner))
    expect(saved.transformers?.['explorer-input']).toBeUndefined()
    expect(saved.transformers?.['explorer-walking']).toBeUndefined()
  })

  it('allows shared edits through the verification patch API while protecting identity', () => {
    const world = resolveGlobalCharacters(readWorld('terrace_village'))
    const runner = world.entities.find(entity => entity.characterRef)!
    expect(applyLogicVerificationWorldPatch(world, {
      entities: { update: { [runner.id]: { modelScale: [2, 2, 2] } } },
      allowSceneRebuild: true,
    }).ok).toBe(true)
    expect(applyLogicVerificationWorldPatch(world, {
      transformers: { 'explorer-walking': { params: { runSpeed: 20 } } },
    }).ok).toBe(true)
    expect(applyLogicVerificationWorldPatch(world, {
      entities: { update: { [runner.id]: { characterRef: 'surveyor' } } },
    }).ok).toBe(false)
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
