import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { Entity } from '@/types/world'
import * as THREE from 'three'
import { EXPLORER_TRAVERSAL } from '@/globalCharacters/explorer'
import { initRapier, PhysicsWorld } from './rapierPhysics'

const WORLD = 'public/exampleWorlds/sky_steps/world.json'

describe('Sky Steps side route', () => {
  it('catches and shimmies along the side of the narrow ledge', async () => {
    await initRapier()
    const data = JSON.parse(readFileSync(WORLD, 'utf8')) as { entities: Entity[] }
    const physics = new PhysicsWorld([0, -60, 0])
    const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    physics.addEntity(data.entities.find(e => e.id === 'side-route-gap-ledge')!, mesh())
    physics.addEntity(data.entities.find(e => e.id === 'side-route-step-2')!, mesh())
    physics.addEntity({ ...EXPLORER_TRAVERSAL.entity, id: 'hanger', position: [31.0, 3.35, -2.6],
      rotation: [0, -1.33, 0] } as Entity, mesh())
    const dt = 1 / 60
    try {
      for (let i = 0; i < 10; i++) physics.step(dt)
      for (let i = 0; i < 60 && physics.getCharacterMotionState('hanger')?.mantle?.phase !== 'hang'; i++) {
        const p = physics.getBody('hanger')!.translation()
        physics.setNextKinematicPose('hanger', p.x + 4.1 * dt, p.y, p.z - 1.0 * dt, [0, -1.33, 0])
        physics.setCharacterMotion('hanger', { jump: i === 0, crouch: false })
        physics.step(dt)
      }
      expect(physics.getCharacterMotionState('hanger')?.mantle?.phase).toBe('hang')
      const start = physics.getBody('hanger')!.translation().z
      for (let i = 0; i < 30; i++) {
        const p = physics.getBody('hanger')!.translation()
        physics.setNextKinematicPose('hanger', p.x, p.y, p.z - 1.5 * dt, [0, -1.33, 0])
        physics.setCharacterMotion('hanger', { jump: false, crouch: false })
        physics.step(dt)
      }
      const motion = physics.getCharacterMotionState('hanger')!.mantle
      expect(motion?.phase).toBe('hang')
      expect(start - physics.getBody('hanger')!.translation().z).toBeGreaterThan(0.5)
      expect(Math.abs(motion?.shimmy ?? 0)).toBeGreaterThan(0.5)
    } finally { physics.dispose() }
  })
  it('crosses the first side-route gap with the real traversal controller', async () => {
    await initRapier()
    const data = JSON.parse(readFileSync(WORLD, 'utf8')) as { entities: Entity[] }
    const physics = new PhysicsWorld([0, -60, 0])
    const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    const platform = (id: string) => data.entities.find(entity => entity.id === id)!
    physics.addEntity(platform('side-route-start'), mesh())
    physics.addEntity(platform('side-route-step-1'), mesh())
    physics.addEntity({ ...EXPLORER_TRAVERSAL.entity, id: 'route-runner', position: [22.5, 2.42, 4] } as Entity, mesh())
    const dt = 1 / 60
    try {
      for (let i = 0; i < 10; i++) physics.step(dt)
      for (let i = 0; i < 45; i++) {
        const body = physics.getBody('route-runner')!
        const p = body.translation()
        physics.setNextKinematicPose('route-runner', p.x + 2.4 * dt, p.y, p.z, [0, Math.PI / 2, 0])
        physics.setCharacterMotion('route-runner', { jump: i >= 15 && i < 25, crouch: false, sit: false })
        physics.step(dt)
      }
      const end = physics.getBody('route-runner')!.translation()
      expect(end.x).toBeGreaterThan(24.2)
      expect(physics.getCharacterMotionState('route-runner')?.grounded).toBe(true)
    } finally { physics.dispose() }
  })

  it('keeps the route separated, ascending, and traversable by the explorer', () => {
    const world = JSON.parse(readFileSync(WORLD, 'utf8')) as { entities: Entity[] }
    const ids = ['side-route-start', 'side-route-step-1', 'side-route-step-2', 'side-route-gap-ledge', 'side-route-upper-island', 'side-route-finish']
    const route = ids.map(id => world.entities.find(entity => entity.id === id))
    expect(route.every(Boolean)).toBe(true)
    const tops = route.map(entity => (entity!.position?.[1] ?? 0) +
      (entity!.shape?.type === 'box' ? entity!.shape.height : 0) / 2)
    expect(tops).toEqual([1.5, 1.8, 2.4, 3, 3.6, 4.5])
    expect(route[0]!.position![0]).toBeGreaterThan(18)
    expect(route[1]!.position![0] - route[0]!.position![0]).toBeGreaterThan(2.2)
    expect(route[2]!.position![0] - route[1]!.position![0]).toBeGreaterThan(3.5)
    expect(route[4]!.position![0] - route[3]!.position![0]).toBeGreaterThan(2)
  })

  it('does not turn decorative handhold lips into colliders', async () => {
    await initRapier()
    const world = JSON.parse(readFileSync(WORLD, 'utf8')) as { entities: Entity[] }
    const physics = new PhysicsWorld([0, -60, 0])
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    try {
      for (const entity of world.entities) {
        if (entity.bodyType === 'static' && entity.colliderEnabled !== false) physics.addEntity(entity, mesh)
      }
      physics.step(1 / 60)
      // The lips are baked into visual-only models. Probe their former centers
      // from the exposed side, where a solid lip would block the mantle.
      for (const [x, y, z] of [[33.85, 3.05, -4.5], [37.2, 3.62, -7]]) {
        expect(physics.raycast(x - 0.1, y, z, 1, 0, 0, 0.15).hit).toBe(false)
      }
    } finally {
      physics.dispose()
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    }
  })

  it('keeps the explorer supported while shimming 0.5 m along the narrow ledge', async () => {
    await initRapier()
    const data = JSON.parse(readFileSync(WORLD, 'utf8')) as { entities: Entity[] }
    const ledge = data.entities.find(entity => entity.id === 'side-route-gap-ledge')!
    const physics = new PhysicsWorld([0, -60, 0])
    const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    physics.addEntity(ledge, mesh())
    physics.addEntity({ ...EXPLORER_TRAVERSAL.entity, id: 'shimmy-runner', position: [34.5, 3.95, -4.5] } as Entity, mesh())
    const dt = 1 / 60
    try {
      for (let i = 0; i < 10; i++) physics.step(dt)
      const start = physics.getBody('shimmy-runner')!.translation()
      for (let i = 0; i < 70; i++) {
        const p = physics.getBody('shimmy-runner')!.translation()
        physics.setNextKinematicPose('shimmy-runner', p.x, p.y, p.z + 0.5 * dt, [0, 0, 0])
        physics.setCharacterMotion('shimmy-runner', { jump: false, crouch: false, sit: false })
        physics.step(dt)
      }
      const end = physics.getBody('shimmy-runner')!.translation()
      expect(end.z - start.z).toBeGreaterThan(0.45)
      expect(end.y).toBeGreaterThan(3.8)
      expect(physics.getCharacterMotionState('shimmy-runner')?.grounded).toBe(true)
    } finally { physics.dispose() }
  })
})
