import { resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { createPhysicsWorld, initRapier } from '@/physics/rapierPhysics'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { createTransformerChain } from '@/transformers/transformerRegistry'
import type { EntityWorldPoseGetter, RawInput } from '@/types/transformer'
import type { RennWorld } from '@/types/world'
import { getValidationErrors } from '@/schema/validate'
import { createMockTransformInput } from '@/test/helpers/transformer'
import { clearActionRecord } from '@/types/transformer'

beforeAll(async () => { await initRapier() })

describe('explorer steering through physics rotations', () => {
  it('loads the shipped world without dropping vertical motion settings', () => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
    expect(getValidationErrors(world)).toEqual([])
    expect(world.entities.find(e => e.id === 'explorer-player')?.characterController?.verticalMotion?.climbHeight).toBe(0.85)
    expect(world.entities.find(e => e.id === 'explorer-player')?.characterController?.verticalMotion?.automaticClimb).toBe(true)
  })

  it('strafes without turning, limits diagonal speed, and brakes on reversal', () => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
    const controls = world.transformers!['explorer-input']!.inputMapping!.keyboard!
    expect(controls.arrowLeft).toBe('strafe_left')
    expect(controls.arrowRight).toBe('strafe_right')
    expect(controls.arrowUp).toBe('jump')
    expect(controls.arrowDown).toBe('crouch')
    const config = world.transformers!['explorer-fast-walking']!
    const transform = new Function(`${config.code}; return transform`)() as (
      input: object, dt: number, params: object, state: object, api: object,
    ) => { setPose?: { position: number[]; rotation: number[] } }
    const input = { isControlled: true, actions: { strafe_right: 1, strafe_left: 0, forward: 0 },
      position: [0, 0, 0], quaternion: [0, 0, 0, 1] }
    const state = {}
    const dt = 1 / 60
    const step = () => transform(input, dt, config.params!, state, {}).setPose
    const first = step()!
    expect(first.position[0] / dt).toBeCloseTo(3.6 * dt)
    expect(first.position[2]).toBeCloseTo(0)
    expect(first.rotation[1]).toBe(0)
    for (let i = 0; i < 240; i++) step()
    expect(step()!.position[0] / dt).toBeCloseTo(3.78)
    input.actions.forward = 1
    for (let i = 0; i < 240; i++) step()
    const diagonal = step()!
    expect(diagonal.position[0] / dt).toBeCloseTo(3.78 / Math.sqrt(2))
    expect(-diagonal.position[2] / dt).toBeCloseTo(7.56 / Math.sqrt(2))
    input.actions.forward = 0
    input.actions.strafe_right = 0
    input.actions.strafe_left = 1
    const reversing = step()!
    expect(Math.hypot(reversing.position[0], reversing.position[2]) / dt)
      .toBeLessThan(Math.hypot(3.78, 7.56) / Math.sqrt(2))
    for (let i = 0; i < 300; i++) step()
    expect(step()!.position[0] / dt).toBeCloseTo(-3.78)
  })

  it.each([['w', 's', 1], ['s', 'w', -1]] as const)(
    'prioritizes %s then %s while both keys are held', async (firstKey, secondKey, sign) => {
      const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
      const raw: RawInput = {
        keys: { w: false, s: false, a: false, d: false, space: false, shift: false,
          arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false },
        wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 }, lookYaw: 0,
      }
      const configs = [world.transformers!['explorer-input']!, world.transformers!['explorer-fast-walking']!]
      const chain = (await createTransformerChain(configs, () => raw))!
      const input = createMockTransformInput({ isControlled: true, quaternion: [0, 0, 0, 1] })
      const dt = 1 / 60
      const speed = () => {
        clearActionRecord(input.actions)
        const pose = chain.execute(input, dt).setPose
        return pose ? -pose.position[2] / dt : 0
      }
      raw.keys[firstKey] = true
      for (let frame = 0; frame < 180; frame++) speed()
      const before = speed() * sign
      raw.keys[secondKey] = true
      const first = speed() * sign
      expect(first).toBeLessThan(before - 0.1)
      let crossed = false
      for (let frame = 0; frame < 12; frame++) {
        if (speed() * sign < -0.02) { crossed = true; break }
      }
      expect(crossed).toBe(true)
      // Releasing the newer key restores the key that is still held.
      raw.keys[secondKey] = false
      const returning = speed() * sign
      expect(returning).toBeGreaterThan(-7.56)
      let resumed = false
      for (let frame = 0; frame < 12; frame++) {
        if (speed() * sign > 0.02) { resumed = true; break }
      }
      expect(resumed).toBe(true)
      for (let frame = 0; frame < 180; frame++) speed()
      expect(speed() * sign).toBeCloseTo(7.56)
    },
  )

  it('changes direction immediately without waiting at rest', () => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
    const config = world.transformers!['explorer-fast-walking']!
    const transform = new Function(`${config.code}; return transform`)() as (
      input: object, dt: number, params: object, state: object, api: object,
    ) => { setPose?: { position: number[] } }
    const input = { isControlled: true, actions: { forward: 1, backward: 0 },
      position: [0, 0, 0], quaternion: [0, 0, 0, 1] }
    const state = {}, dt = 1 / 60
    const speed = () => -(transform(input, dt, config.params!, state, {}).setPose?.position[2] ?? 0) / dt
    for (let frame = 0; frame < 180; frame++) speed()
    const before = speed()
    input.actions.forward = 0
    input.actions.backward = 1
    const first = speed()
    expect(first).toBeLessThan(before - 0.1)
    let previous = first, crossed = false
    for (let frame = 0; frame < 12; frame++) {
      const current = speed()
      expect(current).toBeLessThanOrEqual(previous + 1e-6)
      if (current < -0.02) { crossed = true; break }
      previous = current
    }
    expect(crossed).toBe(true)
  })

  it('starts steering sideways before forward motion has stopped', () => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
    const config = world.transformers!['explorer-fast-walking']!
    const transform = new Function(`${config.code}; return transform`)() as (
      input: object, dt: number, params: object, state: object, api: object,
    ) => { setPose?: { position: number[] } }
    const input = { isControlled: true, actions: { forward: 1, strafe_right: 0 },
      position: [0, 0, 0], quaternion: [0, 0, 0, 1] }
    const state = {}, dt = 1 / 60
    const step = () => transform(input, dt, config.params!, state, {}).setPose!.position
    for (let frame = 0; frame < 180; frame++) step()
    input.actions.forward = 0
    input.actions.strafe_right = 1
    const first = step()
    expect(first[0]! / dt).toBeGreaterThan(0.005)
    expect(-first[2]! / dt).toBeGreaterThan(4)
  })

  it('eases acceleration and braking without abrupt changes in acceleration', () => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
    const config = world.transformers!['explorer-fast-walking']!
    const transform = new Function(`${config.code}; return transform`)() as (
      input: object, dt: number, params: object, state: object, api: object,
    ) => { setPose?: { position: number[] } }
    const input = { isControlled: true, actions: { forward: 1 }, position: [0, 0, 0], quaternion: [0, 0, 0, 1] }
    const state = {}
    const dt = 1 / 60
    let previous = 0, previousAcceleration = 0, maximumJerk = 0, maximumSpeed = 0
    for (let frame = 0; frame < 360; frame++) {
      input.actions.forward = frame < 180 ? 1 : 0
      const pose = transform(input, dt, config.params!, state, {}).setPose
      const speed = pose ? -pose.position[2]! / dt : 0
      const acceleration = (speed - previous) / dt
      // The first input frame responds immediately. Measure the ramp after it.
      if (frame > 0) maximumJerk = Math.max(maximumJerk, Math.abs(acceleration - previousAcceleration) / dt)
      maximumSpeed = Math.max(maximumSpeed, speed)
      previous = speed
      previousAcceleration = acceleration
    }
    expect(maximumSpeed).toBeCloseTo(7.56, 2)
    expect(previous).toBeLessThan(0.001)
    expect(maximumJerk).toBeLessThan(100)
  })

  it.each([30, 60, 120])('responds immediately to a short tap at %s Hz', hz => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
    const config = world.transformers!['explorer-fast-walking']!
    const transform = new Function(`${config.code}; return transform`)() as (
      input: object, dt: number, params: object, state: object, api: object,
    ) => { setPose?: { position: number[] } }
    for (const actions of [{ forward: 1 }, { strafe_right: 1 }]) {
      const state = {}
      const input: { isControlled: boolean; actions: { forward?: number; strafe_right?: number };
        position: number[]; quaternion: number[] } = {
        isControlled: true, actions, position: [0, 0, 0], quaternion: [0, 0, 0, 1],
      }
      const first = transform(input, 1 / hz, config.params!, state, {}).setPose!.position
      expect(Math.hypot(first[0]!, first[2]!) * hz).toBeGreaterThan(3.5 / hz)
      input.actions = {}
      let distance = Math.hypot(first[0]!, first[2]!)
      for (let frame = 0; frame < hz * 2; frame++) {
        const pose = transform(input, 1 / hz, config.params!, state, {}).setPose
        if (pose) distance += Math.hypot(pose.position[0]!, pose.position[2]!)
      }
      expect(distance).toBeLessThan(2.5 / hz)
    }
  })

  it('publishes jump and crouch even while standing still', () => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
    const config = world.transformers!['explorer-fast-walking']!
    const transform = new Function(`${config.code}; return transform`)() as (
      input: object, dt: number, params: object, state: object, api: object,
    ) => { characterMotion?: { jump: boolean; crouch: boolean }; setPose?: unknown }
    const input = { isControlled: true, actions: { jump: 1, crouch: 0 }, position: [0, 0, 0] }
    const state = {}
    expect(transform(input, 1 / 60, config.params!, state, {})).toEqual({ characterMotion: { jump: true, crouch: false } })
    input.actions.jump = 0
    input.actions.crouch = 1
    expect(transform(input, 1 / 60, config.params!, state, {})).toEqual({ characterMotion: { jump: false, crouch: true } })
  })

  it('accelerates, walks with Shift, and coasts to a stop', () => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
    const controls = world.transformers!['explorer-input']!
    expect(controls.inputMapping?.keyboard?.shift).toBe('walk')
    const config = world.transformers!['explorer-fast-walking']!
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
    expect(-first[2] / dt).toBeCloseTo(7.2 * dt)
    for (let i = 0; i < 240; i++) step()
    expect(-step()![2] / dt).toBeCloseTo(7.56)
    input.actions.walk = 1
    for (let i = 0; i < 120; i++) step()
    expect(-step()![2] / dt).toBeCloseTo(1.8)
    input.actions.walk = 0
    input.actions.forward = 0
    const coast = step()!
    expect(-coast[2] / dt).toBeLessThan(1.8)
    expect(-coast[2] / dt).toBeGreaterThan(1.7)
    for (let i = 0; i < 180; i++) step()
    expect(step()).toBeUndefined()
    input.actions.forward = 1
    expect(-step()![2] / dt).toBeCloseTo(7.2 * dt)
  })

  it('brakes over a short distance after releasing a full-speed run', () => {
    const world = resolveGlobalCharacters(JSON.parse(readFileSync('public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8')) as RennWorld)
    const config = world.transformers!['explorer-fast-walking']!
    const transform = new Function(`${config.code}; return transform`)() as (
      input: object, dt: number, params: object, state: object, api: object,
    ) => { setPose?: { position: number[] } }
    const state = {}
    const input = {
      isControlled: true, actions: { forward: 1 }, position: [0, 0, 0], quaternion: [0, 0, 0, 1],
    }
    const step = () => transform(input, 1 / 60, config.params!, state, {}).setPose?.position
    for (let i = 0; i < 240; i++) step()
    input.actions.forward = 0
    let distance = 0, previousSpeed = 7.56, frames = 0
    for (; frames < 180; frames++) {
      const pose = step()
      if (!pose) break
      const speed = -pose[2] * 60
      expect(speed).toBeLessThan(previousSpeed)
      previousSpeed = speed
      distance -= pose[2]
    }
    expect(frames / 60).toBeLessThan(1.5)
    expect(distance).toBeGreaterThan(2.3)
    expect(distance).toBeLessThan(3.0)
  })

  it('turns repeatedly in both directions and follows an external pose reset', async () => {
    const source = resolveGlobalCharacters(JSON.parse(readFileSync(
      'public/exampleWorlds/self_hunt_rebuild/world.json', 'utf8',
    )) as RennWorld)
    const authored = source.entities.find((e) => e.id === 'explorer-player')!
    const entity = {
      ...authored, position: [0, 1, 0] as [number, number, number],
    }
    const floor = { id: 'floor', bodyType: 'static' as const, position: [0, -0.5, 0] as [number, number, number],
      shape: { type: 'box' as const, width: 200, height: 1, depth: 200 } }
    const world: RennWorld = {
      version: '1.0', world: { gravity: [0, -9.81, 0] },
      entities: [entity, floor], transformers: source.transformers,
    }
    const loaded = world.entities.map(entity => ({ entity, mesh: new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()) }))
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
    for (let i = 0; i < 10; i++) pw.step(dt)
    expect(pw.isCharacterGrounded(entity.id)).toBe(true)
    registry.syncFromPhysics(dt)
    const turnRate = (world.transformers!['explorer-fast-walking']!.params!.turnRate as number)
    let heading = authored.rotation![1]
    let maxHeadingError = 0
    let maxPositionError = 0
    let expectedX = 0, expectedZ = 0
    const config = world.transformers!['explorer-fast-walking']!
    const oracle = new Function(`${config.code}; return transform`)() as (
      input: object, dt: number, params: object, state: object, api: object,
    ) => { setPose?: { position: number[] } }
    const oracleState = {}
    try {
      for (let i = 0; i < 960; i++) {
        if (i === 720) {
          // Teleport and rotate externally, then verify the next step uses the new pose.
          pw.setPosition(entity.id, 12, body.translation().y, -7)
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
        const before = body.translation()
        const commanded = oracle({ isControlled: true,
          actions: { forward: 1, walk: Number(raw.keys.shift), turn_left: Number(raw.keys.a),
            turn_right: Number(raw.keys.d), look_yaw: raw.lookYaw },
          position: [before.x, 0, before.z],
          quaternion: [0, Math.sin(heading / 2), 0, Math.cos(heading / 2)],
        }, dt, config.params!, oracleState, {}).setPose!.position
        expectedX = commanded[0]!
        expectedZ = commanded[2]!
        heading += ((raw.keys.a ? 1 : raw.keys.d ? -1 : 0) * turnRate + raw.lookYaw) * dt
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
      // The grounded controller may correct small floor penetrations during a step.
      expect(maxPositionError).toBeLessThan(0.02)
      console.info('Physics steering sweep', { steps: 960, maxHeadingError, maxPositionError })
    } finally {
      pw.dispose()
      loaded[0]!.mesh.geometry.dispose()
      ;(loaded[0]!.mesh.material as THREE.Material).dispose()
    }
  })
})
