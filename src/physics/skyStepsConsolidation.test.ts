import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Entity, RennWorld, Vec3 } from '@/types/world'

const world = JSON.parse(readFileSync('public/exampleWorlds/sky_steps/world.json', 'utf8')) as RennWorld
const entities = new Map(world.entities.map(entity => [entity.id, entity]))
const originalEntityCount = 8839

function expectVector(actual: Vec3 | undefined, expected: Vec3) {
  expect(actual).toBeDefined()
  expected.forEach((value, axis) => expect(actual![axis]).toBeCloseTo(value, 6))
}

function expectStaticBox(entity: Entity, position: Vec3, dimensions: Vec3) {
  expect(entity.bodyType).toBe('static')
  expect(entity.colliderEnabled).not.toBe(false)
  expectVector(entity.position, position)
  expectVector(entity.rotation ?? [0, 0, 0], [0, 0, 0])
  expectVector(entity.scale ?? [1, 1, 1], [1, 1, 1])
  expect(entity.shape?.type).toBe('box')
  if (entity.shape?.type !== 'box') throw new Error(`Missing box shape on ${entity.id}`)
  expectVector([entity.shape.width, entity.shape.height, entity.shape.depth], dimensions)
}

const ladders: [string, Vec3, number, number, number][] = [
  ['ladder', [10.5, 4, -11.8], 3, 0.3, 0.2],
  ['west-ladder', [-13, 4.5, -3.8], 3, 0.3, 0.2],
  ['moon-window-ladder', [8.3, 20.05, 10.5], 5.1, 0.5, 0.22],
  ['pier-ladder--8.5', [-14.6, 16.63, -7.79], 4.74, 0.5, 0.22],
  ['pier-ladder--13.5', [-14.6, 16.63, -12.79], 4.74, 0.5, 0.22],
  ['turret-ladder-1', [-18.3, 4.35, -24.54], 8.7, 1.2, 0.22],
  ['turret-ladder-2', [-18.3, 13.05, -25.14], 8.7, 1.2, 0.22],
  ['turret-ladder-3', [-18.3, 21.7, -25.74], 8.6, 1.2, 0.22],
  ['choir-ladder-1', [-15.6, 16.4, -23.54], 6.4, 0.55, 0.22],
  ['choir-ladder-2', [-15.6, 22.8, -24.8], 6.4, 0.55, 0.22],
]

const traversalSupports: [string, Vec3, Vec3][] = [
  ['west-step-0', [-13, 0.125, 5.75], [4, 0.25, 0.5]],
  ['west-step-11', [-13, 1.5, 0.25], [4, 3, 0.5]],
  ['west-landing', [-13, 2.8, -2], [4, 0.4, 4]],
  ['west-gallery', [-13, 5.8, -6.5], [4, 0.4, 5]],
  ['west-gap-1', [-13, 6, -12.3], [4, 0.4, 3.4]],
  ['west-gap-2', [-13, 6.3, -17.3], [4, 0.4, 3.4]],
  ['west-gap-3', [-13, 6.6, -22.3], [4, 0.4, 3.4]],
  ['triforium-gallery', [-10.65, 8.9, -27.025], [8.7, 0.4, 2.85]],
  ['seat-bench', [-7.75, 9.375, -28.125], [2.3, 0.55, 0.65]],
  ['high-tribune', [-5, 11.4, -31], [16, 0.4, 4]],
  ['side-route-start', [22.5, 0.75, 4], [3.5, 1.5, 4]],
  ['side-route-step-1', [24.8, 0.9, 2], [3.5, 1.8, 2.5]],
  ['side-route-step-2', [30.5, 1.2, -1.5], [3.5, 2.4, 2.5]],
  ['side-route-gap-ledge', [34.5, 1.5, -4.5], [1.1, 3, 4]],
  ['side-route-upper-island', [39, 1.8, -7], [3.5, 3.6, 4]],
  ['side-route-finish', [44, 2.25, -10.5], [5, 4.5, 5]],
  ['close-terrace-n', [17, -1.26, 28.7], [82.4, 0.5, 3]],
  ['close-parapet-n', [30, 0.69, 26.95], [56.4, 1.4, 0.5]],
  ['ground-plain', [17, -3.03, -7.5], [1000, 4, 1100]],
]

describe('Sky Steps consolidated scenery', () => {
  it('uses global lighting without local lamps', () => {
    expect(world.world.directionalLight).toMatchObject({ direction: [1, 2, 1], intensity: 4.5 })
    expect(world.world.ambientLight).toEqual([0.33, 0.31, 0.27])
    expect(world.world.pointLights ?? []).toHaveLength(0)
    expect(world.world.spotLights ?? []).toHaveLength(0)
  })

  it('uses at most half the original number of entities with unique IDs', () => {
    expect(world.entities.length).toBeLessThanOrEqual(Math.floor(originalEntityCount / 2))
    expect(entities.size).toBe(world.entities.length)
  })

  it('preserves the playable explorer and its starting camera target', () => {
    expect(entities.get('runner')).toMatchObject({
      characterRef: 'explorer-traversal',
      position: [0, 0.95, 4],
      rotation: [0, 0, 0],
    })
    expect(world.world.camera?.target).toBe('runner')
  })

  it('keeps the original set of ladder sensors', () => {
    expect(world.entities.filter(entity => entity.ladder).map(entity => entity.id).sort())
      .toEqual(ladders.map(([id]) => id).sort())
  })

  it.each(ladders)('preserves ladder %s', (id, position, height, spacing, firstRungOffset) => {
    const ladder = entities.get(id)
    expect(ladder).toBeDefined()
    expectStaticBox(ladder!, position, [1.15, height, 0.12])
    expect(ladder).toMatchObject({
      colliderSensor: true,
      ladder: true,
      visible: false,
      ladderGeometry: { spacing, firstRungOffset, transitions: true },
    })
  })

  it.each(traversalSupports)('preserves solid traversal support %s', (id, position, dimensions) => {
    const support = entities.get(id)
    expect(support).toBeDefined()
    expectStaticBox(support!, position, dimensions)
    expect(support?.colliderSensor).not.toBe(true)
  })
})
