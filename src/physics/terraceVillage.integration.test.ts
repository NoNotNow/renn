import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { Entity, RennWorld } from '@/types/world'
import { initRapier, PhysicsWorld } from './rapierPhysics'

const village = resolveGlobalCharacters(resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/terrace_village/world.json', 'utf8')) as RennWorld))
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
    expect(village.world.gravity).toEqual([0, -9.81, 0])
  })

  it.each([
    { from: 0, to: 1, x: 0, edge: 3, height: 3.15 },
    { from: 1, to: 2, x: 0, edge: -7.5, height: 3.15 },
  ])('lands a running jump from roof $from to $to', ({ from, to, x, edge, height }) => {
    const world = new PhysicsWorld([0, -9.81, 0])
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
      for (let i = 0; i < 100; i++) {
        const p = body.translation()
        const jump = !jumped && p.z <= edge + 0.35
        if (jump) jumped = true
        world.setCharacterMotion('runner', { jump, crouch: false })
        world.setNextKinematicPose('runner', p.x, p.y, p.z - 5.04 * dt, [0, 0, 0])
        world.step(dt)
        if (jumped && p.z < edge - 2.7 && world.getCharacterMotionState('runner')?.grounded && p.y > 3.9) {
          landed = true
          break
        }
      }
      expect(jumped).toBe(true)
      expect(landed).toBe(true)
    } finally { world.dispose() }
  })
})
