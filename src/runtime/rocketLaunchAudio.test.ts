import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRocketLaunchAudio } from '@/runtime/rocketLaunchAudio'

interface ParamStub {
  value: number
  setTargetAtTime: ReturnType<typeof vi.fn>
}

function param(value = 0): ParamStub {
  return { value, setTargetAtTime: vi.fn() }
}

class FakeNode {
  connect = vi.fn()
  disconnect = vi.fn()
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = []
  sampleRate = 8000
  currentTime = 0
  state = 'running' as AudioContextState
  destination = new FakeNode()
  gain = { gain: param(0) }
  filter = { type: 'lowpass', frequency: param(0), Q: param(0) }
  started: string[] = []
  closed = false
  resume = vi.fn(() => Promise.resolve())

  constructor() {
    FakeAudioContext.instances.push(this)
  }

  createGain() {
    return { gain: this.gain.gain, connect: vi.fn(), disconnect: vi.fn() }
  }

  createBiquadFilter() {
    return {
      type: 'lowpass',
      frequency: this.filter.frequency,
      Q: this.filter.Q,
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
  }

  createBuffer(channels: number, length: number, sampleRate: number) {
    const data = new Float32Array(length)
    return { numberOfChannels: channels, length, sampleRate, getChannelData: () => data }
  }

  createBufferSource() {
    return {
      buffer: null as unknown,
      loop: false,
      start: () => this.started.push('noise'),
      stop: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
  }

  createOscillator() {
    return {
      type: 'sine',
      frequency: param(0),
      start: () => this.started.push('rumble'),
      stop: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
  }

  close() {
    this.closed = true
    return Promise.resolve()
  }
}

const originalAudioContext = (window as unknown as { AudioContext?: unknown }).AudioContext

beforeEach(() => {
  FakeAudioContext.instances.length = 0
})

afterEach(() => {
  ;(window as unknown as { AudioContext?: unknown }).AudioContext = originalAudioContext
})

describe('createRocketLaunchAudio', () => {
  it('stays silent, without throwing, when the browser has no audio stack', () => {
    ;(window as unknown as { AudioContext?: unknown }).AudioContext = undefined
    expect(createRocketLaunchAudio()).toBeNull()
  })

  it('starts its sources on the first audible level', () => {
    ;(window as unknown as { AudioContext?: unknown }).AudioContext = FakeAudioContext
    const audio = createRocketLaunchAudio()
    expect(audio).not.toBeNull()
    audio!.setLevel(0)
    expect(FakeAudioContext.instances).toHaveLength(0)

    audio!.setLevel(0.6)
    expect(FakeAudioContext.instances).toHaveLength(1)
    const context = FakeAudioContext.instances[0]
    expect(context.started).toEqual(['noise', 'rumble'])
    expect(context.gain.gain.setTargetAtTime).toHaveBeenCalled()
    expect(context.filter.frequency.setTargetAtTime).toHaveBeenCalled()
  })

  it('only rebuilds the graph once and releases it on dispose', () => {
    ;(window as unknown as { AudioContext?: unknown }).AudioContext = FakeAudioContext
    const audio = createRocketLaunchAudio()
    audio!.setLevel(0.3)
    audio!.setLevel(0.8)
    expect(FakeAudioContext.instances).toHaveLength(1)

    audio!.dispose()
    expect(FakeAudioContext.instances[0].closed).toBe(true)
    expect(() => audio!.setLevel(0.9)).not.toThrow()
    expect(() => audio!.dispose()).not.toThrow()
  })

  it('clamps levels above one and ignores a repeated level', () => {
    ;(window as unknown as { AudioContext?: unknown }).AudioContext = FakeAudioContext
    const audio = createRocketLaunchAudio()
    audio!.setLevel(4)
    const context = FakeAudioContext.instances[0]
    expect(context.gain.gain.setTargetAtTime).toHaveBeenCalledWith(0.5, expect.any(Number), expect.any(Number))
    const calls = context.gain.gain.setTargetAtTime.mock.calls.length
    audio!.setLevel(1)
    expect(context.gain.gain.setTargetAtTime.mock.calls.length).toBe(calls)
    audio!.dispose()
  })
})
