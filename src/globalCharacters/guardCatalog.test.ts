import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { RennWorld } from '@/types/world'
import {
  compactGlobalCharacters, createGlobalCharacterPlacement, getGlobalCharacter, GLOBAL_CHARACTER_NAMES,
  globalCharacterAssetPath, resolveGlobalCharacters,
} from './resolveGlobalCharacters'
import { GUARD_HOVER, GUARD_INPUT, GUARD_STRIKE, GUARD_TRANSFORMERS, GUARD_WALK, NOX_GRIP } from './guardControls'

const emptyWorld = (): RennWorld => ({
  version: '1.0', world: {}, entities: [], transformers: {},
})

describe('reusable guard catalog', () => {
  it.each(['foundry-sentinel', 'nox-vine', 'tracked-hauler', 'surveyor', 'maintenance-drone'])(
    'places and round-trips %s with its playable controls and global model',
    ref => {
      const placement = createGlobalCharacterPlacement(ref, 'placed-guard')
      const resolved = resolveGlobalCharacters({ ...emptyWorld(), entities: [placement] })
      const entity = resolved.entities[0]!
      expect(GLOBAL_CHARACTER_NAMES[ref]).toBeTruthy()
      expect(entity.avatar?.enabled).toBe(true)
      expect(entity.shape).toBeDefined()
      expect(entity.transformers?.length).toBeGreaterThan(1)
      for (const id of entity.transformers ?? []) expect(resolved.transformers?.[id]).toBeDefined()
      const path = globalCharacterAssetPath(entity.model!)
      expect(path).toBeTruthy()
      expect(existsSync('public/' + path)).toBe(true)
      const saved = compactGlobalCharacters(resolved)
      expect(saved.entities[0]?.characterRef).toBe(ref)
      expect(saved.entities[0]?.model).toBeUndefined()
      expect(resolveGlobalCharacters(saved).entities[0]).toEqual(entity)
      expect(getGlobalCharacter(ref).entity.model).toBe(entity.model)
    },
  )

  it('keeps global models reserved and rejects inherited object properties', () => {
    expect(globalCharacterAssetPath('constructor')).toBeUndefined()
    expect(() => createGlobalCharacterPlacement('__proto__', 'x')).toThrow('Unknown global character')
  })

  it('manual controls do not override autonomous motion and respond when selected', () => {
    const api = { vec: { getForwardVector: () => [0, 0, -1] } }
    const input = {
      isControlled: false, position: [1, 2, 3], rotation: [0, 0, 0],
      actions: { forward: 1, up: 1 },
    }
    const transform = (id: string) => new Function(GUARD_TRANSFORMERS[id]!.code + '; return transform')() as
      (input: object, dt: number, params: object, state: object, api: object) => { setPose?: { position: number[] } }
    for (const id of [GUARD_WALK, GUARD_HOVER]) {
      const run = transform(id)
      const params = GUARD_TRANSFORMERS[id]!.params!
      expect(run(input, 1 / 60, params, {}, api)).toEqual({})
      const pose = run({ ...input, isControlled: true }, 1 / 60, params, {}, api).setPose!
      expect(pose.position[2]).toBeLessThan(3)
      if (id === GUARD_HOVER) expect(pose.position[1]).toBeGreaterThan(2)
    }
    expect(GUARD_TRANSFORMERS[GUARD_INPUT]?.inputMapping?.keyboard?.arrowUp).toBe('up')
  })

  it('lets the sentinel strike and the vine grip and release a held object', () => {
    const run = (id: string) => new Function(GUARD_TRANSFORMERS[id]!.code + '; return transform')() as
      (input: Record<string, unknown>, dt: number, params: object, state: object, api: object) => unknown
    const api = { vec: { getForwardVector: () => [0, 0, -1] } }
    const sentinel: Record<string, unknown> = { isControlled: true, actions: { primary: 1 } }
    const strike = run(GUARD_STRIKE)
    const strikeState = {}
    strike(sentinel, .65, {}, strikeState, api)
    expect(sentinel.modelJoints).toEqual([{ nodeName: 'Waist', pitch: -.15 }, { nodeName: 'R_Shoulder', pitch: -2.7 },
      { nodeName: 'R_Elbow', pitch: -1.65 }])
    const vine: Record<string, unknown> = { isControlled: true, actions: { primary: 1 },
      position: [1, 10, 3], rotation: [0, 0, 0], grabbedEntityId: 'crate' }
    const grip = run(NOX_GRIP), state = {}, params = GUARD_TRANSFORMERS[NOX_GRIP]!.params!
    grip(vine, 1 / 60, params, state, api)
    expect(vine.modelReach).toBeDefined()
    expect(vine.modelGrab).toMatchObject({ targetId: 'crate', socketName: 'GrabSocket' })
    vine.actions = { primary: 0 }
    grip(vine, 1 / 60, params, state, api)
    expect(vine.modelThrow).toMatchObject({ targetId: 'crate', velocity: [0, 8, -30] })
  })
})
