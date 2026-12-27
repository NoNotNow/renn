/**
 * Procedural rocket rumble: a filtered noise bed plus a sub-bass oscillator, driven by the
 * launch's thrust level. Nothing is loaded and no asset is required.
 *
 * The context is created on the first audible level, because browsers refuse to start audio
 * before a user gesture and a launch only happens while the player is driving. Every browser
 * call is guarded: a missing or blocked audio stack degrades to silence, never to an exception
 * in the frame loop.
 */

import type { RocketLaunchAudioPort } from '@/runtime/rocketLaunchRuntime'

/** Overall gain of the rumble at full thrust. */
const MASTER_GAIN = 0.5
/** Seconds of pre-rendered noise; the buffer loops. */
const NOISE_SECONDS = 2
/** Sub-bass frequency, low enough to feel rather than hear on small speakers. */
const RUMBLE_HZ = 38

function resolveAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null
  const global = window as unknown as {
    AudioContext?: typeof AudioContext
    webkitAudioContext?: typeof AudioContext
  }
  return global.AudioContext ?? global.webkitAudioContext ?? null
}

function createNoiseBuffer(context: AudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(context.sampleRate * NOISE_SECONDS))
  const buffer = context.createBuffer(1, length, context.sampleRate)
  const data = buffer.getChannelData(0)
  let previous = 0
  for (let i = 0; i < length; i++) {
    // Brown-ish noise so the bed reads as a low roar instead of hiss.
    previous = (previous + (Math.random() * 2 - 1) * 0.08) * 0.98
    data[i] = previous
  }
  return buffer
}

/**
 * Build the rumble graph. Returns null when the browser has no usable audio stack, so callers
 * can hold the result unconditionally.
 */
export function createRocketLaunchAudio(): RocketLaunchAudioPort | null {
  const AudioContextConstructor = resolveAudioContextConstructor()
  if (!AudioContextConstructor) return null

  let context: AudioContext | null = null
  let gain: GainNode | null = null
  let filter: BiquadFilterNode | null = null
  let sources: AudioScheduledSourceNode[] = []
  let level = 0
  let disposed = false

  const start = (): void => {
    if (disposed || context) return
    try {
      context = new AudioContextConstructor()
    } catch {
      context = null
      return
    }
    const running = context
    gain = running.createGain()
    gain.gain.value = 0
    filter = running.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 180
    filter.Q.value = 0.7

    const noise = running.createBufferSource()
    noise.buffer = createNoiseBuffer(running)
    noise.loop = true

    const rumble = running.createOscillator()
    rumble.type = 'sine'
    rumble.frequency.value = RUMBLE_HZ

    noise.connect(filter)
    filter.connect(gain)
    rumble.connect(gain)
    gain.connect(running.destination)
    noise.start()
    rumble.start()
    sources = [noise, rumble]

    if (running.state === 'suspended') {
      void running.resume().catch(() => {})
    }
  }

  return {
    setLevel(next: number): void {
      if (disposed) return
      const clamped = next > 0 ? Math.min(1, next) : 0
      if (clamped === level) return
      level = clamped
      if (clamped > 0) start()
      if (!context || !gain || !filter) return
      const now = context.currentTime
      gain.gain.setTargetAtTime(clamped * MASTER_GAIN, now, 0.12)
      filter.frequency.setTargetAtTime(180 + clamped * 900, now, 0.15)
    },

    dispose(): void {
      if (disposed) return
      disposed = true
      for (const source of sources) {
        try {
          source.stop()
          source.disconnect()
        } catch {
          // Already stopped: nothing to release.
        }
      }
      sources = []
      gain?.disconnect()
      filter?.disconnect()
      gain = null
      filter = null
      const running = context
      context = null
      if (running) void running.close().catch(() => {})
    },
  }
}
