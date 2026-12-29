import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it, vi } from 'vitest'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { ModelMotion } from './modelMotion'
import { createPhysicsWorld } from '@/physics/rapierPhysics'
import type { RennWorld } from '@/types/world'

async function surveyor() {
  const bytes = readFileSync('public/global/characters/surveyor.glb')
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
  const resolver = { loadModel: vi.fn().mockResolvedValue(gltf) } as unknown as DisposableAssetResolver
  const root = await buildEntityMesh(
    { type: 'box', width: 6.8, height: 5.6, depth: 7.5 }, undefined,
    [418, 3.084, -131], [0, 0, 0], [1, 1, 1], resolver, 'global-surveyor',
    [0, 0, 0], [Math.PI / 2, 0, 0], [8, 8, 8],
  )
  const body = root.getObjectByName('SurveyorBody')!
  const feet = body.userData.rennQuadrupedGait.legs.map((leg: { foot: string }) => root.getObjectByName(leg.foot)!) as THREE.Object3D[]
  const sole = (i: number) => feet[i]!.localToWorld(new THREE.Vector3(0, -.15, 0))
  const floor = Math.min(...feet.map((_, i) => sole(i).y))
  const ground = (p: THREE.Vector3) => ({ point: new THREE.Vector3(p.x, floor, p.z), normal: new THREE.Vector3(0, 1, 0) })
  const motion = new ModelMotion(root)
  motion.advance(root.position, 1 / 60, ground)
  return { root, body, motion, sole, ground, floor }
}

describe('Foundry surveyor quadruped gait', () => {
  it('uses the avenue collider for planting without a stationary spawn proxy', async () => {
    const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld
    const guard = world.entities.find(e => e.id === 'nocturne_district_00145')!
    const road = world.entities.find(e => e.name === 'Obsidian Foundry • avenue')!
    expect(world.entities.some(e => e.id === 'foundry-body-nocturne_district_00145')).toBe(false)
    const { root, motion, sole } = await surveyor()
    root.position.set(435, 3.084, -155)
    const roadMesh = await buildEntityMesh(road.shape, undefined, road.position!, [0, 0, 0], [1, 1, 1])
    const physics = await createPhysicsWorld({ ...world, entities: [guard, road] }, [
      { entity: guard, mesh: root }, { entity: road, mesh: roadMesh },
    ])
    try {
      physics.step(1 / 60)
      const ground = (p: THREE.Vector3) => physics.sampleGround(p, guard.id)
      expect(ground(sole(0))?.point.y).toBeCloseTo(.18, 2)
      let highest = 0
      for (let frame = 0; frame < 100; frame++) {
        root.position.z += 4.5 / 60
        motion.advance(root.position, 1 / 60, ground)
        highest = Math.max(highest, ...[0, 1, 2, 3].map(i => sole(i).y))
      }
      expect(highest).toBeGreaterThan(.6)
    } finally { physics.dispose() }
  })

  it('plants feet through a four-beat walk without sliding during stance', async () => {
    const { root, motion, sole, ground, floor } = await surveyor()
    let previous = [0, 1, 2, 3].map(sole)
    const lifts = [0, 0, 0, 0], order: number[] = []
    let maxSlide = 0, maxLift = 0
    for (let frame = 0; frame < 360; frame++) {
      root.position.z += 4.55 / 60
      motion.advance(root.position, 1 / 60, ground)
      const now = [0, 1, 2, 3].map(sole)
      for (let i = 0; i < 4; i++) {
        const height = now[i]!.y - floor
        maxLift = Math.max(maxLift, height)
        if (height > .04 && previous[i]!.y - floor <= .04) { lifts[i]!++; order.push(i) }
        if (frame > 30 && Math.abs(height) < 1e-4 && Math.abs(previous[i]!.y - floor) < 1e-4) {
          maxSlide = Math.max(maxSlide, now[i]!.distanceTo(previous[i]!))
        }
      }
      previous = now
    }
    expect(maxLift).toBeGreaterThan(.2)
    expect(lifts.every(n => n >= 3)).toBe(true)
    expect(order.slice(0, 4)).toHaveLength(4)
    expect(new Set(order.slice(0, 4)).size).toBe(4)
    for (let i = 1; i < order.length; i++) expect(order[i]).toBe((order[i - 1]! + 1) % 4)
    expect(maxSlide).toBeLessThan(.015)
  })

  it('steps around a turn and settles all four feet after stopping', async () => {
    const { root, motion, sole, ground, floor } = await surveyor()
    const before = [0, 1, 2, 3].map(sole)
    for (let frame = 0; frame < 150; frame++) {
      root.rotation.y += .8 / 60
      motion.advance(root.position, 1 / 60, ground)
    }
    expect(Math.max(...before.map((p, i) => p.distanceTo(sole(i))))).toBeGreaterThan(1)
    for (let frame = 0; frame < 180; frame++) motion.advance(root.position, 1 / 60, ground)
    for (let i = 0; i < 4; i++) expect(Math.abs(sole(i).y - floor)).toBeLessThan(.025)
  })

  it('reprojects planted contacts after display interpolation', async () => {
    const { root, motion, sole, ground } = await surveyor()
    for (let frame = 0; frame < 40; frame++) {
      root.position.z += 4.55 / 60
      motion.advance(root.position, 1 / 60, ground)
    }
    const before = [0, 1, 2, 3].map(sole)
    root.position.z += .02
    motion.refreshFootPlant()
    const after = [0, 1, 2, 3].map(sole)
    expect(Math.min(...before.map((p, i) => p.distanceTo(after[i]!)))).toBeLessThan(.01)
  })
})
