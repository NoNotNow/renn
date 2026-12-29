import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { Entity } from '@/types/world'
import { initRapier, PhysicsWorld } from './rapierPhysics'

beforeAll(async () => { await initRapier() })

const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
const box = (id: string, position: [number, number, number], size: [number, number, number]): Entity => ({
  id, bodyType: 'static', position,
  shape: { type: 'box', width: size[0], height: size[1], depth: size[2] },
})
const character = (id: string, position: [number, number, number]): Entity => ({
  id, bodyType: 'kinematic', position, shape: { type: 'box', width: 0.8, height: 1.8, depth: 0.8 },
  characterController: {},
})
function add(world: PhysicsWorld, entity: Entity) { world.addEntity(entity, mesh()) }
const tick = (world: PhysicsWorld) => world.step(1 / 60)
const position = (world: PhysicsWorld, id: string) => world.getBody(id)!.translation()

describe('character movement in PhysicsWorld', () => {
  it('resolves obstacles on the first step after loading', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      add(world, box('floor', [0, -0.5, 0], [20, 1, 20]))
      add(world, box('wall', [2, 1, 0], [0.2, 4, 10]))
      add(world, character('controlled', [0, 1, 0]))
      for (let i = 0; i < 10; i++) tick(world)
      expect(world.isCharacterGrounded('controlled')).toBe(true)
      world.setNextKinematicPose('controlled', 4, 1, 0, [0, 0, 0])
      tick(world)
      expect(position(world, 'controlled').x).toBeLessThan(1.51)
      tick(world)
      expect(position(world, 'controlled').x).toBeGreaterThan(1.4)
      expect(position(world, 'controlled').x).toBeLessThan(1.51)
    } finally { world.dispose() }
  })

  it('blocks opt-in movement while preserving direct kinematic movement', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      add(world, box('floor', [0, -0.5, 0], [20, 1, 20]))
      add(world, box('wall', [2, 1, 0], [0.2, 4, 10]))
      add(world, character('controlled', [0, 1, 0]))
      add(world, { ...character('direct', [0, 1, 3]), characterController: undefined })
      for (let i = 0; i < 10; i++) tick(world)
      expect(world.isCharacterGrounded('controlled')).toBe(true)
      world.setNextKinematicPose('controlled', 4, 1, 0, [0, 0, 0])
      world.setNextKinematicPose('direct', 4, 1, 3, [0, 0, 0])
      tick(world)
      expect(position(world, 'controlled').x).toBeLessThan(1.51)
      expect(position(world, 'direct').x).toBeCloseTo(4)
    } finally { world.dispose() }
  })

  it('falls under world gravity and lands without a movement command', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      add(world, box('floor', [0, -0.5, 0], [20, 1, 20]))
      add(world, character('falling', [0, 4, 0]))
      for (let i = 0; i < 120; i++) tick(world)
      expect(position(world, 'falling').y).toBeGreaterThan(0.89)
      expect(position(world, 'falling').y).toBeLessThan(0.95)
      expect(world.isCharacterGrounded('falling')).toBe(true)
    } finally { world.dispose() }
  })

  it('reconfigures and removes controllers independently for multiple characters', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    const first = character('first', [0, 1, 0])
    const second = character('second', [0, 1, 3])
    try {
      add(world, box('floor', [0, -0.5, 0], [20, 1, 20]))
      add(world, box('wall', [2, 1, 0], [0.2, 4, 10]))
      add(world, first)
      add(world, second)
      for (let i = 0; i < 10; i++) tick(world)
      world.configureCharacter('first', { ...first, characterController: undefined })
      world.setNextKinematicPose('first', 4, 1, 0, [0, 0, 0])
      world.setNextKinematicPose('second', 4, 1, 3, [0, 0, 0])
      tick(world)
      expect(position(world, 'first').x).toBeCloseTo(4)
      expect(position(world, 'second').x).toBeLessThan(1.51)
      world.removeEntity('second')
      world.configureCharacter('first', first)
      world.setNextKinematicPose('first', 0, 1, 0, [0, 0, 0])
      tick(world)
      expect(position(world, 'first').x).toBeGreaterThan(2.4)
      world.removeEntity('first')
      tick(world)
      expect(world.getBody('first')).toBeUndefined()
    } finally { world.dispose() }
  })
})
