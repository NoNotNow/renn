import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import SceneView, { type SceneViewHandle } from '@/components/SceneView'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { sampleWorld } from '@/data/sampleWorld'
import { validateWorldDocument } from '@/schema/validate'
import { migrateWorldScripts, migrateWorldSimplificationFields, migrateCustomTransformerNames, migrateWorldRingShapesToCylinder, migrateEntityTransformersToRegistry } from '@/scripts/migrateWorld'
import type { RennWorld } from '@/types/world'
import { defaultPersistence } from '@/persistence/indexedDb'
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock'
import { useHudVisibility } from '@/hooks/useHudVisibility'
import { usePlayModeKeyboardShortcuts } from '@/hooks/usePlayModeKeyboardShortcuts'
import { resolveShippedStageCodeReferences } from '@/globalPipeline/browserStageCodeIndex'
import PlayGameTesterControls from '@/pages/PlayGameTesterControls'
import { gameTesterWorldHash, type GameTesterCameraSnapshot, type GameTesterRestoreResult, type GameTesterSavePayload, type GameTesterSnapshot } from '@/gameTester/snapshot'
import { collectReferencedAssetIds } from '@/utils/collectReferencedAssetIds'
import { collectGameTesterDiagnostics } from '@/gameTester/reports/diagnostics'
import { sanitizeGameTesterReportSnapshot } from '@/gameTester/reports/privacy'
import type { GameTesterReportCaptureInput } from '@/gameTester/reports/types'
import { resolveHudVisibility } from '@/runtime/hudVisibility'
import { gameTesterScreenshotThumbnail } from '@/gameTester/saves/thumbnail'
import { GAME_TESTER_SPEED_DEFAULT, type GameTesterSpeedFactor } from '@/runtime/sceneFrameLoop'

function normalizeLoadedWorld(data: unknown): RennWorld {
  migrateWorldScripts(data)
  migrateCustomTransformerNames(data)
  migrateEntityTransformersToRegistry(data)
  migrateWorldSimplificationFields(data)
  migrateWorldRingShapesToCylinder(data)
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
  const generationRef = useRef(0)
  const pendingRestore = useRef<{
    resolve: (result: GameTesterRestoreResult) => void; reject: (error: Error) => void
    timer: number; generation: number; paused: boolean
  } | null>(null)
  const [restoredSession, setRestoredSession] = useState<{
    world: RennWorld; assets: Map<string, Blob>; snapshot: GameTesterSnapshot | null; generation: number; worldId: string | null
  } | null>(null)
  const [testerPaused, setTesterPaused] = useState(false)
  /** Tester Zeitlupe; 1x is the default and leaves the simulation exactly as it is. */
  const [testerSpeed, setTesterSpeed] = useState<GameTesterSpeedFactor>(GAME_TESTER_SPEED_DEFAULT)
  const [restoring, setRestoring] = useState(false)
  usePlayModeKeyboardShortcuts()
  const { visibility: hudVisibility } = useHudVisibility()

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
  const world = restoredSession?.world ?? initialWorld
  // Runtime entities can be mutated by scripts and physics. Keep the starting document for saves.
  const runtimeWorld = useMemo(() => structuredClone(world), [world, restoredSession?.generation])
  const playAssets = restoredSession?.assets ?? assets

  const resetFailedRestore = useCallback(() => {
    setTesterPaused(true)
    setRestoring(false)
    const generation = ++generationRef.current
    setRestoredSession((previous) => previous ? { ...previous, snapshot: null, generation } : previous)
  }, [])
  const worldId = restoredSession ? restoredSession.worldId : sessionFlag ? sessionWorldId : searchParams.has('world') ? null : 'builtin:sample'
  const captureSnapshot = useCallback(() => {
    if (restoring) return null
    const snapshot = sceneRef.current?.captureGameTesterSnapshot(worldId ?? undefined) ?? null
    if (snapshot && !snapshot.worldId) snapshot.worldId = `document:${snapshot.worldHash}`
    return snapshot
  }, [restoring, worldId])
  const captureWithPreview = useCallback(async (): Promise<{ payload: GameTesterSavePayload; preview: string | null }> => {
    if (restoring) throw new Error('The game is being restored.')
    const moment = await sceneRef.current?.captureGameTesterMoment(worldId ?? undefined)
    if (!moment) throw new Error('The game is not ready to save.')
    const snapshot = moment.snapshot
    if (!snapshot.worldId) snapshot.worldId = `document:${snapshot.worldHash}`
    const referenced = collectReferencedAssetIds(world)
    const preview = await gameTesterScreenshotThumbnail(moment.screenshot).catch(() => null)
    return { payload: { world, assets: new Map([...playAssets].filter(([id]) => referenced.has(id))), snapshot }, preview }
  }, [restoring, worldId, world, playAssets])
  const captureMoment = useCallback(async (): Promise<GameTesterReportCaptureInput> => {
    if (restoring) throw new Error('The game is being restored.')
    const moment = await sceneRef.current?.captureGameTesterMoment(worldId ?? undefined)
    if (!moment) throw new Error('The game is not ready to capture.')
    if (!moment.snapshot.worldId) moment.snapshot.worldId = `document:${moment.snapshot.worldHash}`
    const snapshot = sanitizeGameTesterReportSnapshot(moment.snapshot)
    if (!moment.screenshot) snapshot.diagnostics.unsupported.push('The game canvas screenshot was unavailable.')
    const referenced = collectReferencedAssetIds(world)
    const diagnostics = collectGameTesterDiagnostics({
      worldId: snapshot.worldId, gameId: snapshot.worldId, buildId: snapshot.buildId, worldHash: snapshot.worldHash,
      userAgent: navigator.userAgent, fps: moment.fps, frameTimesMs: moment.frameTimesMs,
      activeEntityCount: snapshot.simulation.entities.length, logs: moment.logs, input: snapshot.simulation.input,
    })
    const hud = moment.hud ? {
      score: Number.isFinite(moment.hud.score) ? moment.hud.score : 0,
      damage: Number.isFinite(moment.hud.damage) ? moment.hud.damage : 0,
      speedMs: Number.isFinite(moment.hud.speedMs) ? moment.hud.speedMs : 0,
      wheelAngle: Number.isFinite(moment.hud.wheelAngle) ? moment.hud.wheelAngle : 0,
      visibility: resolveHudVisibility(moment.hud.visibility),
    } : undefined
    return { payload: { world, assets: new Map([...playAssets].filter(([id]) => referenced.has(id))), snapshot },
      screenshot: moment.screenshot, diagnostics, hud }
  }, [restoring, worldId, world, playAssets])
  const restoreCamera = useCallback((camera: GameTesterCameraSnapshot) =>
    sceneRef.current?.restoreGameTesterCamera(camera) ?? false, [])
  const restore = useCallback(async (payload: GameTesterSavePayload, paused: boolean): Promise<GameTesterRestoreResult> => {
    if (pendingRestore.current) throw new Error('Ein Spielstand wird bereits geladen.')
    if (payload.snapshot.version !== 1 || gameTesterWorldHash(payload.world) !== payload.snapshot.worldHash) {
      throw new Error('Spielstand und Ausgangswelt passen nicht zusammen.')
    }
    return await new Promise<GameTesterRestoreResult>((resolve, reject) => {
      const generation = ++generationRef.current
      const timer = window.setTimeout(() => {
        pendingRestore.current = null
        resetFailedRestore()
        reject(new Error('Laden dauerte zu lange. Die Ausgangswelt wurde pausiert neu geladen.'))
      }, 60_000)
      pendingRestore.current = { resolve, reject, timer, generation, paused }
      setRestoring(true)
      setTesterPaused(true)
      setRestoredSession({
        world: payload.world, assets: payload.assets, snapshot: payload.snapshot,
        generation, worldId: payload.snapshot.worldId,
      })
    })
  }, [resetFailedRestore])
  const onGameTesterRestored = useCallback((result: GameTesterRestoreResult) => {
    const pending = pendingRestore.current
    if (!pending || pending.generation !== restoredSession?.generation) return
    window.clearTimeout(pending.timer)
    pendingRestore.current = null
    if (result.ok) {
      setRestoring(false)
      setTesterPaused(pending.paused)
      setRestoredSession((previous) => previous ? { ...previous, snapshot: null } : previous)
      pending.resolve(result)
    } else {
      resetFailedRestore()
      pending.reject(new Error(`${result.warnings.join(' ')} Die Ausgangswelt wurde pausiert neu geladen.`))
    }
  }, [resetFailedRestore, restoredSession?.generation])
  useEffect(() => () => {
    const pending = pendingRestore.current
    if (pending) {
      window.clearTimeout(pending.timer)
      pending.reject(new Error('Play wurde geschlossen.'))
      pendingRestore.current = null
    }
  }, [])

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
            key={restoredSession?.generation ?? 0}
            ref={sceneRef}
            world={runtimeWorld}
            assets={playAssets}
            runPhysics
            runScripts
            showGameHud
            hudVisibility={hudVisibility}
            playMode
            fullscreenTargetRef={playHostRef}
            gameTesterRestore={restoredSession?.snapshot ?? null}
            gameTesterSourceWorld={world}
            onGameTesterRestored={onGameTesterRestored}
            gameTesterPaused={testerPaused}
            gameTesterSpeed={testerSpeed}
          />
          <PlayGameTesterControls hostRef={playHostRef} world={world} assets={playAssets}
            worldId={worldId} captureSnapshot={captureSnapshot} captureWithPreview={captureWithPreview}
            captureMoment={captureMoment} restoreCamera={restoreCamera}
            restore={restore} paused={testerPaused}
            restoring={restoring} onPausedChange={setTesterPaused}
            speed={testerSpeed} onSpeedChange={setTesterSpeed}
            onStep={() => sceneRef.current?.stepGameTesterTick() ?? false} />
        </ErrorBoundary>
      )}
    </div>
  )
}
