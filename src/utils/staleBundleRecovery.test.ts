import { describe, it, expect, vi } from 'vitest'
import {
  installStaleBundleRecovery,
  isStaleBundleError,
  reloadOnStaleBundle,
  type StaleBundleRecoveryOptions,
} from './staleBundleRecovery'

const LIVE_FAILURE =
  'Failed to fetch dynamically imported module: https://nonotnow.github.io/renn/assets/rapierPhysics-BWN5Qfel.js'

function guardStorage() {
  const entries = new Map<string, string>()
  return {
    entries,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
  }
}

describe('isStaleBundleError', () => {
  it('matches the failure a stale tab shows after a deploy', () => {
    expect(isStaleBundleError(new TypeError(LIVE_FAILURE))).toBe(true)
    expect(isStaleBundleError(LIVE_FAILURE)).toBe(true)
  })

  it('matches the other phrasings browsers and bundlers use', () => {
    expect(isStaleBundleError(new Error('error loading dynamically imported module: /a.js'))).toBe(true)
    expect(isStaleBundleError(new Error('Importing a module script failed.'))).toBe(true)
    expect(isStaleBundleError(new Error('Loading chunk 42 failed.'))).toBe(true)
    expect(isStaleBundleError({ message: 'Loading CSS chunk 7 failed.' })).toBe(true)
  })

  it('leaves ordinary load failures alone', () => {
    expect(isStaleBundleError(new Error('Failed to load world: unexpected token'))).toBe(false)
    expect(isStaleBundleError(new Error('NetworkError when attempting to fetch resource.'))).toBe(false)
    expect(isStaleBundleError('Unknown error while loading the world.')).toBe(false)
    expect(isStaleBundleError(undefined)).toBe(false)
    expect(isStaleBundleError(null)).toBe(false)
    expect(isStaleBundleError({})).toBe(false)
  })
})

describe('reloadOnStaleBundle', () => {
  it('reloads once for a missing chunk', () => {
    const reload = vi.fn()
    const storage = guardStorage()
    expect(reloadOnStaleBundle(LIVE_FAILURE, { reload, storage, now: () => 1_000 })).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(reload.mock.calls[0][0]).toBe(LIVE_FAILURE)
  })

  it('does not reload for unrelated errors', () => {
    const reload = vi.fn()
    expect(reloadOnStaleBundle(new Error('boom'), { reload, storage: guardStorage() })).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('does not loop when the fresh document names the same missing chunk', () => {
    const reload = vi.fn()
    const storage = guardStorage()
    const now = () => 5_000
    expect(reloadOnStaleBundle(LIVE_FAILURE, { reload, storage, now })).toBe(true)
    expect(reloadOnStaleBundle(LIVE_FAILURE, { reload, storage, now })).toBe(false)
    expect(reloadOnStaleBundle(LIVE_FAILURE, { reload, storage, now: () => 5_400 })).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('allows a new attempt after the guard window', () => {
    const reload = vi.fn()
    const storage = guardStorage()
    expect(reloadOnStaleBundle(LIVE_FAILURE, { reload, storage, now: () => 1_000 })).toBe(true)
    expect(reloadOnStaleBundle(LIVE_FAILURE, { reload, storage, now: () => 61_000 })).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('still reloads when storage is unavailable', () => {
    const reload = vi.fn()
    expect(reloadOnStaleBundle(LIVE_FAILURE, { reload, storage: null })).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('survives storage that throws', () => {
    const reload = vi.fn()
    const storage = {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('SecurityError')
      },
    }
    expect(reloadOnStaleBundle(LIVE_FAILURE, { reload, storage })).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('installStaleBundleRecovery', () => {
  function setup(options: StaleBundleRecoveryOptions = {}) {
    const reload = vi.fn()
    const dispose = installStaleBundleRecovery({ reload, storage: guardStorage(), ...options })
    return { reload, dispose }
  }

  function dispatch(type: string, detail: Record<string, unknown>, target: EventTarget = window) {
    const event = new Event(type)
    Object.assign(event, detail)
    target.dispatchEvent(event)
  }

  it('reloads when a rejected lazy import reaches the window', () => {
    const { reload, dispose } = setup()
    dispatch('unhandledrejection', { reason: new TypeError(LIVE_FAILURE) })
    expect(reload).toHaveBeenCalledTimes(1)
    dispose()
  })

  it('reloads when Vite reports a preload error', () => {
    const { reload, dispose } = setup()
    dispatch('vite:preloadError', { payload: new Error(LIVE_FAILURE) })
    expect(reload).toHaveBeenCalledTimes(1)
    dispose()
  })

  it('ignores errors that are not missing chunks', () => {
    const { reload, dispose } = setup()
    dispatch('unhandledrejection', { reason: new Error('Kontrolle übernommen') })
    expect(reload).not.toHaveBeenCalled()
    dispose()
  })

  it('stops listening once disposed', () => {
    const { reload, dispose } = setup()
    dispose()
    dispatch('unhandledrejection', { reason: new TypeError(LIVE_FAILURE) })
    expect(reload).not.toHaveBeenCalled()
  })
})
