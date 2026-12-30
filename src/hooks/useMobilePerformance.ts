import { useEffect, useState } from 'react'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'

const COARSE_POINTER_QUERY = '(pointer: coarse)'

function isMobilePointer(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia(COARSE_POINTER_QUERY).matches
}

/** This preference belongs to the device and never changes the world document. */
export function useMobilePerformance(defaultOnTouch = true) {
  const [mobile, setMobile] = useState(isMobilePointer)
  const [storedPreference, setPreference] = useLocalStorageState<boolean | null>('rennMobilePerformance', null)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(COARSE_POINTER_QUERY)
    const update = () => setMobile(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return { mobile, preference: storedPreference === null ? defaultOnTouch && mobile : storedPreference === true, setPreference }
}
