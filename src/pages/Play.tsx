import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import SceneView, { type SceneViewHandle } from '@/components/SceneView'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { sampleWorld } from '@/data/sampleWorld'
import { validateWorldDocument } from '@/schema/validate'
import { migrateWorldDocument } from '@/scripts/migrateWorld'
import type { RennWorld } from '@/types/world'
import { defaultPersistence } from '@/persistence/indexedDb'
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock'
import { useHudVisibility } from '@/hooks/useHudVisibility'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { usePlayModeKeyboardShortcuts } from '@/hooks/usePlayModeKeyboardShortcuts'
import { resolveShippedStageCodeReferences } from '@/globalPipeline/browserStageCodeIndex'
import GameTesterControls from '@/components/gameTester/GameTesterControls'
import { useGameTesterSession } from '@/components/gameTester/useGameTesterSession'

function normalizeLoadedWorld(data: unknown): RennWorld {
  migrateWorldDocument(data)
  validateWorldDocument(data, { tolerateAdditionalProperties: true, logAdditionalProperties: true })
  return data as RennWorld
}

function parseWorldFromSearchParams(searchParams: URLSearchParams): RennWorld {
  const worldParam = searchParams.get('world')
  if (worldParam) {
    try {
      const raw = JSON.parse(decodeURIComponent(worldParam)) as unknown
      return normalizeLoadedWorld(raw)
    } catch (err) {
      console.warn('[Play] Invalid world from URL param; falling back to sampleWorld:', err)
      return sampleWorld
    }
  }
  return sampleWorld
}

export default function Play() {
  const playHostRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<SceneViewHandle>(null)
  const [testerPaused, setTesterPaused] = useState(false)
  usePlayModeKeyboardShortcuts()
  const { visibility: hudVisibility } = useHudVisibility()
  const [storedMinimap, setStoredMinimap] = useLocalStorageState<boolean | null>('playSceneMinimap', null)
  // The old mobile map was collapsed on narrow screens until explicitly opened.
  const minimapVisible = storedMinimap ?? ((typeof window === 'undefined' || window.innerWidth > 760) && hudVisibility.minimap)

  const [searchParams] = useSearchParams()
  const sessionFlag = searchParams.has('session')

  const worldFromUrl = useMemo((): RennWorld | null => {
    if (sessionFlag) return null
    return parseWorldFromSearchParams(searchParams)
  }, [sessionFlag, searchParams])

  const [sessionWorld, setSessionWorld] = useState<RennWorld | null>(null)
  const [sessionWorldId, setSessionWorldId] = useState<string | null>(null)
  const [assets, setAssets] = useState<Map<string, Blob>>(new Map())
  const [ready, setReady] = useState(false)
  useScreenWakeLock(ready)

  useEffect(() => {
    let cancelled = false

    void (async () => {
      try {
        const map = await defaultPersistence.loadAllAssets()
        if (cancelled) return
        setAssets(map)

        if (sessionFlag) {
          const session = await defaultPersistence.loadPlaySession()
          if (cancelled) return
          if (session) {
            try {
              setSessionWorldId(session.worldIdentity?.id ?? null)
              setAssets(new Map([...map, ...session.assets]))
              // Reader tolerance: resolve stage code references against the shipped library, if any
              const resolved = await resolveShippedStageCodeReferences(session.world)
              if (cancelled) return
              setSessionWorld(normalizeLoadedWorld(resolved))
            } catch (err) {
              console.warn('[Play] Invalid play session world; falling back to sampleWorld:', err)
              setSessionWorld(sampleWorld)
            }
          } else {
            console.warn('[Play] No play session in IndexedDB; falling back to sampleWorld')
            setSessionWorld(sampleWorld)
          }
        }
      } catch (err) {
        console.error('[Play] Bootstrap failed:', err)
        if (!cancelled && sessionFlag) setSessionWorld(sampleWorld)
      } finally {
        if (!cancelled) setReady(true)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [sessionFlag])

  const initialWorld =
    sessionFlag ? (sessionWorld ?? sampleWorld) : (worldFromUrl ?? sampleWorld)
  // Saves of a session world use the world identity the Builder handed over; a URL world has no id, so its
  // content fingerprint identifies it.
  const initialWorldId = sessionFlag
    ? sessionWorldId
    : searchParams.has('world') ? null : 'builtin:sample'
  const tester = useGameTesterSession({
    sceneRef,
    world: initialWorld,
    assets,
    worldId: initialWorldId,
    paused: testerPaused,
    onPausedChange: setTesterPaused,
  })
  const world = tester.world
  const playAssets = tester.assets
  // Runtime entities can be mutated by scripts and physics. Keep the starting document for saves.
  const runtimeWorld = useMemo(() => structuredClone(world), [world, tester.generation])

  return (
    <div ref={playHostRef} style={{ height: '100%', position: 'relative', overflow: 'hidden' }}>
      {!ready ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: '100%',
            color: '#e6e9f2',
            background: '#171a22',
          }}
        >
          Loading…
        </div>
      ) : (
        <ErrorBoundary>
          <SceneView
            key={tester.generation}
            ref={sceneRef}
            world={runtimeWorld}
            assets={playAssets}
            runPhysics
            runScripts
            showGameHud
            hudVisibility={{ ...hudVisibility, minimap: minimapVisible }}
            showMinimap={minimapVisible}
            onToggleMinimap={() => setStoredMinimap(!minimapVisible)}
            playMode
            fullscreenTargetRef={playHostRef}
            gameTesterRestore={tester.snapshot}
            gameTesterSourceWorld={world}
            gameTesterWorldId={tester.worldId}
            onGameTesterRestored={tester.onSceneRestored}
            gameTesterPaused={tester.paused}
            gameTesterSpeed={tester.speed}
          />
          <GameTesterControls session={tester} hostRef={playHostRef} />
        </ErrorBoundary>
      )}
    </div>
  )
}
