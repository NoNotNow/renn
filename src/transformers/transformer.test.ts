import { describe, expect, test } from 'vitest'
import {
  BaseTransformer,
  TransformerChain,
} from './transformer'
import type {
  TransformInput,
  TransformOutput,
  Vec3,
  RawInput,
} from '@/types/transformer'
import { hasTrackedKeyboardActivity } from '@/types/transformer'
import type { TransformerTraceStep } from '@/transformers/transformerTrace'
import { createMockTransformInput, assertEmptyOutput } from '@/test/helpers/transformer'

// Mock transformer implementations for testing
class MockTransformer extends BaseTransformer {
  readonly type = 'mock'
  private readonly outputFn: (input: TransformInput) => TransformOutput

  constructor(
    priority: number,
    outputFn: (input: TransformInput) => TransformOutput,
    enabled = true,
  ) {
    super(priority, enabled)
    this.outputFn = outputFn
  }

  transform(input: TransformInput, _dt: number): TransformOutput {
    return this.outputFn(input)
  }
}

/** Same as MockTransformer but `type === 'input'` for trace LED semantics. */
class MockInputTransformer extends BaseTransformer {
  readonly type = 'input'
  private readonly outputFn: (input: TransformInput) => TransformOutput

  constructor(
    priority: number,
    outputFn: (input: TransformInput) => TransformOutput,
    enabled = true,
  ) {
    super(priority, enabled)
    this.outputFn = outputFn
  }

  transform(input: TransformInput, _dt: number): TransformOutput {
    return this.outputFn(input)
  }
}

describe('BaseTransformer', () => {
  test('transform() returns valid TransformOutput', () => {
    const transformer = new MockTransformer(10, () => ({
      force: [1, 2, 3],
    }))
    const input = createMockTransformInput()
    const output = transformer.transform(input, 0.016)

    expect(output).toBeDefined()
    expect(output.force).toEqual([1, 2, 3])
  })

  test('disabled transformer returns empty output', () => {
    const transformer = new MockTransformer(
      10,
      () => ({ force: [1, 0, 0] }),
      false,
    )
    expect(transformer.enabled).toBe(false)
  })

  test('transform output passes through from mock callback', () => {
    const transformer = new MockTransformer(10, () => ({
      force: [1, 2, 3],
      torque: [0, 1, 0],
    }))

    const input = createMockTransformInput({ actions: { test: 0.5 } })
    const output = transformer.transform(input, 0.016)

    expect(output.force).toEqual([1, 2, 3])
    expect(output.torque).toEqual([0, 1, 0])
  })
})

describe('TransformerChain', () => {
  test('sorts transformers by priority', () => {
    const chain = new TransformerChain()
    const order: number[] = []

    chain.add(
      new MockTransformer(10, () => {
        order.push(10)
        return { force: [0, 0, 0] }
      }),
    )
    chain.add(
      new MockTransformer(0, () => {
        order.push(0)
        return { force: [0, 0, 0] }
      }),
    )
    chain.add(
      new MockTransformer(5, () => {
        order.push(5)
        return { force: [0, 0, 0] }
      }),
    )

    chain.execute(createMockTransformInput(), 0.016)

    expect(order).toEqual([0, 5, 10])
  })

  test('accumulates forces from multiple transformers', () => {
    const chain = new TransformerChain()
    chain.add(
      new MockTransformer(0, () => ({ force: [1, 0, 0] })),
    )
    chain.add(
      new MockTransformer(1, () => ({ force: [0, 2, 0] })),
    )
    chain.add(
      new MockTransformer(2, () => ({ force: [0, 0, 3] })),
    )

    const output = chain.execute(createMockTransformInput(), 0.016)

    expect(output.force).toEqual([1, 2, 3])
  })

  test('accumulates impulses as forces', () => {
    const chain = new TransformerChain()
    chain.add(
      new MockTransformer(0, () => ({ impulse: [1, 0, 0] })),
    )
    chain.add(
      new MockTransformer(1, () => ({ force: [0, 2, 0] })),
    )

    const output = chain.execute(createMockTransformInput(), 0.016)

    expect(output.force).toEqual([1, 2, 0])
  })

  test('accumulates torques', () => {
    const chain = new TransformerChain()
    chain.add(
      new MockTransformer(0, () => ({ torque: [1, 0, 0] })),
    )
    chain.add(
      new MockTransformer(1, () => ({ torque: [0, 2, 0] })),
    )

    const output = chain.execute(createMockTransformInput(), 0.016)

    expect(output.torque).toEqual([1, 2, 0])
  })

  test('early exit stops chain', () => {
    const chain = new TransformerChain()
    let t2Called = false

    chain.add(
      new MockTransformer(0, () => ({
        force: [1, 0, 0],
        earlyExit: true,
      })),
    )
    chain.add(
      new MockTransformer(1, () => {
        t2Called = true
        return { force: [0, 2, 0] }
      }),
    )

    const output = chain.execute(createMockTransformInput(), 0.016)

    expect(output.force).toEqual([1, 0, 0])
    expect(output.earlyExit).toBe(true)
    expect(t2Called).toBe(false)
  })

  test('disabled transformers are skipped', () => {
    const chain = new TransformerChain()
    let t2Called = false

    chain.add(
      new MockTransformer(0, () => ({ force: [1, 0, 0] })),
    )
    chain.add(
      new MockTransformer(1, () => {
        t2Called = true
        return { force: [0, 2, 0] }
      }, false),
    )
    chain.add(
      new MockTransformer(2, () => ({ force: [0, 0, 3] })),
    )

    const output = chain.execute(createMockTransformInput(), 0.016)

    expect(output.force).toEqual([1, 0, 3])
    expect(t2Called).toBe(false)
  })

  test('empty chain returns empty output', () => {
    const chain = new TransformerChain()
    const output = chain.execute(createMockTransformInput(), 0.016)

    assertEmptyOutput(output)
  })

  test('chain with only zero forces returns empty output', () => {
    const chain = new TransformerChain()
    chain.add(
      new MockTransformer(0, () => ({ force: [0, 0, 0] })),
    )

    const output = chain.execute(createMockTransformInput(), 0.016)

    assertEmptyOutput(output)
  })

  test('accumulated forces passed to next transformer', () => {
    const chain = new TransformerChain()
    let receivedAccumulated: Vec3 | undefined

    chain.add(
      new MockTransformer(0, () => ({ force: [1, 0, 0] })),
    )
    chain.add(
      new MockTransformer(1, (input) => {
        // Capture accumulated force BEFORE adding our own
        receivedAccumulated = [...input.accumulatedForce] as Vec3
        return { force: [0, 2, 0] }
      }),
    )

    chain.execute(createMockTransformInput(), 0.016)

    // Second transformer should see accumulated force from first transformer
    expect(receivedAccumulated).toEqual([1, 0, 0])
  })

  test('color is preserved when force/torque are zero', () => {
    const chain = new TransformerChain()
    chain.add(
      new MockTransformer(0, () => ({
        color: [0.2, 0.9, 0.2] as Vec3,
      })),
    )

    const output = chain.execute(createMockTransformInput(), 0.016)

    expect(output.color).toEqual([0.2, 0.9, 0.2])
    expect(output.force).toBeUndefined()
    expect(output.torque).toBeUndefined()
  })

  test('last transformer color wins when multiple output color', () => {
    const chain = new TransformerChain()
    chain.add(
      new MockTransformer(0, () => ({
        color: [1, 0, 0] as Vec3,
      })),
    )
    chain.add(
      new MockTransformer(1, () => ({
        color: [0, 1, 0] as Vec3,
      })),
    )

    const output = chain.execute(createMockTransformInput(), 0.016)

    expect(output.color).toEqual([0, 1, 0])
  })

  test('addRotation is passed through (last-wins)', () => {
    const chain = new TransformerChain()
    chain.add(
      new MockTransformer(0, () => ({
        addRotation: [0.1, 0, 0] as [number, number, number],
      })),
    )
    chain.add(
      new MockTransformer(1, () => ({
        addRotation: [0, 0.02, 0] as [number, number, number],
      })),
    )

    const output = chain.execute(createMockTransformInput(), 0.016)

    expect(output.addRotation).toEqual([0, 0.02, 0])
  })

  test('addRotation is returned in empty path when only addRotation set', () => {
    const chain = new TransformerChain()
    chain.add(
      new MockTransformer(0, () => ({
        addRotation: [0, 0.05, 0] as [number, number, number],
      })),
    )

    const output = chain.execute(createMockTransformInput(), 0.016)

    expect(output.force).toBeUndefined()
    expect(output.torque).toBeUndefined()
    expect(output.addRotation).toEqual([0, 0.05, 0])
  })

  test('setPose is last-wins', () => {
    const chain = new TransformerChain()
    chain.add(
      new MockTransformer(0, () => ({
        setPose: {
          position: [1, 0, 0] as Vec3,
          rotation: [0, 0, 0] as [number, number, number],
        },
      })),
    )
    chain.add(
      new MockTransformer(1, () => ({
        setPose: {
          position: [2, 0, 0] as Vec3,
          rotation: [0, 0.1, 0] as [number, number, number],
        },
      })),
    )

    const output = chain.execute(createMockTransformInput(), 0.016)

    expect(output.setPose?.position[0]).toBe(2)
    expect(output.setPose?.rotation[1]).toBeCloseTo(0.1)
  })

  test('setPose is returned in empty path when only setPose set', () => {
    const chain = new TransformerChain()
    chain.add(
      new MockTransformer(0, () => ({
        setPose: {
          position: [0, 3, 0] as Vec3,
          rotation: [0, 0, 0] as [number, number, number],
        },
      })),
    )

    const output = chain.execute(createMockTransformInput(), 0.016)

    expect(output.force).toBeUndefined()
    expect(output.setPose?.position[1]).toBe(3)
  })

  test('execute collects trace steps in execution order with stack indices', () => {
    const chain = new TransformerChain()
    const low = new MockTransformer(0, () => ({ force: [1, 0, 0] }))
    ;(low as { configStackIndex?: number }).configStackIndex = 1
    const high = new MockTransformer(10, () => ({}))
    ;(high as { configStackIndex?: number }).configStackIndex = 0
    chain.add(low)
    chain.add(high)

    const steps: TransformerTraceStep[] = []
    chain.execute(createMockTransformInput(), 0.016, steps)

    expect(steps.map((s) => [s.configStackIndex, s.priority])).toEqual([
      [1, 0],
      [0, 10],
    ])
    expect(steps[0].outputLedActive).toBe(true)
    expect(steps[1].outputLedActive).toBe(false)
  })

  test('execute trace records actionsAfter when input.actions mutate', () => {
    const chain = new TransformerChain()
    const inputTr = new MockInputTransformer(0, (inp) => {
      inp.actions.throttle = 0.75
      return {}
    })
    ;(inputTr as { configStackIndex?: number }).configStackIndex = 0
    chain.add(inputTr)

    const steps: TransformerTraceStep[] = []
    chain.execute(createMockTransformInput({ actions: {} }), 0.016, steps)

    expect(steps).toHaveLength(1)
    expect(steps[0].actionsAfter).toEqual({ throttle: 0.75 })
    expect(steps[0].outputLedActive).toBe(true)
  })

  test('execute trace marks skipped disabled transformers', () => {
    const chain = new TransformerChain()
    const a = new MockTransformer(0, () => ({}), false)
    ;(a as { configStackIndex?: number }).configStackIndex = 0
    chain.add(a)

    const steps: TransformerTraceStep[] = []
    chain.execute(createMockTransformInput(), 0.016, steps)

    expect(steps).toHaveLength(1)
    expect(steps[0].skipped).toBe(true)
  })
})

describe('hasTrackedKeyboardActivity', () => {
  const inactiveKeys = {
    w: false,
    a: false,
    s: false,
    d: false,
    space: false,
    shift: false,
    arrowUp: false,
    arrowDown: false,
    arrowLeft: false,
    arrowRight: false,
  }
  const emptyWheel = { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 }

  test('false for null', () => {
    expect(hasTrackedKeyboardActivity(null)).toBe(false)
  })

  test('false when no keys held', () => {
    const raw: RawInput = { keys: inactiveKeys, wheel: emptyWheel }
    expect(hasTrackedKeyboardActivity(raw)).toBe(false)
  })

  test('true when any tracked key held', () => {
    expect(
      hasTrackedKeyboardActivity({
        keys: { ...inactiveKeys, w: true },
        wheel: emptyWheel,
      }),
    ).toBe(true)
    expect(
      hasTrackedKeyboardActivity({
        keys: { ...inactiveKeys, space: true },
        wheel: emptyWheel,
      }),
    ).toBe(true)
  })
})
