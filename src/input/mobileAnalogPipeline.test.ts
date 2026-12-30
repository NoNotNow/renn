import { describe, expect, it } from 'vitest'
import { emptyKeyboardState } from './keyboardState'
import { setMobileDirection, strengthsForStick } from './mobileKeyboard'
import { getRawInputSnapshot } from './rawInput'
import { CAR_PRESET, PERSON_PRESET } from './inputPresets'
import { InputTransformer } from '@/transformers/presets/inputTransformer'
import { CarTransformer2 } from '@/transformers/presets/car2Transformer'
import { PersonTransformer } from '@/transformers/presets/personTransformer'
import { TransformerChain } from '@/transformers/transformer'
import { createMockTransformInput } from '@/test/helpers/transformer'

function makeInput(mapping: typeof CAR_PRESET) {
  const physical = { current: emptyKeyboardState() }
  const mobile = { current: emptyKeyboardState() }
  const wheel = { current: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 } }
  const snapshot = () => getRawInputSnapshot(physical, wheel, null, mobile.current)
  const input = new InputTransformer(0, mapping, snapshot)
  const pad = (x: number, y: number) => setMobileDirection(mobile.current, 'wasd', strengthsForStick('wasd', x, y))
  return { physical, mobile, input, pad, snapshot }
}

describe('proportional mobile input through transformers', () => {
  it('keeps small off-axis touch values without adding full-speed camera keys', () => {
    const { mobile, pad, snapshot } = makeInput(CAR_PRESET)
    pad(1, -6)
    expect(mobile.current.w).toBe(false)
    expect(mobile.current.d).toBe(false)
    const raw = snapshot()
    expect(raw.keyStrengths?.w).toBeGreaterThan(0)
    expect(raw.keyStrengths?.d).toBeGreaterThan(0)
    expect(raw.keyStrengths?.d).toBeLessThan(raw.keyStrengths!.w!)
  })

  it('scales throttle and holds a proportional steering angle over time', () => {
    const { input, pad } = makeInput(CAR_PRESET)
    const car = new CarTransformer2(10, { steeringSpeed: 0.1 })
    const chain = new TransformerChain()
    chain.add(input)
    chain.add(car)
    const step = () => chain.execute(createMockTransformInput({ environment: { vehicleSuspension: true } }), 1 / 60).vehicleControl!
    pad(0, -11.5)
    expect(step().throttle).toBeCloseTo(0.5)
    pad(7.75, 0)
    for (let i = 0; i < 30; i++) step()
    expect(car.wheelAngle).toBeCloseTo(-0.25)
    pad(19, 0)
    for (let i = 0; i < 30; i++) step()
    expect(car.wheelAngle).toBeCloseTo(-1)
    pad(0, 0)
    for (let i = 0; i < 30; i++) step()
    expect(car.wheelAngle).toBe(0)
  })

  it('scales character acceleration while preserving keyboard force and sensitivity', () => {
    const { input, pad, physical } = makeInput({ ...PERSON_PRESET, sensitivity: { keyboard: 0.5 } })
    const chain = new TransformerChain()
    chain.add(input)
    chain.add(new PersonTransformer())
    const step = () => chain.execute(createMockTransformInput({ environment: { isTouchingObject: true } }), 1 / 60).force
    pad(0, -11.5)
    expect(Math.abs(step()![2])).toBeCloseTo(100)
    physical.current.w = true
    expect(Math.abs(step()![2])).toBeCloseTo(200)
    physical.current.w = false
    pad(0, -19)
    expect(Math.abs(step()![2])).toBeCloseTo(200)
  })

  it('uses the strongest source when keys share an action', () => {
    const { input, pad, physical } = makeInput({ keyboard: { w: 'forward', arrowUp: 'forward' } })
    const chain = new TransformerChain()
    chain.add(input)
    pad(0, -11.5)
    physical.current.arrowUp = true
    const frame = createMockTransformInput()
    chain.execute(frame, 1 / 60)
    expect(frame.actions.forward).toBe(1)
    expect(frame.analogActions?.forward).toBeUndefined()
    physical.current.arrowUp = false
    frame.actions = {}
    chain.execute(frame, 1 / 60)
    expect(frame.actions.forward).toBeCloseTo(0.5)
    expect(frame.analogActions?.forward).toBeCloseTo(0.5)
    pad(0, 0)
    frame.actions = {}
    chain.execute(frame, 1 / 60)
    expect(frame.analogActions).toBeUndefined()
  })
})
