import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { Entity, RennWorld } from '@/types/world'
import { initRapier, PhysicsWorld } from './rapierPhysics'

const village = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/terrace_village/world.json', 'utf8')) as RennWorld)
const find = (id: string) => {
  const entity = village.entities.find(e => e.id === id)
  if (!entity) throw new Error('Missing village entity ' + id)
  return entity
}
const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
beforeAll(async () => { await initRapier() })

describe('terrace village parkour', () => {
  it('ships an enabled runner and a range of roof elevations', () => {
    expect(find('runner').avatar?.enabled).toBe(true)
    const heights = Array.from({ length: 7 }, (_, i) => {
      const roof = find('roof-' + i)
      if (roof.shape?.type !== 'box' || !roof.position) throw new Error('Expected roof box')
      return roof.position[1] + roof.shape.height / 2
    })
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(6)
    expect(village.world.gravity).toEqual([0, -100, 0])
  })

  it('runs up the entry stairs under the shared gravity', () => {
    const world = new PhysicsWorld(village.world.gravity!)
    try {
      for (const id of ['village-ground', 'roof-0', 'roof-0-wall',
        ...Array.from({ length: 7 }, (_, i) => 'entry-step-' + i)]) {
        world.addEntity(find(id), mesh())
      }
      world.addEntity({ ...find('runner'), position: [0, 0.94, 21] }, mesh())
      const dt = 1 / 60
      for (let i = 0; i < 12; i++) world.step(dt)
      const body = world.getBody('runner')!
      for (let i = 0; i < 180 && body.translation().z > 11; i++) {
        const p = body.translation()
        world.setCharacterMotion('runner', { jump: false, crouch: false })
        world.setNextKinematicPose('runner', p.x, p.y, p.z - 5.04 * dt, [0, 0, 0])
        world.step(dt)
      }
      expect(body.translation().z).toBeLessThan(12)
      expect(body.translation().y).toBeGreaterThan(3.9)
    } finally { world.dispose() }
  })

  it.each([
    { from: 0, to: 1, x: 0, edge: 3, height: 3.15 },
    { from: 1, to: 2, x: 0, edge: -7.5, height: 3.15 },
    { from: 2, to: 3, x: 0, edge: -18, height: 3.85 },
    { from: 3, to: 4, x: 0, edge: -29.4, height: 4.55 },
    { from: 4, to: 5, x: 0, edge: -40.8, height: 3 },
  ])('lands a running jump from roof $from to $to', ({ from, to, x, edge, height }) => {
    const world = new PhysicsWorld([0, -100, 0])
    try {
      const solids: Entity[] = [
        find('village-ground'), find('roof-' + from), find('roof-' + from + '-wall'),
        find('roof-' + to), find('roof-' + to + '-wall'),
      ]
      for (const entity of solids) world.addEntity(entity, mesh())
      const runner = { ...find('runner'), position: [x, height + 0.94, edge + 2.5] as [number, number, number] }
      world.addEntity(runner, mesh())
      const dt = 1 / 60
      for (let i = 0; i < 12; i++) world.step(dt)
      const body = world.getBody('runner')!
      let landed = false
      let jumped = false
      let peak = height + 0.94
      for (let i = 0; i < 100; i++) {
        const p = body.translation()
        const jump = !jumped && p.z <= edge + 0.15
        if (jump) jumped = true
        world.setCharacterMotion('runner', { jump, crouch: false })
        world.setNextKinematicPose('runner', p.x, p.y, p.z - 5.04 * dt, [0, 0, 0])
        world.step(dt)
        peak = Math.max(peak, body.translation().y)
        if (jumped && p.z < edge - 1.6 && world.getCharacterMotionState('runner')?.grounded && p.y > 3.8) {
          landed = true
          break
        }
      }
      expect(jumped).toBe(true)
      expect(peak).toBeGreaterThan(height + 1.05)
      expect(landed).toBe(true)
    } finally { world.dispose() }
  })
})
