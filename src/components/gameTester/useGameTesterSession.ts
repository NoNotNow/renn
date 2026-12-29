import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { SceneViewHandle } from '@/components/SceneView'
import {
  type GameTesterCameraSnapshot,
  type GameTesterRestoreResult,
  type GameTesterSavePayload,
  type GameTesterSnapshot,
} from '@/gameTester/snapshot'
import { ensureGameTesterSnapshotWorldId, prepareGameTesterDocumentCapture } from '@/gameTester/captureDocument'
import type { GameTesterReportCaptureInput } from '@/gameTester/reports/types'
import { collectGameTesterDiagnostics } from '@/gameTester/reports/diagnostics'
import { gameTesterScreenshotThumbnail } from '@/gameTester/saves/thumbnail'
import { GAME_TESTER_SPEED_DEFAULT, type GameTesterSpeedFactor } from '@/runtime/sceneFrameLoop'
import { resolveHudVisibility } from '@/runtime/hudVisibility'
import { gameTesterMessage } from '@/gameTester/german'
import type { RennWorld } from '@/types/world'

/** A world document plus the assets it references — the unit a restore swaps in. */
export interface GameTesterDocument {
  world: RennWorld
  assets: Map<string, Blob>
}

export interface GameTesterSessionOptions {
  sceneRef: RefObject<SceneViewHandle>
  /**
   * Document the scene renders while no restore is mounted (Play: the session/URL world, Builder: the editor
   * document). The hook reports the effective one through `world` / `assets` / `worldId`.
   */
  world: RennWorld
  assets: Map<string, Blob>
  /** World id of that document (project or example id). `null` lets saves fall back to the content hash. */
  worldId: string | null
  /** The host simulation is held ("pausiert"). Play keeps its own tester pause, the Builder maps it to gameFrozen. */
  paused: boolean
  onPausedChange: (paused: boolean) => void
  /**
   * Apply a restored document. When omitted the hook owns it and exposes it through `world` / `assets` plus the
   * `generation` remount key (Play re-keys `<SceneView>`). The Builder replaces the editor document instead, so
   * the scene rebuild comes from its own world update (`applyEditorSnapshot`).
   */
  applyDocument?: (document: GameTesterDocument) => void
  /**
   * Ask before a restore replaces the document. Resolving `false` aborts the restore without applying anything;
   * the awaiting caller gets a plain German message instead of a half-applied session.
   */
  confirmRestore?: () => boolean | Promise<boolean>
}

/** Shared game tester session: panel state, capture helpers and the restore state machine. */
export interface GameTesterSession {
  /** Panel visibility. The tester starts closed and adds no behaviour then. */
  open: boolean
  setOpen: (open: boolean) => void
  toggle: () => void
  paused: boolean
  setPaused: (paused: boolean) => void
  /** Zeitlupe factor; 1x by default. The panel resets it when it closes. */
  speed: GameTesterSpeedFactor
  setSpeed: (speed: GameTesterSpeedFactor) => void
  /** A save or retest original is being mounted; captures and steps wait for it. */
  restoring: boolean
  /** Effective document: the restored source world after a load, otherwise the host document. */
  world: RennWorld
  assets: Map<string, Blob>
  worldId: string | null
  /** Remount key for `<SceneView>` after a restore (only needed when the hook owns the document). */
  generation: number
  /** Read the current generation even from an asynchronous callback. */
  getRestoreGeneration: () => number
  /** Snapshot to apply in the next scene build (`<SceneView gameTesterRestore>`). */
  snapshot: GameTesterSnapshot | null
  onSceneRestored: (result: GameTesterRestoreResult) => void
  captureSnapshot: () => GameTesterSavePayload['snapshot'] | null
  captureWithPreview: () => Promise<{ payload: GameTesterSavePayload; preview: string | null }>
  captureMoment: () => Promise<GameTesterReportCaptureInput>
  restoreCamera: (camera: GameTesterCameraSnapshot) => boolean
  restore: (payload: GameTesterSavePayload, paused: boolean) => Promise<GameTesterRestoreResult>
  /** Schritt: advance exactly one fixed simulation tick. */
  step: () => boolean
}

interface RestoredSession {
  /** Hook-owned document; `null` when the host applies it itself. */
  document: GameTesterDocument | null
  snapshot: GameTesterSnapshot | null
  generation: number
  worldId: string | null
}

interface PendingRestore {
  resolve: (result: GameTesterRestoreResult) => void
  reject: (error: unknown) => void
  timer: number | null
  generation: number | null
  paused: boolean
}

const RESTORE_TIMEOUT_MS = 60_000

/**
 * One session for the optional game tester, shared by Play and the Builder. It neither renders anything nor
 * touches a scene by itself: the host passes its scene ref and document, and decides how a restored document
 * reaches the scene (`applyDocument`). Everything the panel and `<SceneView>` need comes back in the result.
 */
export function useGameTesterSession({
  sceneRef,
  world: baseWorld,
  assets: baseAssets,
  worldId: baseWorldId,
  paused,
  onPausedChange,
  applyDocument,
  confirmRestore,
}: GameTesterSessionOptions): GameTesterSession {
  const [open, setOpen] = useState(false)
  const [speed, setSpeed] = useState<GameTesterSpeedFactor>(GAME_TESTER_SPEED_DEFAULT)
  const [restoring, setRestoring] = useState(false)
  const [restored, setRestored] = useState<RestoredSession | null>(null)
  const generationRef = useRef(0)
  const pendingRestore = useRef<PendingRestore | null>(null)

  const world = restored?.document?.world ?? baseWorld
  const assets = restored?.document?.assets ?? baseAssets
  const worldId = restored ? restored.worldId : baseWorldId

  const toggle = useCallback(() => {
    setOpen((isOpen) => !isOpen)
    if (document.pointerLockElement) document.exitPointerLock?.()
  }, [])

  const resetFailedRestore = useCallback(() => {
    onPausedChange(true)
    setRestoring(false)
    // Play re-keys its scene with the new generation, which reloads the source world paused.
    const generation = ++generationRef.current
    setRestored((previous) => (previous ? { ...previous, snapshot: null, generation } : previous))
  }, [onPausedChange])

  const releaseRestore = useCallback((pending: PendingRestore): boolean => {
    if (pendingRestore.current !== pending) return false
    pendingRestore.current = null
    if (pending.timer !== null) window.clearTimeout(pending.timer)
    return true
  }, [])

  const captureSnapshot = useCallback((): GameTesterSavePayload['snapshot'] | null => {
    if (restoring) return null
    const snapshot = sceneRef.current?.captureGameTesterSnapshot(worldId ?? undefined) ?? null
    if (snapshot) ensureGameTesterSnapshotWorldId(snapshot)
    return snapshot
  }, [restoring, sceneRef, worldId])

  const captureWithPreview = useCallback(async (): Promise<{ payload: GameTesterSavePayload; preview: string | null }> => {
    if (restoring) throw new Error('The game is being restored.')
    const moment = await sceneRef.current?.captureGameTesterMoment(worldId ?? undefined)
    if (!moment) throw new Error('The game is not ready to save.')
    const capture = prepareGameTesterDocumentCapture(moment, 'save')
    const preview = await gameTesterScreenshotThumbnail(moment.screenshot).catch(() => null)
    return { payload: capture.finish(), preview }
  }, [restoring, sceneRef, worldId])

  const captureMoment = useCallback(async (): Promise<GameTesterReportCaptureInput> => {
    if (restoring) throw new Error('The game is being restored.')
    const moment = await sceneRef.current?.captureGameTesterMoment(worldId ?? undefined)
    if (!moment) throw new Error('The game is not ready to capture.')
    const capture = prepareGameTesterDocumentCapture(moment, 'report')
    const { snapshot } = capture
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
    return { payload: capture.finish(),
      screenshot: moment.screenshot, diagnostics, hud }
  }, [restoring, sceneRef, worldId])

  const restoreCamera = useCallback((camera: GameTesterCameraSnapshot) =>
    sceneRef.current?.restoreGameTesterCamera(camera) ?? false, [sceneRef])

  const restore = useCallback(async (payload: GameTesterSavePayload, loadPaused: boolean): Promise<GameTesterRestoreResult> => {
    if (pendingRestore.current) throw new Error('Ein Spielstand wird bereits geladen.')
    return await new Promise<GameTesterRestoreResult>((resolve, reject) => {
      const pending: PendingRestore = { resolve, reject, timer: null, generation: null, paused: loadPaused }
      pendingRestore.current = pending
      async function confirmAndStart() {
        try {
          // Reserve the restore while asking, but leave the editor and simulation untouched until acceptance.
          if (confirmRestore && !await confirmRestore()) {
            throw new Error('Das Laden wurde abgebrochen. Die Welt im Editor bleibt unverändert.')
          }
          if (pendingRestore.current !== pending) return

          const generation = ++generationRef.current
          pending.generation = generation
          pending.timer = window.setTimeout(() => {
            if (!releaseRestore(pending)) return
            resetFailedRestore()
            reject(new Error('Laden dauerte zu lange. Die Ausgangswelt wurde pausiert neu geladen.'))
          }, RESTORE_TIMEOUT_MS)
          setRestoring(true)
          onPausedChange(true)
          const documentToApply: GameTesterDocument = { world: payload.world, assets: payload.assets }
          setRestored({
            document: applyDocument ? null : documentToApply,
            snapshot: payload.snapshot,
            generation,
            worldId: payload.snapshot.worldId,
          })
          applyDocument?.(documentToApply)
        } catch (error) {
          if (!releaseRestore(pending)) return
          if (pending.generation !== null) resetFailedRestore()
          reject(error)
        }
      }
      void confirmAndStart()
    })
  }, [applyDocument, confirmRestore, onPausedChange, releaseRestore, resetFailedRestore])

  const onSceneRestored = useCallback((result: GameTesterRestoreResult) => {
    const pending = pendingRestore.current
    if (!pending || pending.generation !== restored?.generation || !releaseRestore(pending)) return
    if (result.fatal) {
      resetFailedRestore()
      const detail = result.warnings[0] ? ` ${gameTesterMessage(result.warnings[0])}` : ''
      pending.reject(new Error(`Das Spiel konnte den Spielstand nicht laden. Die Welt wurde pausiert neu geladen.${detail}`))
      return
    }
    setRestoring(false)
    onPausedChange(pending.paused)
    setRestored((previous) => (previous ? { ...previous, snapshot: null } : previous))
    pending.resolve({ ...result, ok: true })
  }, [onPausedChange, releaseRestore, resetFailedRestore, restored?.generation])

  const step = useCallback(() => sceneRef.current?.stepGameTesterTick() ?? false, [sceneRef])
  const getRestoreGeneration = useCallback(() => generationRef.current, [])

  useEffect(() => () => {
    const pending = pendingRestore.current
    if (pending && releaseRestore(pending)) {
      pending.reject(new Error('The game tester was closed.'))
    }
  }, [releaseRestore])

  return {
    open, setOpen, toggle, paused, setPaused: onPausedChange, speed, setSpeed, restoring,
    world, assets, worldId,
    generation: restored?.generation ?? 0,
    getRestoreGeneration,
    snapshot: restored?.snapshot ?? null,
    onSceneRestored,
    captureSnapshot, captureWithPreview, captureMoment, restoreCamera, restore, step,
  }
}

export default useGameTesterSession
