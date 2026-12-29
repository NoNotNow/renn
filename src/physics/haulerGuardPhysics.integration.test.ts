import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildEntityMesh } from '@/loader/createPrimitive'
import type { DisposableAssetResolver } from '@/loader/assetResolverImpl'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { Entity, RennWorld } from '@/types/world'
import type { RawInput } from '@/types/transformer'
import { createPhysicsWorld } from './rapierPhysics'

const folder = 'public/exampleWorlds/self_hunt_rebuild'
const guardId = 'nocturne_district_00147'

const resolver: DisposableAssetResolver = {
  resolve: () => null,
  loadTexture: async () => null,
  loadVideoTexture: async () => null,
  isVideoAsset: () => false,
  loadModel: async (_id, loader) => loader.parseAsync(
    new Uint8Array(readFileSync(`${folder}/assets/robot-hauler-guard.glb`)).buffer, '',
  ),
  cacheTexture: () => {},
  dispose: () => {},
}

async function buildMesh(entity: Entity) {
  return buildEntityMesh(
    entity.shape, undefined, entity.position ?? [0, 0, 0], entity.rotation ?? [0, 0, 0],
    entity.scale ?? [1, 1, 1], resolver, entity.model,
    entity.modelPosition, entity.modelRotation, entity.modelScale,
  )
}

function keys(held: Partial<RawInput['keys']>): RawInput {
  return {
    keys: {
      w: false, a: false, s: false, d: false, space: false, shift: false,
      arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false,
      ...held,
    },
    wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
  }
}

interface SimulateOptions {
  inputs: RawInput[]
  frames: number
  /** Static box the guard must not drive through. */
  wall?: Entity
  /** Copy of the coupe placed near the guard so the wake stage latches on it. */
  car?: Entity
  /** Whether the guard is the active avatar (manual keys) or drives itself. */
  controlled?: boolean
}

interface Sample {
  position: THREE.Vector3
  yaw: number
  armSocket: THREE.Vector3
  grabbed: string | undefined
}

/** Guard on flat ground with the shipped transformer chain, stepped at 60 Hz. */
async function simulate(options: SimulateOptions): Promise<Sample[]> {
  const world: RennWorld = JSON.parse(readFileSync(`${folder}/world.json`, 'utf8'))
  const guard = world.entities.find(entity => entity.id === guardId)!
  guard.position = [0, 4.07, 0]
  guard.rotation = [0, 0, 0]
  const floor: Entity = {
    id: 'floor', bodyType: 'static', position: [0, -0.5, 0],
    shape: { type: 'box', width: 600, height: 1, depth: 600 },
  }
  world.entities = [guard, floor]
  if (options.wall) world.entities.push(options.wall)
  if (options.car) world.entities.push(options.car)
  const loaded = await Promise.all(
    world.entities.map(async entity => ({ entity, mesh: await buildMesh(entity) })),
  )
  const physics = await createPhysicsWorld(world, loaded)
  const registry = RenderItemRegistry.create(
    loaded,
    physics,
    () => options.inputs[Math.min(stepIndex, options.inputs.length - 1)],
    { current: options.controlled === false ? (options.car?.id ?? null) : guardId },
    world.transformers,
  )
  let stepIndex = 0
  const samples: Sample[] = []
  try {
    await new Promise(resolve => setTimeout(resolve, 0))
    const item = registry.get(guardId)!
    expect(item.modelMotion).toBeTruthy()
    expect(item.transformerChain).toBeTruthy()
    const socket = item.mesh.getObjectByName('GrabSocket')!
    for (stepIndex = 0; stepIndex < options.frames; stepIndex++) {
      registry.executeTransformers(1 / 60, undefined, stepIndex)
      physics.step(1 / 60)
      registry.syncFromPhysics(1 / 60)
      samples.push({
        position: item.mesh.position.clone(),
        yaw: new THREE.Euler().setFromQuaternion(item.mesh.quaternion, 'YXZ').y,
        armSocket: socket.getWorldPosition(new THREE.Vector3()),
        grabbed: physics.getGrabbedEntityId(guardId),
      })
    }
    return samples
  } finally {
    registry.clear()
    physics.dispose()
  }
}

describe('Foundry tracked hauler guard physics', () => {
  it('rests on its wheels and drives forward, three times faster with shift', async () => {
    const idle = await simulate({ inputs: [keys({})], frames: 40 })
    // The 0.25-scale suspension holds the chassis 4.07 m up on its wheels.
    expect(idle.at(-1)!.position.y).toBeGreaterThan(4)
    expect(idle.at(-1)!.position.y).toBeLessThan(4.15)

    const walk = await simulate({ inputs: [keys({ w: true })], frames: 120 })
    const walkTravel = -walk.at(-1)!.position.z
    expect(walkTravel).toBeGreaterThan(3)

    const boosted = await simulate({ inputs: [keys({ w: true, shift: true })], frames: 120 })
    const boostTravel = -boosted.at(-1)!.position.z
    expect(boostTravel).toBeGreaterThan(walkTravel * 1.8)
    expect(boostTravel).toBeLessThan(walkTravel * 3.6)
  })

  it('steers with a and d now that the wheels do the turning', async () => {
    const left = await simulate({ inputs: [keys({ w: true, a: true })], frames: 60 })
    const right = await simulate({ inputs: [keys({ w: true, d: true })], frames: 60 })
    const leftYaw = left.at(-1)!.yaw - left[0].yaw
    const rightYaw = right.at(-1)!.yaw - right[0].yaw
    expect(leftYaw).toBeGreaterThan(0.1)
    expect(rightYaw).toBeLessThan(-0.1)
  })

  it('is stopped by a wall it drives into instead of passing through it', async () => {
    const wall: Entity = {
      id: 'wall', bodyType: 'static', position: [0, 6, -22],
      shape: { type: 'box', width: 40, height: 22, depth: 2 },
    }
    const samples = await simulate({ inputs: [keys({ w: true, shift: true })], wall, frames: 240 })
    const deepest = Math.min(...samples.map(sample => sample.position.z))
    // Wall face at z = -21. The boom leads the chassis, so the guard stops early, and it
    // never reaches the wall at all.
    expect(deepest).toBeGreaterThan(-21.4)
    expect(deepest).toBeGreaterThan(-14.5)
    expect(deepest).toBeLessThan(-10)
  })

  it('confines the arm: a wall only the boom reaches stops the guard too', async () => {
    // Wall face at z = -12.1. A chassis-only guard would stop at -8.5 (face + 3.6 half depth).
    const wall: Entity = {
      id: 'armWall', bodyType: 'static', position: [0, 6, -12.6],
      shape: { type: 'box', width: 12, height: 22, depth: 1 },
    }
    const samples = await simulate({ inputs: [keys({ w: true })], wall, frames: 180 })
    const deepest = Math.min(...samples.map(sample => sample.position.z))
    expect(deepest).toBeGreaterThan(-12.2)
    expect(deepest).toBeGreaterThan(-7.5)
    expect(deepest).toBeLessThan(-2)
  })

  it('keeps the arm collider on the animated boom while it swings', async () => {
    const samples = await simulate({ inputs: [keys({ arrowLeft: true, arrowUp: true })], frames: 60 })
    const first = samples[0].armSocket
    const last = samples.at(-1)!.armSocket
    expect(last.distanceTo(first)).toBeGreaterThan(0.3)
  })

  it('patrols its waypoints on its own once the wake stage sees a body nearby', async () => {
    // The wake stage latches on the coupe; hidden below the floor it never shows up in the
    // detection raycast, so the guard falls through to its patrol loop.
    const car: Entity = {
      id: 'plaza-coupe', bodyType: 'static', position: [0, -5, 0],
      shape: { type: 'box', width: 1.9, height: 0.8, depth: 3.9 },
    }
    const samples = await simulate({ inputs: [keys({})], car, controlled: false, frames: 420 })
    const first = samples[0].position
    const last = samples.at(-1)!.position
    expect(last.distanceTo(first)).toBeGreaterThan(6)
    expect(last.x - first.x).toBeGreaterThan(4)
  })

  it('still reaches and grabs the car as a dynamic body', async () => {
    const car: Entity = {
      id: 'plaza-coupe', bodyType: 'dynamic', position: [0, 0.86, -13],
      shape: { type: 'box', width: 1.9, height: 0.8, depth: 3.9 },
    }
    const samples = await simulate({ inputs: [keys({})], car, controlled: false, frames: 600 })
    expect(samples.some(sample => sample.grabbed === 'plaza-coupe')).toBe(true)
  })
})
