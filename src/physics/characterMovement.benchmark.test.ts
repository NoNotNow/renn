import { performance } from 'node:perf_hooks'
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { Entity } from '@/types/world'
import { initRapier, PhysicsWorld } from './rapierPhysics'

// Run with RENN_CHARACTER_BENCH=1 npx vitest run src/physics/characterMovement.benchmark.test.ts
const enabled = process.env.RENN_CHARACTER_BENCH === '1'

describe.skipIf(!enabled)('moving character benchmark', () => {
  beforeAll(async () => { await initRapier() })

  it.each([10, 50, 100, 250].flatMap(count => [false, true].map(vertical => ({ count, vertical }))))('$count characters, verticalMotion=$vertical', ({ count, vertical }) => {
    const world = new PhysicsWorld([0, -9.81, 0])
    const geometry = new THREE.BoxGeometry(1, 1, 1)
    const material = new THREE.MeshBasicMaterial()
    const add = (entity: Entity) => world.addEntity(entity, new THREE.Mesh(geometry, material))
    const columns = 10
    const origins = Array.from({ length: count }, (_, i) => ({
      x: (i % columns) * 5, z: Math.floor(i / columns) * 5,
    }))
    try {
      add({ id: 'floor', bodyType: 'static', position: [20, -0.5, 60],
        shape: { type: 'box', width: 100, height: 1, depth: 170 } })
      add({ id: 'wall', bodyType: 'static', position: [3, 1, 60],
        shape: { type: 'box', width: 0.2, height: 3, depth: 170 } })
      origins.forEach(({ x, z }, i) => add({
        id: 'character-' + i, bodyType: 'kinematic', position: [x, 0.91, z],
        shape: vertical ? { type: 'capsule', radius: 0.3, height: 1.8 } : { type: 'box', width: 0.8, height: 1.8, depth: 0.8 },
        characterController: vertical ? { verticalMotion: { jumpSpeed: 5, climbHeight: 0.9, automaticClimb: true } } : {},
      }))
      world.step(1 / 60)
      const times: number[] = []
      const warmup = 30
      const samples = 120
      let peakY = 0
      for (let frame = 0; frame < warmup + samples; frame++) {
        const start = performance.now()
        // Alternate directions to exercise both movement queries and wall contact.
        const offset = Math.sin((frame + 1) * 0.08) * 2.8
        origins.forEach(({ x, z }, i) => {
          const id = 'character-' + i
          const y = vertical ? world.getBody(id)!.translation().y : 0.91
          world.setNextKinematicPose(id, x + offset, y, z, [0, 0, 0])
          if (vertical) world.setCharacterMotion(id, { jump: frame === 40, crouch: frame >= 100 && frame < 115 })
        })
        world.step(1 / 60)
        if (frame >= warmup) times.push(performance.now() - start)
        if (vertical) peakY = Math.max(peakY, world.getBody('character-' + (count - 1))!.translation().y)
      }
      const sorted = [...times].sort((a, b) => a - b)
      const mean = times.reduce((a, b) => a + b, 0) / times.length
      const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]
      expect(times).toHaveLength(samples)
      const last = origins[count - 1]
      const finalX = world.getBody('character-' + (count - 1))!.translation().x
      expect(finalX).toBeCloseTo(last.x + Math.sin((warmup + samples) * 0.08) * 2.8, 2)
      if (vertical) {
        expect(peakY).toBeGreaterThan(1.5)
        expect(world.getCharacterMotionState('character-' + (count - 1))?.grounded).toBe(true)
      }
      console.log(JSON.stringify({ characters: count, verticalMotion: vertical, samples, meanMs: +mean.toFixed(3), p95Ms: +p95.toFixed(3) }))
    } finally { world.dispose(); geometry.dispose(); material.dispose() }
  }, 120_000)
})
