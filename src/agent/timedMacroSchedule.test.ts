import { describe, expect, it } from 'vitest'
import {
  buildTimedMacroInputScript, executeTimedVerificationMacro,
  type TimedMacroRunner, type TimedVerificationMacroConfig,
} from './timedVerificationMacro'
import type { RawInput } from '@/types/transformer'

const config: TimedVerificationMacroConfig = {
  startDelaySimSec: 0.25, holdInputDuringDelay: { w: true }, durationSimSec: 0.75,
  steps: [
    { atSimTime: 0.51, inputKeys: { space: true } },
    { atSimTime: 0.375, inputKeys: { d: true } },
    { atSimTime: 0.125, inputKeys: { a: true } },
    { atSimTime: 0.375, inputKeys: { s: true } },
    { atSimTime: 0.875, inputKeys: {} },
    { atSimTime: 1, inputKeys: { shift: true } },
  ],
}

function recordingRunner() {
  let step = 0
  const inputs: RawInput[] = []
  const chunks: number[] = []
  const snapshot = () => ({ simTime: 10 + step * 0.125, stepCount: step, poses: {} })
  const runner: TimedMacroRunner = {
    getDt: () => 0.125, getSimTime: () => 10 + step * 0.125,
    registerProbes: () => {}, startObservationRun: () => {},
    runSteps: (count, script) => {
      chunks.push(count)
      for (let i = 0; i < count; i++, step++) {
        inputs.push(script({ stepIndex: step, simTime: 10 + step * 0.125, dt: 0.125 }))
      }
      return snapshot()
    },
    getObservation: () => ({ timeline: [], snapshot: snapshot(), compileErrors: [], runtimeErrorList: [] }),
  }
  return { runner, inputs, chunks }
}

describe('timed verification schedule', () => {
  it('uses the last equal-time event and respects delay and non-grid boundaries', () => {
    const script = buildTimedMacroInputScript(10, config)
    const keysAt = (time: number) => script({ stepIndex: 0, simTime: time, dt: 0.125 }).keys
    expect(keysAt(10.125)).toMatchObject({ w: true, a: false })
    expect(keysAt(10.25)).toMatchObject({ w: false, a: true })
    expect(keysAt(10.375)).toMatchObject({ s: true, d: false })
    expect(keysAt(10.5)).toMatchObject({ s: true, space: false })
    expect(keysAt(10.625)).toMatchObject({ s: false, space: true })
    expect(keysAt(10.875)).toMatchObject({ space: false, shift: false })
    expect(keysAt(11)).toMatchObject({ shift: true })
  })

  it('runs identical inputs with pauses and without, pausing at ceiling tick boundaries', async () => {
    const direct = recordingRunner()
    const paused = recordingRunner()
    const result = await executeTimedVerificationMacro(direct.runner, config)
    const pausedResult = await executeTimedVerificationMacro(paused.runner, { ...config, segmentWallPauseMs: 1 })
    expect(direct.chunks).toEqual([8])
    expect(paused.chunks).toEqual([3, 2, 2, 1])
    expect(paused.inputs).toEqual(direct.inputs)
    expect(pausedResult.events.filter(event => event.kind === 'segmentWallPause').map(event => event.simTime))
      .toEqual([10.375, 10.625, 10.875])
    expect(pausedResult.events.filter(event => event.kind === 'inputChange'))
      .toEqual(result.events.filter(event => event.kind === 'inputChange'))
    expect(pausedResult.endedSimTime).toBe(11)
  })
})
