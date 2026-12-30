import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it, vi } from 'vitest'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { ModelMotion } from './modelMotion'
import { createPhysicsWorld } from '@/physics/rapierPhysics'
import type { RennWorld } from '@/types/world'

async function surveyor(unlimited = false) {
  const bytes = readFileSync('public/global/characters/surveyor.glb')
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
  const resolver = { loadModel: vi.fn().mockResolvedValue(gltf) } as unknown as DisposableAssetResolver
  const root = await buildEntityMesh(
    { type: 'box', width: 6.8, height: 5.6, depth: 7.5 }, undefined,
    [418, 3.084, -131], [0, 0, 0], [1, 1, 1], resolver, 'global-surveyor',
    [0, 0, 0], [0, Math.PI, 0], [8, 8, 8],
  )
  const body = root.getObjectByName('SurveyorBody')!
  if (unlimited) {
    delete body.userData.rennQuadrupedGait.maxNodeAngularSpeed
    delete body.userData.rennQuadrupedGait.maxBodyLinearSpeed
  }
  const feet = body.userData.rennQuadrupedGait.legs.map((leg: { foot: string }) => root.getObjectByName(leg.foot)!) as THREE.Object3D[]
  const sole = (i: number) => feet[i]!.localToWorld(new THREE.Vector3(0, -.15, 0))
  const floor = Math.min(...feet.map((_, i) => sole(i).y))
  const ground = (p: THREE.Vector3) => ({ point: new THREE.Vector3(p.x, floor, p.z), normal: new THREE.Vector3(0, 1, 0) })
  const motion = new ModelMotion(root)
  motion.advance(root.position, 1 / 60, ground)
  return { root, body, motion, sole, ground, floor }
}

describe('Foundry surveyor quadruped gait', () => {
  it('steps promptly on start and settles its feet and chassis after braking', async () => {
    const { root, body, motion, sole, ground, floor } = await surveyor()
    const initial = [0, 1, 2, 3].map(sole)
    const bodyRest = body.quaternion.clone()
    const startZ = root.position.z
    let firstLift = Infinity, maxTilt = 0
    let settled: THREE.Vector3[] | null = null
    for (let frame = 0; frame < 420; frame++) {
      const speed = frame < 60 ? 4.55 * Math.min(1, (frame + 1) / 15) :
        frame < 90 ? 4.55 * (90 - frame) / 30 : 0
      root.position.z -= speed / 60
      motion.advance(root.position, 1 / 60, ground)
      if (firstLift === Infinity && [0, 1, 2, 3].some(i => sole(i).y > floor + .04)) firstLift = frame
      maxTilt = Math.max(maxTilt, body.quaternion.angleTo(bodyRest))
      if (frame === 360) settled = [0, 1, 2, 3].map(sole)
    }
    expect(firstLift).toBeLessThan(12)
    expect(maxTilt).toBeLessThan(.06)
    expect(body.quaternion.angleTo(bodyRest)).toBeLessThan(.01)
    for (let i = 0; i < 4; i++) {
      const expected = initial[i]!.clone()
      expected.z += root.position.z - startZ
      expect(sole(i).distanceTo(expected)).toBeLessThan(.16)
      expect(sole(i).distanceTo(settled![i]!)).toBeLessThan(.015)
    }
  })

  it.each([30, 60, 120])('limits each local joint and chassis speed at %s Hz', async hz => {
    const { root, body, motion, ground } = await surveyor()
    const config = body.userData.rennQuadrupedGait
    const nodes = [body, ...config.legs.flatMap((leg: { hip: string; knee: string; foot: string }) =>
      [leg.hip, leg.knee, leg.foot].map(name => root.getObjectByName(name)!))] as THREE.Object3D[]
    let previous = nodes.map(node => node.quaternion.clone())
    let position = body.position.clone()
    let maxRate = 0
    for (let frame = 0; frame < hz * 3; frame++) {
      if (frame < hz * 2) root.position.z -= 4.55 / hz
      if (frame >= hz && frame < hz * 2) root.rotation.y += .8 / hz
      motion.advance(root.position, 1 / hz, ground)
      nodes.forEach((node, i) => {
        const rate = node.quaternion.angleTo(previous[i]!) * hz
        maxRate = Math.max(maxRate, rate)
        // Quaternion angle measurement loses precision close to zero.
        expect(rate).toBeLessThanOrEqual(config.maxNodeAngularSpeed + 1e-3)
      })
      expect(body.position.distanceTo(position) * hz).toBeLessThanOrEqual(config.maxBodyLinearSpeed + 1e-5)
      previous = nodes.map(node => node.quaternion.clone())
      position = body.position.clone()
    }
    expect(maxRate).toBeGreaterThan(config.maxNodeAngularSpeed * .9)
  })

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
        root.position.z -= 4.5 / 60
        motion.advance(root.position, 1 / 60, ground)
        highest = Math.max(highest, ...[0, 1, 2, 3].map(i => sole(i).y))
      }
      expect(highest).toBeGreaterThan(.6)
    } finally { physics.dispose() }
  })

  it('solves a four-beat walk with planted contacts before rate limiting', async () => {
    const { root, motion, sole, ground, floor } = await surveyor(true)
    let previous = [0, 1, 2, 3].map(sole)
    const lifts = [0, 0, 0, 0], order: number[] = []
    let maxSlide = 0, maxLift = 0
    for (let frame = 0; frame < 360; frame++) {
      root.position.z -= 4.55 / 60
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

  it('does not spend the joint speed allowance again on display reprojection', async () => {
    const { root, body, motion, ground } = await surveyor()
    const config = body.userData.rennQuadrupedGait
    const nodes = config.legs.flatMap((leg: { hip: string; knee: string; foot: string }) =>
      [leg.hip, leg.knee, leg.foot].map(name => root.getObjectByName(name)!)) as THREE.Object3D[]
    const before = nodes.map(node => node.quaternion.clone())
    root.position.z -= 4.55 / 60
    motion.advance(root.position, 1 / 60, ground)
    root.position.z -= .02
    for (let render = 0; render < 5; render++) {
      motion.refreshFootPlant()
      nodes.forEach((node, i) => {
        expect(node.quaternion.angleTo(before[i]!)).toBeLessThanOrEqual(config.maxNodeAngularSpeed / 60 + 1e-6)
      })
    }
  })

  it('reprojects planted contacts after display interpolation', async () => {
    const { root, motion, sole, ground } = await surveyor(true)
    for (let frame = 0; frame < 40; frame++) {
      root.position.z -= 4.55 / 60
      motion.advance(root.position, 1 / 60, ground)
    }
    const before = [0, 1, 2, 3].map(sole)
    root.position.z -= .02
    motion.refreshFootPlant()
    const after = [0, 1, 2, 3].map(sole)
    expect(Math.min(...before.map((p, i) => p.distanceTo(after[i]!)))).toBeLessThan(.01)
  })
  it('keeps stance contacts stable and settles promptly after a turning stop', async () => {
    const { root, motion, sole, ground, floor } = await surveyor()
    const plant = (motion as unknown as { footPlant: { legs: { swing: unknown }[] } }).footPlant
    let previous = [0, 1, 2, 3].map(sole)
    let wasSwing = plant.legs.map(l => !!l.swing)
    let maxSlide = 0, slideSum = 0, maxAirAfterStop = 0
    for (let frame = 0; frame < 360; frame++) {
      const t = frame / 60
      const speed = t < 1 ? 4.55 * t : t < 2 ? 4.55 : t < 3 ? 4.55 * (3 - t) : 0
      const turn = t < .5 ? 0 : t < 1.5 ? .8 * (t - .5) : t < 2 ? .8 : t < 3 ? .8 * (3 - t) : 0
      root.rotation.y += turn / 60
      root.position.x -= Math.sin(root.rotation.y) * speed / 60
      root.position.z -= Math.cos(root.rotation.y) * speed / 60
      motion.advance(root.position, 1 / 60, ground)
      const now = [0, 1, 2, 3].map(sole)
      const swinging = plant.legs.map(l => !!l.swing)
      for (let i = 0; i < 4; i++) {
        if (!swinging[i] && !wasSwing[i]) {
          const slide = now[i]!.distanceTo(previous[i]!)
          maxSlide = Math.max(maxSlide, slide)
          slideSum += slide
        }
        if (t > 4.8) maxAirAfterStop = Math.max(maxAirAfterStop, Math.abs(now[i]!.y - floor))
      }
      previous = now
      wasSwing = swinging
    }
    expect(maxSlide).toBeLessThan(.12)
    expect(slideSum).toBeLessThan(2.3)
    expect(maxAirAfterStop).toBeLessThan(.025)
  })

})
