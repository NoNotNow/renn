import { describe, expect, test } from 'vitest'
import { configureTransformerScheduling, createTransformer } from './transformerRegistry'
import { InputTransformer } from './presets/inputTransformer'
import { CarTransformer2 } from './presets/car2Transformer'
import { PersonTransformer } from './presets/personTransformer'
import { TargetPoseInputTransformer } from './presets/targetPoseInputTransformer'
import { KinematicMovementTransformer } from './presets/kinematicMovementTransformer'
import { WandererTransformer } from './presets/wandererTransformer'
import { FollowTransformer } from './presets/followTransformer'
import { createMockTransformInput } from '@/test/helpers/transformer'
import type { RawInput, TransformerConfig } from '@/types/transformer'
import type { Vec3, Rotation } from '@/types/world'
import { CHARACTER_PRESET } from '@/input/inputPresets'

describe('Transformer Registry', () => {
  test('creates InputTransformer with given priority, mapping and enabled flag', async () => {
    const rawInput = {
      keys: { w: true, a: false, s: false, d: false, space: false, shift: false, arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false },
      wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
    }

    const config: TransformerConfig = {
      type: 'input',
      priority: 5,
      enabled: false,
      inputMapping: CHARACTER_PRESET,
    }

    const transformer = await createTransformer(config, (): RawInput => rawInput)

    expect(transformer).toBeInstanceOf(InputTransformer)
    expect(transformer.type).toBe('input')
    expect(transformer.priority).toBe(5)
    expect(transformer.enabled).toBe(false)
  })

  test('creates CarTransformer2 from config', async () => {
    const config: TransformerConfig = {
      type: 'car2',
      priority: 1,
      params: { power: 500, lateralGrip: 100 },
    }

    const transformer = await createTransformer(config)

    expect(transformer).toBeInstanceOf(CarTransformer2)
    expect(transformer.type).toBe('car2')
    const input = createMockTransformInput({
      actions: { throttle: 1.0 },
      velocity: [0, 0, 0],
      rotation: [0, 0, 0],
      environment: { isTouchingObject: true },
    })
    const output = transformer.transform(input, 0.016)
    expect(output.impulse).toBeDefined()
  })

  test('creates PersonTransformer from config', async () => {
    const config: TransformerConfig = {
      type: 'person',
      priority: 10,
      params: { walkForce: 150, maxWalkSpeed: 3 },
    }

    const transformer = await createTransformer(config)

    expect(transformer).toBeInstanceOf(PersonTransformer)
    expect(transformer.type).toBe('person')
    const input = createMockTransformInput({
      actions: { forward: 1.0 },
      velocity: [0, 0, 0],
      rotation: [0, 0, 0],
      environment: { isTouchingObject: true },
    })
    const output = transformer.transform(input, 0.016)
    expect(output.impulse).toBeDefined()
  })

  test('creates TargetPoseInputTransformer from config', async () => {
    const config: TransformerConfig = {
      type: 'targetPoseInput',
      priority: 5,
      params: {
        poses: [{ position: [0, 0, 0], rotation: [0, 0, 0] }],
        speed: 2,
      },
    }

    const transformer = await createTransformer(config)

    expect(transformer).toBeInstanceOf(TargetPoseInputTransformer)
    expect(transformer.type).toBe('targetPoseInput')
  })

  test('creates KinematicMovementTransformer from config', async () => {
    const config: TransformerConfig = {
      type: 'kinematicMovement',
      priority: 6,
      params: { maxRotationRate: 3 },
    }

    const transformer = await createTransformer(config)

    expect(transformer).toBeInstanceOf(KinematicMovementTransformer)
    expect(transformer.type).toBe('kinematicMovement')
  })

  test('creates WandererTransformer from config', async () => {
    const config: TransformerConfig = {
      type: 'wanderer',
      priority: 5,
      params: {
        speed: 2,
        jumpDistance: 3,
        perimeter: { center: [0, 0, 0], halfExtents: [5, 5, 5] },
      },
    }

    const transformer = await createTransformer(config)

    expect(transformer).toBeInstanceOf(WandererTransformer)
    expect(transformer.type).toBe('wanderer')
  })

  test('creates FollowTransformer from config', async () => {
    const getter = () => ({
      position: [0, 0, 0] as Vec3,
      rotation: [0, 0, 0] as Rotation,
    })
    const config: TransformerConfig = {
      type: 'follow',
      priority: 5,
      params: { targetEntityId: 'lead', speed: 2 },
    }

    const transformer = await createTransformer(config, undefined, undefined, getter)

    expect(transformer).toBeInstanceOf(FollowTransformer)
    expect(transformer.type).toBe('follow')
  })

  test('throws for unknown transformer type', async () => {
    const config = { type: 'nope' } as unknown as TransformerConfig
    await expect(createTransformer(config)).rejects.toThrow(/Unknown transformer type/)
  })

  test('creates CustomCodeTransformer and applies sanitized force', async () => {
    const config: TransformerConfig = {
      type: 'custom',
      priority: 3,
      code: 'return { force: [0, 200, 0] };',
    }
    const t = await createTransformer(config)
    expect(t.type).toBe('custom')
    expect(t.priority).toBe(3)
    const input = createMockTransformInput()
    const out = t.transform(input, 0.016)
    expect(out.force).toEqual([0, 200, 0])
  })

  test('creates CustomCodeTransformer using runtime api', async () => {
    const config: TransformerConfig = {
      type: 'custom',
      code: 'return { impulse: api.scaleVec3(api.addVec3([1,0,0], [0,1,0]), dt) };',
    }
    const t = await createTransformer(config)
    const out = t.transform(createMockTransformInput(), 0.5)
    expect(out.impulse).toEqual([0.5, 0.5, 0])
  })

  test('schedules a built-in transformer and republishes actions in held frames', async () => {
    let readCount = 0
    const config: TransformerConfig = { type: 'input', scheduling: { tickEveryFrame: 1 } }
    const transformer = await createTransformer(config, () => {
      readCount++
      return { keys: { w: true }, wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 } } as RawInput
    })
    const first = createMockTransformInput({ frameIndex: 0 })
    transformer.transform(first, 0.01)
    expect(first.actions.forward).toBe(1)
    const held = createMockTransformInput({ frameIndex: 0 })
    transformer.transform(held, 0.01)
    expect(held.actions.forward).toBe(1)
    expect(readCount).toBe(1)
    transformer.transform(createMockTransformInput({ frameIndex: 1 }), 0.01)
    expect(readCount).toBe(2)
  })

  test('keeps new framework cadence separate from custom script parameters', async () => {
    const transformer = await createTransformer({
      type: 'custom', code: 'state.run = (state.run ?? 0) + 1; return {force:[params.tickEveryFrame ?? 0, dt, state.run]}',
      scheduling: { tickEveryFrame: 1 },
    })
    expect(transformer.transform(createMockTransformInput({ frameIndex: 0 }), 0.02).force).toEqual([0, 0.02, 1])
    expect(transformer.transform(createMockTransformInput({ frameIndex: 0 }), 0.02).force).toEqual([0, 0.02, 1])
    expect(transformer.transform(createMockTransformInput({ frameIndex: 1 }), 0.02).force).toEqual([0, 0.04, 2])
  })


  test('updates and removes built-in scheduling on the same live transformer', async () => {
    let readCount = 0
    const config: TransformerConfig = { type: 'input' }
    const transformer = await createTransformer(config, () => { readCount++; return null })
    const input = createMockTransformInput({ frameIndex: 0 })
    transformer.transform(input, 0.02)
    transformer.transform(input, 0.02)
    expect(readCount).toBe(2)
    configureTransformerScheduling(transformer, { ...config, scheduling: { tickEveryFrame: 1 } })
    transformer.transform(input, 0.02)
    transformer.transform(input, 0.02)
    expect(readCount).toBe(3)
    configureTransformerScheduling(transformer, config)
    transformer.transform(input, 0.02)
    transformer.transform(input, 0.02)
    expect(readCount).toBe(5)
  })

  test('explicit custom scheduling overrides legacy values without changing what the script reads', async () => {
    const config: TransformerConfig = {
      type: 'custom', code: 'return {force: [params.tickEveryFrame, dt, 0]}',
      params: { tickEveryFrame: 10 }, scheduling: { tickEveryFrame: 1 },
    }
    const transformer = await createTransformer(config)
    expect(transformer.transform(createMockTransformInput({ frameIndex: 0 }), 0.02).force).toEqual([10, 0.02, 0])
    expect(transformer.transform(createMockTransformInput({ frameIndex: 0 }), 0.02).force).toEqual([10, 0.02, 0])
    expect(transformer.transform(createMockTransformInput({ frameIndex: 1 }), 0.02).force).toEqual([10, 0.04, 0])
  })

  test('legacy engine params alone do not change built-in execution', async () => {
    let readCount = 0
    const transformer = await createTransformer({ type: 'input', params: { tickEveryFrame: 1 } }, () => { readCount++; return null })
    const input = createMockTransformInput({ frameIndex: 0 })
    transformer.transform(input, 0.02)
    transformer.transform(input, 0.02)
    expect(readCount).toBe(2)
  })


  test('framework physics-step cadence holds continuous force only, never discrete outputs', async () => {
    const transformer = await createTransformer({
      type: 'custom', scheduling: { tickEvery: 100 },
      code: 'return {force:[1,0,0], impulse:[0,1,0], addRotation:[0,0,1], setPose:{position:[1,2,3], rotation:[0,0,0]}, earlyExit:true}',
    })
    const outputs = Array.from({ length: 4 }, () => transformer.transform(createMockTransformInput(), 0.02))
    expect(outputs[0]?.setPose).toBeDefined()
    const held = outputs.slice(1).find(output => output.setPose === undefined)
    expect(held).toEqual({ force: [1, 0, 0] })
  })


  test('urgent framework input executes even inside a held physics-step cadence', async () => {
    let readCount = 0
    const transformer = await createTransformer({ type: 'input', scheduling: { tickEvery: 100 } }, () => { readCount++; return null })
    const input = createMockTransformInput({ forceTransformerUpdate: true })
    transformer.transform(input, 0.02)
    transformer.transform(input, 0.02)
    expect(readCount).toBe(2)
  })

})
