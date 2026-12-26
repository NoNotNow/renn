import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { Entity } from '@/types/world'

beforeAll(initRapier)

function add(world: PhysicsWorld, entity: Entity) {
  world.addEntity(entity, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
}
function upY(world: PhysicsWorld) {
  const q = world.getBody('car')!.rotation()
  return 1 - 2 * (q.x * q.x + q.z * q.z)
}

describe('vehicle jitter recovery', () => {
  it('recovers a side-resting car despite intermittent collision rocking', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      add(world, { id: 'floor', bodyType: 'static', shape: { type: 'box', width: 100, height: 1, depth: 100 }, position: [0, -.5, 0] })
      add(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12,
        shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 1.02, 0], rotation: [0, 0, Math.PI / 2] })
      const body = world.getBody('car')!
      let recovered = false
      for (let i = 0; i < 360; i++) {
        // Model the repeated small impacts that keep a wedged chassis rocking.
        if (upY(world) < .7) body.setAngvel({ x: 0, y: 0, z: i % 12 < 6 ? .85 : -.85 }, true)
        world.step(1 / 60)
        if (upY(world) > .9) { recovered = true; break }
      }
      expect(recovered).toBe(true)
    } finally { world.dispose() }
  })
  it('rights a rocking car next to a wall without entering the wall', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      add(world, { id: 'floor', bodyType: 'static', shape: { type: 'box', width: 100, height: 1, depth: 100 }, position: [0, -.5, 0] })
      add(world, { id: 'wall', bodyType: 'static', shape: { type: 'box', width: 1, height: 10, depth: 20 }, position: [1.1, 4, 0] })
      add(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12,
        shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, 1.02, 0], rotation: [0, 0, Math.PI / 2] })
      const body = world.getBody('car')!
      let recovered = false
      for (let i = 0; i < 480; i++) {
        if (upY(world) < .7) {
          const p = body.translation()
          body.setTranslation({ x: 0, y: p.y, z: p.z }, true)
          body.setAngvel({ x: 0, y: 0, z: i % 12 < 6 ? .85 : -.85 }, true)
        }
        world.step(1 / 60)
        if (upY(world) > .9) { recovered = true; break }
      }
      expect(recovered).toBe(true)
      expect(body.translation().x).toBeLessThan(0)
    } finally { world.dispose() }
  })

  it('unsticks an upright chassis that keeps rocking against a wall', () => {
    const world = new PhysicsWorld([0, -9.81, 0])
    try {
      add(world, { id: 'floor', bodyType: 'static', shape: { type: 'box', width: 100, height: 1, depth: 100 }, position: [0, -.5, 0] })
      add(world, { id: 'wall', bodyType: 'static', shape: { type: 'box', width: 1, height: 10, depth: 20 }, position: [1.49, 4, 0] })
      add(world, { id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12,
        shape: { type: 'box', width: 2, height: 1, depth: 4 }, position: [0, .85, 0] })
      const body = world.getBody('car')!
      let recovered = false
      for (let i = 0; i < 420; i++) {
        const p = body.translation()
        body.setTranslation({ x: 0, y: Math.min(p.y, .9), z: p.z }, true)
        body.setAngvel({ x: 0, y: 0, z: i % 12 < 6 ? 3 : -3 }, true)
        world.step(1 / 60)
        if (body.translation().y > 1.3 || body.translation().x < -.2) { recovered = true; break }
      }
      expect(recovered).toBe(true)
    } finally { world.dispose() }
  })

})
