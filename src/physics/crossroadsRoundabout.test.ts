import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { initRapier, PhysicsWorld } from './rapierPhysics'
import type { RennWorld } from '@/types/world'

beforeAll(initRapier)
const doc = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld
const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())

function setup() {
  const world = new PhysicsWorld([0, -100, 0])
  for (const entity of doc.entities) {
    const p = entity.position ?? [0, 0, 0]
    if (entity.id === 'ground' || (entity.bodyType === 'static' && Math.hypot(p[0], p[2]) < 27)) {
      world.addEntity(entity, mesh)
    }
  }
  return world
}

describe('Crossroads roundabout', () => {
  it('has a continuous road surface and four connected approaches', () => {
    const world = setup()
    try {
      world.step(1 / 60)
      for (let i = 0; i < 72; i++) {
        const a = i * Math.PI * 2 / 72
        const hit = world.raycast(15 * Math.cos(a), 10, 15 * Math.sin(a), 0, -1, 0)
        expect(hit.entityId).toBe('crossroads_roundabout_0000')
        expect(10 - hit.distance).toBeCloseTo(0.14, 2)
      }
      for (const [x, z] of [[20, 0], [-20, 0], [0, 20], [0, -20]]) {
        const hit = world.raycast(x, 10, z, 0, -1, 0)
        expect(hit.hit).toBe(true)
        expect(10 - hit.distance).toBeGreaterThan(0.09)
      }
    } finally { world.dispose() }
  })

  it.each([-1, 1])('drives a full lap in direction %s', direction => {
    const world = setup()
    try {
      world.addEntity({ id: 'car', bodyType: 'dynamic', vehicleSuspension: true, mass: 12, friction: 70,
        shape: { type: 'box', width: 1.9, height: .8, depth: 3.9 }, position: [15, .95, 0],
        rotation: [0, direction < 0 ? 0 : Math.PI, 0] }, mesh)
      for (let i = 0; i < 30; i++) world.step(1 / 60)
      let previousAngle = 0
      let progress = 0
      let minRadius = Infinity
      let maxRadius = 0
      for (let i = 0; i < 1800; i++) {
        const body = world.getBody('car')!
        const p = body.translation(), q = body.rotation(), v = body.linvel()
        const yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x ** 2 + q.y ** 2))
        const angle = Math.atan2(p.z, p.x)
        const target = angle + direction * .24
        const desired = Math.atan2(-(15 * Math.cos(target) - p.x), -(15 * Math.sin(target) - p.z))
        const error = Math.atan2(Math.sin(desired - yaw), Math.cos(desired - yaw))
        world.setVehicleControl('car', { throttle: Math.max(0, Math.min(1, (4 - Math.hypot(v.x, v.z)) * .8)),
          steering: Math.max(-1, Math.min(1, error * 2)), power: 120 })
        const delta = Math.atan2(Math.sin(angle - previousAngle), Math.cos(angle - previousAngle))
        progress += delta
        previousAngle = angle
        minRadius = Math.min(minRadius, Math.hypot(p.x, p.z))
        maxRadius = Math.max(maxRadius, Math.hypot(p.x, p.z))
        world.step(1 / 60)
      }
      expect(direction * progress).toBeGreaterThan(2 * Math.PI)
      expect(minRadius).toBeGreaterThan(13)
      expect(maxRadius).toBeLessThan(17)
    } finally { world.dispose() }
  })
})
