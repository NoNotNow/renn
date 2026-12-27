import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useMobilePerformance } from '@/hooks/useMobilePerformance'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('mobile performance preference', () => {
  it('detects coarse pointers and persists the toggle', () => {
    const listeners = new Set<() => void>()
    const query = {
      matches: true,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }
    const storage = new Map<string, string>()
    vi.stubGlobal('matchMedia', () => query)
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    })
    const { result, unmount } = renderHook(() => useMobilePerformance())
    expect(result.current.mobile).toBe(true)
    expect(result.current.preference).toBe(true)
    act(() => result.current.setPreference(false))
    expect(storage.get('rennMobilePerformance')).toBe('false')
    act(() => {
      query.matches = false
      listeners.forEach((listener) => listener())
    })
    expect(result.current.mobile).toBe(false)
    unmount()
    expect(listeners.size).toBe(0)
    const next = renderHook(() => useMobilePerformance())
    expect(next.result.current.preference).toBe(false)
    next.unmount()
  })
})
