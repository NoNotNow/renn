import { useCallback, useEffect, useRef, useState } from 'react'
import {
  loadExampleWorldFromPublicBase,
  type ExampleWorldLoadProgress,
  type LoadedExampleWorldFromPublic,
} from '@/utils/loadExampleWorldFromPublicBase'

/** Shared cancellable loading and progress for the start page and File menu. */
export function useExampleWorldLoader() {
  const [exampleLoad, setExampleLoad] = useState<{ name: string; progress: ExampleWorldLoadProgress } | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  useEffect(() => () => controllerRef.current?.abort(), [])

  const cancelExampleLoad = useCallback(() => {
    controllerRef.current?.abort()
    controllerRef.current = null
    setExampleLoad(null)
  }, [])

  const loadExample = useCallback(async (
    id: string,
    onLoaded: (loaded: LoadedExampleWorldFromPublic) => void,
    onError: (error: unknown) => void,
  ) => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setExampleLoad({ name: id, progress: { phase: 'download', loaded: 0 } })
    let lastUpdate = 0
    let lastPhase: ExampleWorldLoadProgress['phase'] = 'download'
    try {
      const loaded = await loadExampleWorldFromPublicBase(import.meta.env.BASE_URL || '/', id, (progress) => {
        if (controller.signal.aborted) return
        const now = performance.now()
        if (progress.phase !== lastPhase || now - lastUpdate >= 100 || progress.loaded === progress.total) {
          lastPhase = progress.phase
          lastUpdate = now
          setExampleLoad({ name: id, progress })
        }
      }, controller.signal)
      if (!controller.signal.aborted) onLoaded(loaded)
    } catch (error) {
      if (!controller.signal.aborted) onError(error)
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
        setExampleLoad(null)
      }
    }
  }, [])

  return { exampleLoad, cancelExampleLoad, loadExample }
}
