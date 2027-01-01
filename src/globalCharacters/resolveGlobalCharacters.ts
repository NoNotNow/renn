import { EXPLORER, EXPLORER_FAST, EXPLORER_TRAVERSAL } from '@/globalCharacters/explorer'
import { GLOBAL_GUARD_ASSETS, GUARD_CHARACTERS, GUARD_CHARACTER_NAMES, type GlobalCharacterDefinition } from './guards'
import type { Entity, RennWorld } from '@/types/world'
import sharedDefinitions from './sharedCharacterDefinitions.json'

export type CharacterDefinition = GlobalCharacterDefinition
const GLOBAL_CHARACTERS: Record<string, CharacterDefinition> = { explorer: EXPLORER, 'explorer-fast': EXPLORER_FAST, 'explorer-traversal': EXPLORER_TRAVERSAL, ...GUARD_CHARACTERS }

export const GLOBAL_CHARACTER_NAMES: Record<string, string> = {
  explorer: 'Explorer', 'explorer-fast': 'Explorer (fast)', 'explorer-traversal': 'Explorer (parkour)', ...GUARD_CHARACTER_NAMES,
}

export function createGlobalCharacterPlacement(ref: string, id: string): Entity {
  getGlobalCharacter(ref)
  return { id, name: GLOBAL_CHARACTER_NAMES[ref] ?? ref, characterRef: ref, position: [0, 0, 0], rotation: [0, 0, 0] }
}

export function getGlobalCharacter(id: string): CharacterDefinition {
  if (!Object.prototype.hasOwnProperty.call(GLOBAL_CHARACTERS, id)) {
    throw new Error('Unknown global character: ' + id)
  }
  return (sharedDefinitions as Record<string, CharacterDefinition>)[id] ?? GLOBAL_CHARACTERS[id]!
}

export const GLOBAL_EXPLORER_MODEL = 'global-explorer-model'

/** Reserved global assets are served directly and cannot be overridden by a project asset. */
export function globalCharacterAssetPath(id: string): string | undefined {
  if (id === GLOBAL_EXPLORER_MODEL) return 'global/characters/explorer.glb'
  return Object.prototype.hasOwnProperty.call(GLOBAL_GUARD_ASSETS, id) ? GLOBAL_GUARD_ASSETS[id] : undefined
}

function characterPlacement(entity: Entity): Entity {
  const { id, name, position, rotation, scale, scripts, locked, characterRef } = entity
  return { id, name, position, rotation, scale, scripts, locked, characterRef }
}

/** Fields shared by every placement of this character within a project. */
export function sharedCharacterFields(entity: Entity): Omit<Entity, 'id'> {
  const { id: _id, name: _name, position: _position, rotation: _rotation, scale: _scale, scripts: _scripts, locked: _locked,
    characterRef: _ref, sharedCharacterSnapshot: _snapshot, ...fields } = entity
  return fields
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Update the in-memory library after an explicit canonical save. */
export function updateSharedCharacterDefinition(ref: string, definition: CharacterDefinition): void {
  getGlobalCharacter(ref)
  ;(sharedDefinitions as Record<string, CharacterDefinition>)[ref] = structuredClone(definition)
}

export function createSharedCharacterDefinition(world: RennWorld, entity: Entity): CharacterDefinition {
  if (!entity.characterRef) throw new Error('Select a shared character first.')
  const base = getGlobalCharacter(entity.characterRef)
  const ids = new Set(entity.transformers ?? [])
  const pipes: NonNullable<CharacterDefinition['transformerPipes']> = {}
  const visit = (id: string) => {
    if (pipes[id]) return
    const pipe = world.transformerPipes?.[id] ?? base.transformerPipes?.[id]
    if (!pipe) throw new Error('Missing transformer pipe: ' + id)
    pipes[id] = structuredClone(pipe)
    for (const stageId of pipe.stageIds) ids.add(stageId)
    for (const member of pipe.members ?? []) {
      if (member.kind === 'stage') ids.add(member.stageId)
      else visit(member.pipeId)
    }
  }
  for (const binding of entity.transformerPipeStack ?? []) {
    if (binding.mode === 'copy') {
      for (const id of binding.localStageIds ?? []) ids.add(id)
    } else visit(binding.pipeId)
  }
  const transformers = Object.fromEntries([...ids].flatMap(id => {
    const stage = world.transformers?.[id] ?? base.transformers[id]
    if (!stage) throw new Error('Missing transformer: ' + id)
    return [[id, structuredClone(stage)]]
  }))
  return { entity: structuredClone(sharedCharacterFields(entity)), transformers,
    ...(Object.keys(pipes).length ? { transformerPipes: pipes } : {}) }
}

/** Expand old library references and retain project-local snapshots on load. */
export function resolveGlobalCharacters(world: RennWorld): RennWorld {
  if (!world || !Array.isArray(world.entities) || !world.entities.some(entity => entity.characterRef)) return world
  const transformers = { ...world.transformers }
  const transformerPipes = { ...world.transformerPipes }
  const projectCopies = new Map<string, Entity>()
  for (const entity of world.entities) {
    if (entity.characterRef && entity.sharedCharacterSnapshot) projectCopies.set(entity.characterRef, entity)
  }
  const entities = world.entities.map(entity => {
    if (!entity.characterRef) return entity
    const definition = getGlobalCharacter(entity.characterRef)
    for (const [id, stage] of Object.entries(definition.transformers)) {
      if (!transformers[id]) transformers[id] = structuredClone(stage)
    }
    for (const [id, pipe] of Object.entries(definition.transformerPipes ?? {})) {
      if (!transformerPipes[id]) transformerPipes[id] = structuredClone(pipe)
    }
    const projectCopy = projectCopies.get(entity.characterRef)
    const fields = entity.sharedCharacterSnapshot ? entity : {
      ...structuredClone(projectCopy ? sharedCharacterFields(projectCopy) : definition.entity),
      ...characterPlacement(entity),
    }
    return { ...fields, sharedCharacterSnapshot: true }
  })
  return { ...world, entities, transformers, ...(Object.keys(transformerPipes).length ? { transformerPipes } : {}) }
}

/** Store only placement for unchanged characters and a full copy for edited ones. */
export function compactGlobalCharacters(world: RennWorld): RennWorld {
  const linked = world.entities.filter(entity => entity.characterRef)
  if (!linked.length) return world
  const ownedStages = new Set<string>()
  for (const entity of linked) {
    for (const id of Object.keys(getGlobalCharacter(entity.characterRef!).transformers)) ownedStages.add(id)
    for (const id of entity.transformers ?? []) ownedStages.add(id)
  }
  const entities = world.entities.map(entity => {
    if (!entity.characterRef) return entity
    const definition = getGlobalCharacter(entity.characterRef)
    if (same(sharedCharacterFields(entity), sharedCharacterFields({ id: '', ...definition.entity }))) {
      return characterPlacement(entity)
    }
    return { ...entity, sharedCharacterSnapshot: true }
  })
  const stillUsed = new Set(entities.filter(e => !e.characterRef).flatMap(e => e.transformers ?? []))
  const defaults = new Map<string, unknown[]>()
  for (const entity of linked) {
    for (const [id, stage] of Object.entries(getGlobalCharacter(entity.characterRef!).transformers)) {
      defaults.set(id, [...(defaults.get(id) ?? []), stage])
    }
  }
  const transformers = { ...world.transformers }
  for (const id of ownedStages) {
    const candidates = defaults.get(id)
    if (!stillUsed.has(id) && candidates && candidates.every(stage => same(transformers[id], stage))) delete transformers[id]
  }
  const assets = { ...world.assets }
  const usedModels = new Set(entities.filter(e => !e.characterRef).map(e => e.model))
  for (const id of [GLOBAL_EXPLORER_MODEL, ...Object.keys(GLOBAL_GUARD_ASSETS)]) {
    if (!usedModels.has(id)) delete assets[id]
  }
  return { ...world, entities, transformers, assets }
}

/** Keep the reference stable and share character edits across placements in this project. */
export function enforceGlobalCharacters(previous: RennWorld, next: RennWorld): RennWorld {
  const old = new Map(previous.entities.filter(e => e.characterRef).map(e => [e.id, e]))
  const changed = new Map<string, Omit<Entity, 'id'>>()
  const entities = next.entities.map(entity => {
    const prior = old.get(entity.id)
    if (!prior?.characterRef) return entity
    const linked = { ...entity, characterRef: prior.characterRef, sharedCharacterSnapshot: true }
    if (!same(sharedCharacterFields(prior), sharedCharacterFields(linked))) {
      changed.set(prior.characterRef, sharedCharacterFields(linked))
    }
    return linked
  }).map(entity => {
    if (!entity.characterRef || !changed.has(entity.characterRef)) return entity
    return { ...characterPlacement(entity), ...changed.get(entity.characterRef), sharedCharacterSnapshot: true } as Entity
  })
  const resolved = resolveGlobalCharacters({ ...next, entities })
  const used = new Set(resolved.entities.flatMap(e => e.transformers ?? []))
  const transformers = { ...resolved.transformers }
  for (const prior of old.values()) {
    for (const id of prior.transformers ?? []) if (!used.has(id)) delete transformers[id]
  }
  return { ...resolved, transformers }
}
