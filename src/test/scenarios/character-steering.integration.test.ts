import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { createTransformerChain } from '@/transformers/transformerRegistry'
import type { EntityWorldPoseGetter, RawInput } from '@/types/transformer'
import type { RennWorld } from '@/types/world'

beforeAll(async () => { await initRapier() })

describe('explorer steering through physics rotations', () => {
  it('accelerates, walks with Shift, and coasts to a stop', () => {
    const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld
    const controls = world.transformers!['explorer-input']!
    expect(controls.inputMapping?.keyboard?.shift).toBe('walk')
    const config = world.transformers!['explorer-walking']!
    const transform = new Function(`${config.code}; return transform`)() as (
      input: object, dt: number, params: object, state: object, api: object,
    ) => { setPose?: { position: number[] } }
    const state = {}
    const input = {
      isControlled: true, actions: { forward: 1, walk: 0 },
      position: [0, 0, 0], quaternion: [0, 0, 0, 1],
    }
    const dt = 1 / 60
    const step = () => transform(input, dt, config.params!, state, {}).setPose?.position
    const first = step()!
    expect(-first[2] / dt).toBeCloseTo(11.76 * dt)
    for (let i = 0; i < 80; i++) step()
    expect(-step()![2] / dt).toBeCloseTo(12)
    input.actions.walk = 1
    for (let i = 0; i < 40; i++) step()
    expect(-step()![2] / dt).toBeCloseTo(3)
    input.actions.walk = 0
    input.actions.forward = 0
    const coast = step()!
    expect(-coast[2] / dt).toBeCloseTo(3 - 18 * dt)
    for (let i = 0; i < 20; i++) step()
    expect(step()).toBeUndefined()
    input.actions.forward = 1
    expect(-step()![2] / dt).toBeCloseTo(11.76 * dt)
  })

  it('brakes over a short distance after releasing a full-speed run', () => {
    const world = JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld
    const config = world.transformers!['explorer-walking']!
    const transform = new Function(`${config.code}; return transform`)() as (
      input: object, dt: number, params: object, state: object, api: object,
    ) => { setPose?: { position: number[] } }
    const state = {}
    const input = {
      isControlled: true, actions: { forward: 1 }, position: [0, 0, 0], quaternion: [0, 0, 0, 1],
    }
    const step = () => transform(input, 1 / 60, config.params!, state, {}).setPose?.position
    for (let i = 0; i < 80; i++) step()
    input.actions.forward = 0
    let distance = 0, previousSpeed = 12, frames = 0
    for (; frames < 60; frames++) {
      const pose = step()
      if (!pose) break
      const speed = -pose[2] * 60
      expect(speed).toBeLessThan(previousSpeed)
      previousSpeed = speed
      distance -= pose[2]
    }
    expect(frames / 60).toBeCloseTo(12 / 18, 1)
    expect(distance).toBeGreaterThan(3.8)
    expect(distance).toBeLessThan(4.1)
  })

  it('turns repeatedly in both directions and follows an external pose reset', async () => {
    const source = JSON.parse(readFileSync(
      'public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8',
    )) as RennWorld
    const authored = source.entities.find((e) => e.id === 'explorer-player')!
    const entity = {
      ...authored, position: [0, 0, 0] as [number, number, number],
      characterController: { ...authored.characterController, gravityScale: 0 },
    }
    const world: RennWorld = {
      version: '1.0', world: { gravity: [0, 0, 0] },
      entities: [entity], transformers: source.transformers,
    }
    const loaded = [{ entity, mesh: new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()) }]
    const controlled = { current: entity.id as string | null }
    const raw: RawInput = {
      keys: { w: true, a: false, s: false, d: false, space: false, shift: false,
        arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false },
      wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
      lookYaw: 0,
    }
    const getter = () => raw
    const pw = await createPhysicsWorld(world, loaded)
    const registry = RenderItemRegistry.create(loaded, pw, getter, controlled, world.transformers)
    const configs = entity.transformers!.map((id) => world.transformers![id]!)
    const chain = await createTransformerChain(configs, getter, entity,
      (id) => (registry as unknown as { getEntityWorldPoseForTransformers: EntityWorldPoseGetter })
        .getEntityWorldPoseForTransformers(id), controlled)
    registry.get(entity.id)!.transformerChain = chain!
    registry.markTransformerSetDirty()
    const body = pw.getBody(entity.id)!
    const dt = 1 / 60
    // Prime the Rapier query index before the first character movement.
    pw.step(dt)
    registry.syncFromPhysics(dt)
    const turnRate = (world.transformers!['explorer-walking']!.params!.turnRate as number)
    let heading = authored.rotation![1]
    let maxHeadingError = 0
    let maxPositionError = 0
    let expectedX = 0, expectedZ = 0, expectedSpeed = 0
    try {
      for (let i = 0; i < 960; i++) {
        if (i === 720) {
          // Teleport and rotate externally, then verify the next step uses the new pose.
          pw.setPosition(entity.id, 12, 0, -7)
          pw.setRotation(entity.id, [0, -2.2, 0])
          heading = -2.2
          expectedX = 12
          expectedZ = -7
        }
        const phase = Math.floor(i / 240)
        raw.keys.a = phase === 0 || phase === 3
        raw.keys.d = phase === 1
        raw.keys.shift = phase === 1 || phase === 3
        raw.lookYaw = phase === 2 ? -4 : phase === 3 ? 1 : 0
        heading += ((raw.keys.a ? 1 : raw.keys.d ? -1 : 0) * turnRate + raw.lookYaw) * dt
        const params = world.transformers!['explorer-walking']!.params!
        const target = (raw.keys.shift ? params.walkSpeed : params.runSpeed) as number
        const rate = target < expectedSpeed ? 20 : raw.keys.shift ? 12 : 11.76
        expectedSpeed += Math.max(-rate * dt, Math.min(rate * dt, target - expectedSpeed))
        expectedX -= Math.sin(heading) * expectedSpeed * dt
        expectedZ -= Math.cos(heading) * expectedSpeed * dt
        registry.executeTransformers(dt)
        pw.step(dt)
        registry.syncFromPhysics(dt)
        const q = body.rotation()
        const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w))
        const actual = Math.atan2(-forward.x, -forward.z)
        const error = Math.abs(Math.atan2(Math.sin(actual - heading), Math.cos(actual - heading)))
        maxHeadingError = Math.max(maxHeadingError, error)
        const p = body.translation()
        maxPositionError = Math.max(maxPositionError, Math.hypot(p.x - expectedX, p.z - expectedZ))
      }
      expect(maxHeadingError).toBeLessThan(0.00002)
      expect(maxPositionError).toBeLessThan(0.0001)
      console.info('Physics steering sweep', { steps: 960, maxHeadingError, maxPositionError })
    } finally {
      pw.dispose()
      loaded[0]!.mesh.geometry.dispose()
      ;(loaded[0]!.mesh.material as THREE.Material).dispose()
    }
  })
})
