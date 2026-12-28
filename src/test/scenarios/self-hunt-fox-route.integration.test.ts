import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import type { Entity, RennWorld, Vec3 } from '@/types/world'

describe('fox guide route', () => {
  it('crosses the bridge on its deck and reaches the car with authored static colliders', async () => {
    await initRapier()
    const original = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld
    const primitive = new Set(['box', 'sphere', 'cylinder', 'cone', 'pyramid', 'plane', 'capsule'])
    const entities = original.entities.filter((e: Entity) => {
      if ((e.bodyType ?? 'static') !== 'static' || e.colliderEnabled === false ||
          !e.shape || !primitive.has(e.shape.type)) return false
      if (e.shape.type === 'plane') return true
      const p = e.position
      return p && Math.abs(p[0]) < 35 && p[2] > -130 && p[2] < -15
    })
    const geometry = new THREE.BoxGeometry()
    const material = new THREE.MeshBasicMaterial()
    const loaded = entities.map(entity => ({ entity, mesh: new THREE.Mesh(geometry, material) }))
    const physics = await createPhysicsWorld({ version: '1.0', world: { gravity: [0, 0, 0] }, entities }, loaded)
    const foxId = 'self-hunt-fox-guide'
    const positions = new Map<string, Vec3>()
    for (const id of [foxId, 'explorer-player', 'plaza-coupe', 'self-hunt-shrine-key']) {
      positions.set(id, [...original.entities.find(e => e.id === id)!.position!] as Vec3)
    }
    const script = original.scripts!['self-hunt-fox-encounter']!
    if (script.event !== 'onUpdate') throw new Error('Expected fox update script')
    const update = new Function('ctx', script.source) as (ctx: object) => void
    const ctx = {
      dt: .1,
      getPosition: (id: string) => positions.get(id) ?? null,
      setPosition: (id: string, x: number, y: number, z: number) => positions.set(id, [x, y, z]),
      setRotation: () => {},
      getCurrentAvatar: () => 'explorer-player',
      snackbar: () => {},
      raycast: (dir: Vec3, distance: number) => {
        const p = positions.get(foxId)!
        return physics.raycast(...p, ...dir, distance, foxId)
      },
    }
    let bridgeHeight = 0
    let maxBridgeGroundError = 0
    let obstructedSteps = 0
    try {
      physics.step(1 / 60)
      for (let tick = 0; tick < 500; tick++) {
        const fox = positions.get(foxId)!
        positions.set('explorer-player', [fox[0], fox[1], fox[2] - 3])
        update(ctx)
        const next = positions.get(foxId)!
        const delta: Vec3 = [next[0] - fox[0], next[1] - fox[1], next[2] - fox[2]]
        const distance = Math.hypot(...delta)
        if (distance > .001) {
          const hit = physics.raycast(...fox, ...delta, distance, foxId)
          if (hit.hit && hit.distance < distance - .01) obstructedSteps++
        }
        if (fox[2] > -86 && fox[2] < -77) {
          bridgeHeight = Math.max(bridgeHeight, fox[1])
          const ground = physics.raycast(...fox, 0, -1, 0, 3, foxId)
          if (ground.hit) maxBridgeGroundError = Math.max(maxBridgeGroundError, Math.abs(ground.distance - 1.245))
          else maxBridgeGroundError = Infinity
        }
      }
      const end = positions.get(foxId)!
      expect(bridgeHeight).toBeGreaterThan(2.8)
      expect(maxBridgeGroundError).toBeLessThan(.25)
      expect(obstructedSteps).toBe(0)
      expect(end[0]).toBeCloseTo(-2, 1)
      expect(end[2]).toBeCloseTo(-22, 1)
      expect(end[1]).toBeLessThan(1.6)
    } finally {
      physics.dispose()
      geometry.dispose()
      material.dispose()
    }
  })
})
