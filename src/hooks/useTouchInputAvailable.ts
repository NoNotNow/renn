import { useEffect, useState } from 'react'

/** Best-effort touch capability probe: touchscreens, hybrids and coarse-only pointers count as touch. */
export function hasTouchInput(): boolean {
  return typeof window !== 'undefined' && (
    navigator.maxTouchPoints > 0 ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(any-pointer: coarse)').matches)
  )
}

/** Touch availability that follows pointer-capability changes (docking a tablet, plugging a mouse). */
export function useTouchInputAvailable(): boolean {
  const [available, setAvailable] = useState(hasTouchInput)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(any-pointer: coarse)')
    const update = () => setAvailable(hasTouchInput())
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return available
}
