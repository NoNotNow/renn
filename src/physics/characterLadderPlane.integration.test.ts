import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity } from '@/types/world'

beforeAll(async () => { await initRapier() })
const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
const dt = 1 / 60

describe('deliberate ladder plane', () => {
  it('blocks crossing until Up attaches, while permitting movement around the side', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    const ladder: Entity = { id: 'ladder', bodyType: 'static', position: [0, 1.5, 0],
      shape: { type: 'box', width: 1.2, height: 3, depth: 0.12 }, colliderSensor: true,
      ladder: true, ladderGeometry: { spacing: 0.5, firstRungOffset: 0.22, transitions: true } }
    world.addEntity(ladder, mesh())
    world.addEntity({ id: 'floor', bodyType: 'static', position: [0, -0.5, 0],
      shape: { type: 'box', width: 20, height: 1, depth: 20 } }, mesh())
    world.addEntity({ id: 'actor', bodyType: 'kinematic', position: [0, 0.92, 1.5],
      shape: { type: 'capsule', radius: 0.3, height: 1.8 },
      characterController: { verticalMotion: { traversal: true } } }, mesh())
    const move = (dx: number, dz: number, up = false) => {
      const p = world.getBody('actor')!.translation()
      world.setNextKinematicPose('actor', p.x + dx, p.y, p.z + dz, [0, 0, 0])
      world.setCharacterMotion('actor', { jump: up, crouch: false, ladderUp: up })
      world.step(dt)
    }
    try {
      for (let i = 0; i < 10; i++) world.step(dt)
      for (let i = 0; i < 60; i++) move(0, -0.04)
      expect(world.getBody('actor')!.translation().z).toBeGreaterThanOrEqual(0.36)
      expect(world.getCharacterMotionState('actor')?.ladderPhase).toBeUndefined()
      for (let i = 0; i < 40; i++) move(0.04, 0)
      for (let i = 0; i < 20; i++) move(0, -0.04)
      expect(world.getBody('actor')!.translation().z).toBeLessThan(0)
      for (let i = 0; i < 20; i++) move(0, 0.04)
      for (let i = 0; i < 40; i++) move(-0.04, 0)
      move(0, 0, true)
      expect(world.getCharacterMotionState('actor')?.ladderPhase).toBeDefined()
    } finally { world.dispose() }
  })
})
