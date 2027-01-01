import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { EXPLORER_TRAVERSAL } from '@/globalCharacters/explorer'
import type { Entity } from '@/types/world'
import { initRapier, PhysicsWorld } from './rapierPhysics'

beforeAll(async () => { await initRapier() })
const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
const box = (id: string, position: [number, number, number], size: [number, number, number]): Entity => ({
  id, bodyType: 'static', position, shape: { type: 'box', width: size[0], height: size[1], depth: size[2] },
})

describe('Explorer running on stairs', () => {
  it.each([
    [-60, 0.25, 0.6], [-60, 0.25, 0.9], [-60, 0.5, 0.6], [-60, 0.5, 0.9], [-60, 0.6, 0.6], [-60, 0.6, 0.9],
    [-9.81, 0.25, 0.6], [-9.81, 0.25, 0.9], [-9.81, 0.5, 0.6], [-9.81, 0.5, 0.9],
    [-9.81, 0.6, 0.6], [-9.81, 0.6, 0.9],
  ])('keeps support at gravity %s, rise %s and tread %s', (gravity, rise, tread) => {
    const world = new PhysicsWorld([0, gravity, 0])
    world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 25]), mesh())
    for (let i = 0; i < 8; i++) {
      const height = (i + 1) * rise
      world.addEntity(box('step' + i, [0, height / 2, (i + 0.5) * tread], [4, height, tread]), mesh())
    }
    world.addEntity({ ...EXPLORER_TRAVERSAL.entity, id: 'actor', position: [0, 0.95, -2] } as Entity, mesh())
    try {
      const dt = 1 / 60
      for (let i = 0; i < 10; i++) world.step(dt)
      let previous = world.getBody('actor')!.translation()
      for (let i = 0; i < 160 && previous.z < 8 * tread - 0.2; i++) {
        world.setNextKinematicPose('actor', previous.x, previous.y, previous.z + 8 * dt, [0, Math.PI, 0])
        world.setCharacterMotion('actor', { jump: false, crouch: false, explorerAssist: true, explorerDrive: true })
        world.step(dt)
        const current = world.getBody('actor')!.translation()
        expect(world.getCharacterMotionState('actor')?.grounded).toBe(true)
        expect(current.z - previous.z).toBeGreaterThan(0.05)
        expect(current.y - previous.y).toBeLessThan(rise + 0.04)
        previous = current
      }
      expect(previous.z).toBeGreaterThanOrEqual(8 * tread - 0.2)
      expect(previous.y).toBeCloseTo(8 * rise + 0.935, 1)
    } finally { world.dispose() }
  })
  it.each([false, true])('respects a wall or a low ceiling (ceiling %s)', ceiling => {
    const world = new PhysicsWorld([0, -60, 0])
    world.addEntity(box('floor', [0, -0.5, 0], [20, 1, 25]), mesh())
    const height = ceiling ? 0.5 : 2
    world.addEntity(box('obstacle', [0, height / 2, 0.5], [4, height, 1]), mesh())
    if (ceiling) world.addEntity(box('ceiling', [0, 2.25, 0], [4, 0.2, 6]), mesh())
    world.addEntity({ ...EXPLORER_TRAVERSAL.entity, id: 'actor', position: [0, 0.95, -2] } as Entity, mesh())
    try {
      const dt = 1 / 60
      for (let i = 0; i < 10; i++) world.step(dt)
      for (let i = 0; i < 60; i++) {
        const p = world.getBody('actor')!.translation()
        world.setNextKinematicPose('actor', p.x, p.y, p.z + 8 * dt, [0, Math.PI, 0])
        world.setCharacterMotion('actor', { jump: false, crouch: false, explorerAssist: true, explorerDrive: true })
        world.step(dt)
      }
      expect(world.getBody('actor')!.translation().z).toBeLessThan(0)
    } finally { world.dispose() }
  })

})
