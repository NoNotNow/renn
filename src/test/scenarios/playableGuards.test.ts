import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { createTransformerChain } from '@/transformers/transformerRegistry'
import { createMockTransformInput } from '@/test/helpers/transformer'
import { clearActionRecord, type RawInput } from '@/types/transformer'
import type { RennWorld } from '@/types/world'
import { getAvatarRosterEntityIds } from '@/utils/avatarUtils'

const world = resolveGlobalCharacters(JSON.parse(readFileSync(
  'public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8',
)) as RennWorld)
const east = 'baked-visual-nocturne-sentinel-east'
const guards = ['baked-visual-nocturne-sentinel-west', east, 'myth-landmark-vine-emissary',
  'nocturne_district_00145', 'nocturne_district_00147',
  'foundry-maintenance-drone-west', 'foundry-maintenance-drone-east']

describe('Self Hunt playable guards', () => {
  it('includes every guard in the avatar roster with a physical shape', () => {
    expect(getAvatarRosterEntityIds(world.entities)).toEqual(expect.arrayContaining(guards))
    for (const id of guards) {
      const entity = world.entities.find(e => e.id === id)!
      expect(entity.colliderEnabled).not.toBe(false)
      expect(entity.shape?.type).toBe('box')
      expect(entity.transformers?.length).toBeGreaterThan(0)
    }
  })

  it.each([
    [east, 'foundry-walker-input', 'foundry-walker-movement', false],
    ['nocturne_district_00145', 'global-guard-input', 'global-guard-walk', false],
    ['foundry-maintenance-drone-west', 'global-guard-input', 'global-guard-hover', true],
    ['foundry-maintenance-drone-east', 'global-guard-input', 'global-guard-hover', true],
  ] as const)('drives %s only when selected', async (id, inputKey, moveKey, flying) => {
    const raw: RawInput = {
      keys: { w: true, s: false, a: false, d: false, space: false, shift: false,
        arrowUp: flying, arrowDown: false, arrowLeft: false, arrowRight: false },
      wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 }, lookYaw: 0,
    }
    const chain = (await createTransformerChain([world.transformers![inputKey]!, world.transformers![moveKey]!], () => raw))!
    const input = createMockTransformInput({ entityId: id, isControlled: false, rotation: [0, 0, 0] })
    const step = () => { clearActionRecord(input.actions); return chain.execute(input, 1 / 60).setPose }
    expect(step()).toBeUndefined()
    input.isControlled = true
    let pose = step()
    for (let frame = 0; frame < 60; frame++) pose = step()
    expect(pose).toBeDefined()
    expect(pose!.position[2]).toBeLessThan(input.position[2])
    if (flying) expect(pose!.position[1]).toBeGreaterThan(input.position[1])
  })

  it('uses the same waist-assisted strike for both sentinels in their own territory', () => {
    const source = world.scripts!['foundry-sentinel-fist-strike']!.source
    const update = new Function('ctx', source)
    const setParams = vi.fn()
    const ctx = {
      entity: { id: east }, dt: 0.65, foundryAttack: undefined,
      getCurrentAvatar: () => 'explorer-player',
      getEntity: () => ({ id: 'explorer-player', characterRef: 'explorer' }),
      getPosition: (id: string) => id === east ? [458, 7.75, -132] : [461.1, 0.85, -134.33],
      getForwardVector: () => [0, 0, -1],
      getDamage: () => 0, setDamage: vi.fn(), setTransformerParam: setParams,
    }
    update(ctx)
    expect(setParams).toHaveBeenLastCalledWith(east, 'custom', 'attackPose', {
      shoulder: -2.7, elbow: -1.65, waist: -0.15, weight: 0, target: [461.1, 0.85 - 1, -134.33],
    })
    expect(world.entities.find(e => e.id === east)?.scripts).toContain('foundry-sentinel-fist-strike')
  })

  it('releases the automatic strike when a sentinel is selected', () => {
    const update = new Function('ctx', world.scripts!['foundry-sentinel-fist-strike']!.source)
    const setParams = vi.fn()
    const ctx = { entity: { id: east }, foundryAttack: { targetId: 'explorer-player' },
      getCurrentAvatar: () => east, setTransformerParam: setParams }
    update(ctx)
    expect(ctx.foundryAttack).toBeUndefined()
    expect(setParams).toHaveBeenCalledWith(east, 'custom', 'attackPose', { shoulder: 0, elbow: 0, waist: 0, weight: 0 })
  })
})
