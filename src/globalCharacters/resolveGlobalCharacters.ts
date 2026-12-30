import { EXPLORER, EXPLORER_FAST, EXPLORER_TRAVERSAL } from '@/globalCharacters/explorer'
import { GLOBAL_GUARD_ASSETS, GUARD_CHARACTERS, GUARD_CHARACTER_NAMES, type GlobalCharacterDefinition } from './guards'
import type { Entity, RennWorld } from '@/types/world'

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
  return GLOBAL_CHARACTERS[id]!
}

export const GLOBAL_EXPLORER_MODEL = 'global-explorer-model'

/** Reserved global assets are served directly and cannot be overridden by a project asset. */
export function globalCharacterAssetPath(id: string): string | undefined {
  if (id === GLOBAL_EXPLORER_MODEL) return 'global/characters/explorer.glb'
  return Object.prototype.hasOwnProperty.call(GLOBAL_GUARD_ASSETS, id) ? GLOBAL_GUARD_ASSETS[id] : undefined
}

function characterPlacement(entity: Entity): Entity {
  const { id, name, position, rotation, scripts, characterRef } = entity
  return { id, name, position, rotation, scripts, characterRef }
}

type GlobalCharacterWorldEdits = {
  entities?: { update?: Record<string, Partial<Entity>> }
  transformers?: Record<string, unknown>
  entityPipeStack?: ReadonlyArray<{ entityId: string }>
}

type GlobalCharacterEditConflict =
  | { kind: 'entity'; id: string }
  | { kind: 'transformer'; id: string }
  | { kind: 'pipeStack' }

const editablePlacementFields = new Set(['name', 'position', 'rotation', 'scripts'])

/** Classify the first edit to shared fields or movement in the current world. */
export function findGlobalCharacterEditConflict(
  world: RennWorld,
  edits: GlobalCharacterWorldEdits,
): GlobalCharacterEditConflict | undefined {
  const linked = world.entities.filter(entity => entity.characterRef)
  const linkedIds = new Set(linked.map(entity => entity.id))
  const sharedStages = new Set(linked.flatMap(entity => entity.transformers ?? []))
  for (const [id, fields] of Object.entries(edits.entities?.update ?? {})) {
    if (linkedIds.has(id) && Object.keys(fields).some(key => !editablePlacementFields.has(key))) {
      return { kind: 'entity', id }
    }
  }
  for (const id of Object.keys(edits.transformers ?? {})) {
    if (sharedStages.has(id)) return { kind: 'transformer', id }
  }
  if (edits.entityPipeStack?.some(entry => linkedIds.has(entry.entityId))) {
    return { kind: 'pipeStack' }
  }
}

/** Expand references for the editor and simulation. The library owns every non-placement field. */
export function resolveGlobalCharacters(world: RennWorld): RennWorld {
  if (!world || !Array.isArray(world.entities) || !world.entities.some(entity => entity.characterRef)) return world
  const transformers = { ...world.transformers }
  const entities = world.entities.map(entity => {
    if (!entity.characterRef) return entity
    const definition = getGlobalCharacter(entity.characterRef)
    Object.assign(transformers, structuredClone(definition.transformers))
    return { ...structuredClone(definition.entity), ...characterPlacement(entity) }
  })
  return { ...world, entities, transformers }
}

/** Persist placement and world scripts only. Global behavior and model data never belong to a world. */
export function compactGlobalCharacters(world: RennWorld): RennWorld {
  const linked = world.entities.filter(entity => entity.characterRef)
  if (!linked.length) return world
  const ownedStages = new Set<string>()
  for (const entity of linked) {
    const definition = getGlobalCharacter(entity.characterRef!)
    for (const id of Object.keys(definition.transformers)) ownedStages.add(id)
  }
  const entities = world.entities.map(entity => entity.characterRef ? characterPlacement(entity) : entity)
  const stillUsed = new Set(entities.filter(e => !e.characterRef).flatMap(e => e.transformers ?? []))
  const transformers = { ...world.transformers }
  for (const id of ownedStages) if (!stillUsed.has(id)) delete transformers[id]
  const assets = { ...world.assets }
  const usedModels = new Set(entities.filter(e => !e.characterRef).map(e => e.model))
  for (const id of [GLOBAL_EXPLORER_MODEL, ...Object.keys(GLOBAL_GUARD_ASSETS)]) {
    if (!usedModels.has(id)) delete assets[id]
  }
  return { ...world, entities, transformers, assets }
}

/** Preserve a linked character's identity during edits, then restore its library-owned fields. */
export function enforceGlobalCharacters(previous: RennWorld, next: RennWorld): RennWorld {
  const refs = new Map(previous.entities.filter(e => e.characterRef).map(e => [e.id, e.characterRef]))
  const entities = next.entities.map(entity => {
    const ref = refs.get(entity.id)
    return ref ? { ...entity, characterRef: ref } : entity
  })
  const remainingStages = new Set(entities.flatMap(entity => entity.transformers ?? []))
  const transformers = { ...next.transformers }
  for (const ref of new Set(refs.values())) {
    if (!ref) continue
    for (const id of Object.keys(getGlobalCharacter(ref).transformers)) {
      if (!remainingStages.has(id)) delete transformers[id]
    }
  }
  return resolveGlobalCharacters({ ...next, entities, transformers })
}
