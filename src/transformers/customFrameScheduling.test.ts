import { describe, expect, it } from 'vitest'
import type { TransformInput } from '@/types/transformer'
import { createMockTransformInput } from '@/test/helpers/transformer'
import { CustomCodeTransformer } from './customCodeTransformer'

const code = `function transform(input, dt, params, state) {
  state.runs = (state.runs || 0) + 1
  input.av.plan = { run: state.runs, dt }
  return {
    force: [1, 0, 0], torque: [0, 1, 0], impulse: [0, 0, 1],
    addRotation: [0, 0.1, 0], earlyExit: true,
    setPose: { position: [1, 2, 3], rotation: [0, 0, 0] }
  }
}`

function makeStage(id: string, scheduled = true) {
  const stage = new CustomCodeTransformer({
    type: 'custom',
    code,
    params: scheduled ? { tickEveryFrame: 3 } : {},
  })
  stage.runtimeEntityId = id
  return stage
}

function step(stage: CustomCodeTransformer, frameIndex: number) {
  const input = createMockTransformInput({ entityId: stage.runtimeEntityId, frameIndex }) as TransformInput & { av: { plan?: { run: number; dt: number } } }
  input.av = {}
  const output = stage.transform(input, 0.01)
  return { plan: input.av.plan, output }
}

describe('frame-scheduled custom transformer', () => {
  it('runs once per scheduled render frame despite multiple physics steps and holds only continuous outputs', () => {
    const stage = makeStage('car-a')
    const rows = Array.from({ length: 10 }, (_, frame) => [step(stage, frame), step(stage, frame)])
    for (const [first, second] of rows) {
      expect(first.plan).toBeDefined()
      expect(second.plan?.run).toBe(first.plan?.run)
      expect(second.output.force).toEqual([1, 0, 0])
      expect(second.output.torque).toEqual([0, 1, 0])
      expect(second.output.impulse).toBeUndefined()
      expect(second.output.addRotation).toBeUndefined()
      expect(second.output.setPose).toBeUndefined()
      expect(second.output.earlyExit).toBeUndefined()
    }
    const runs = rows.map(([first]) => first.plan!.run)
    expect(new Set(runs).size).toBeGreaterThanOrEqual(3)
    expect(new Set(runs).size).toBeLessThanOrEqual(5)
    expect(Math.max(...rows.map(([first]) => first.plan!.dt))).toBeCloseTo(0.06, 8)
  })

  it('distributes entities across frames and leaves unscheduled stages at full physics rate', () => {
    const phases = new Set<number>()
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const stage = makeStage(id)
      const runs = Array.from({ length: 8 }, (_, frame) => step(stage, frame).plan!.run)
      phases.add(runs.findIndex((run, i) => i > 0 && run !== runs[i - 1]))
    }
    expect(phases.size).toBeGreaterThan(1)
    const fullRate = makeStage('a', false)
    expect(Array.from({ length: 4 }, () => step(fullRate, 0).plan!.run)).toEqual([1, 2, 3, 4])
  })

  it('runs after a skipped render frame crosses the assigned phase', () => {
    const stage = makeStage('car-b')
    const initial = step(stage, 0).plan!
    const afterGap = step(stage, 10).plan!
    expect(afterGap.run).toBe(initial.run + 1)
    expect(afterGap.dt).toBeCloseTo(0.01, 8)
  })

  it('runs once for frame cadence 1 and preserves the physics tick cadence when disabled', () => {
    const stage = makeStage('car-a')
    stage.setParams({ tickEveryFrame: 1 })
    expect([step(stage, 0).plan?.run, step(stage, 0).plan?.run, step(stage, 1).plan?.run]).toEqual([1, 1, 2])
    stage.setParams({ tickEveryFrame: 0 })
    expect([step(stage, 1).plan?.run, step(stage, 1).plan?.run]).toEqual([3, 4])
  })

  it('honors a simulation-time deadline at the next distinct frame', () => {
    const stage = makeStage('car-a')
    stage.setParams({ tickEveryFrame: 100, tickMaxDt: 0.03 })
    expect(step(stage, 0).plan?.run).toBe(1)
    expect(step(stage, 0).plan?.run).toBe(1)
    expect(step(stage, 0).plan?.run).toBe(1)
    expect(step(stage, 1).plan).toMatchObject({ run: 2, dt: 0.03 })
  })

  it('allows urgent input to bypass scheduling on any physics step', () => {
    const stage = makeStage('car-a')
    const input = createMockTransformInput({ entityId: 'car-a', frameIndex: 0, forceTransformerUpdate: true }) as TransformInput & { av: { plan?: { run: number } } }
    input.av = {}
    stage.transform(input, 0.01)
    expect(input.av.plan?.run).toBe(1)
    stage.transform(input, 0.01)
    expect(input.av.plan?.run).toBe(2)
  })

  it('aligns equal cadence members of the same entity pipe', () => {
    const a = makeStage('car-a')
    const b = makeStage('car-a')
    for (let frame = 0; frame < 10; frame++) {
      expect(step(a, frame).plan).toEqual(step(b, frame).plan)
    }
  })

  it('reduces actual work and spreads it across frames after startup', () => {
    const stages = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => makeStage(id))
    let previous = stages.map((stage) => step(stage, 0).plan!.run)
    const work: number[] = []
    for (let frame = 1; frame <= 6; frame++) {
      const current = stages.map((stage) => step(stage, frame).plan!.run)
      work.push(current.filter((run, i) => run !== previous[i]).length)
      previous = current
    }
    expect(work.reduce((sum, count) => sum + count, 0)).toBe(12)
    expect(Math.max(...work)).toBeLessThan(6)
  })
})
