import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { SceneViewHandle } from '@/components/SceneView'
import {
  gameTesterWorldHash,
  type GameTesterCameraSnapshot,
  type GameTesterRestoreResult,
  type GameTesterSavePayload,
  type GameTesterSnapshot,
} from '@/gameTester/snapshot'
import type { GameTesterReportCaptureInput } from '@/gameTester/reports/types'
import { collectGameTesterDiagnostics } from '@/gameTester/reports/diagnostics'
import { sanitizeGameTesterReportSnapshot } from '@/gameTester/reports/privacy'
import { gameTesterScreenshotThumbnail } from '@/gameTester/saves/thumbnail'
import { GAME_TESTER_SPEED_DEFAULT, type GameTesterSpeedFactor } from '@/runtime/sceneFrameLoop'
import { resolveHudVisibility } from '@/runtime/hudVisibility'
import type { RennWorld } from '@/types/world'
import { collectReferencedAssetIds } from '@/utils/collectReferencedAssetIds'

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
  reject: (error: Error) => void
  timer: number
  generation: number
  paused: boolean
  recoveredWorld: boolean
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

  const captureSnapshot = useCallback((): GameTesterSavePayload['snapshot'] | null => {
    if (restoring) return null
    const snapshot = sceneRef.current?.captureGameTesterSnapshot(worldId ?? undefined) ?? null
    if (snapshot && !snapshot.worldId) snapshot.worldId = `document:${snapshot.worldHash}`
    return snapshot
  }, [restoring, sceneRef, worldId])

  const captureWithPreview = useCallback(async (): Promise<{ payload: GameTesterSavePayload; preview: string | null }> => {
    if (restoring) throw new Error('The game is being restored.')
    const moment = await sceneRef.current?.captureGameTesterMoment(worldId ?? undefined)
    if (!moment) throw new Error('The game is not ready to save.')
    const snapshot = moment.snapshot
    if (!snapshot.worldId) snapshot.worldId = `document:${snapshot.worldHash}`
    const capturedWorld = structuredClone(world)
    if (gameTesterWorldHash(capturedWorld) !== snapshot.worldHash) throw new Error('Die Ausgangswelt wurde während der Aufnahme geändert. Bitte versuche es erneut.')
    const referenced = collectReferencedAssetIds(capturedWorld)
    const preview = await gameTesterScreenshotThumbnail(moment.screenshot).catch(() => null)
    return { payload: { world: capturedWorld, assets: new Map([...assets].filter(([id]) => referenced.has(id))), snapshot }, preview }
  }, [assets, restoring, sceneRef, world, worldId])

  const captureMoment = useCallback(async (): Promise<GameTesterReportCaptureInput> => {
    if (restoring) throw new Error('The game is being restored.')
    const moment = await sceneRef.current?.captureGameTesterMoment(worldId ?? undefined)
    if (!moment) throw new Error('The game is not ready to capture.')
    if (!moment.snapshot.worldId) moment.snapshot.worldId = `document:${moment.snapshot.worldHash}`
    const snapshot = sanitizeGameTesterReportSnapshot(moment.snapshot)
    const capturedWorld = structuredClone(world)
    if (gameTesterWorldHash(capturedWorld) !== snapshot.worldHash) throw new Error('Die Ausgangswelt wurde während der Aufnahme geändert. Bitte versuche es erneut.')
    if (!moment.screenshot) snapshot.diagnostics.unsupported.push('The game canvas screenshot was unavailable.')
    const referenced = collectReferencedAssetIds(capturedWorld)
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
    return { payload: { world: capturedWorld, assets: new Map([...assets].filter(([id]) => referenced.has(id))), snapshot },
      screenshot: moment.screenshot, diagnostics, hud }
  }, [assets, restoring, sceneRef, world, worldId])

  const restoreCamera = useCallback((camera: GameTesterCameraSnapshot) =>
    sceneRef.current?.restoreGameTesterCamera(camera) ?? false, [sceneRef])

  const restore = useCallback(async (payload: GameTesterSavePayload, loadPaused: boolean): Promise<GameTesterRestoreResult> => {
    if (pendingRestore.current) throw new Error('Ein Spielstand wird bereits geladen.')
    if (payload.snapshot.version !== 1) {
      throw new Error('Spielstand und Ausgangswelt passen nicht zusammen.')
    }
    const savedWorldMatches = gameTesterWorldHash(payload.world) === payload.snapshot.worldHash
    const recoveredWorld = !savedWorldMatches && gameTesterWorldHash(world) === payload.snapshot.worldHash
    if (!savedWorldMatches && !recoveredWorld) throw new Error('Spielstand und Ausgangswelt passen nicht zusammen.')
    // The Builder replaces its editor document, so ask first and keep everything untouched when declined.
    if (confirmRestore && !await confirmRestore()) {
      throw new Error('Das Laden wurde abgebrochen. Die Welt im Editor bleibt unverändert.')
    }
    return await new Promise<GameTesterRestoreResult>((resolve, reject) => {
      const generation = ++generationRef.current
      const timer = window.setTimeout(() => {
        pendingRestore.current = null
        resetFailedRestore()
        reject(new Error('Laden dauerte zu lange. Die Ausgangswelt wurde pausiert neu geladen.'))
      }, RESTORE_TIMEOUT_MS)
      pendingRestore.current = { resolve, reject, timer, generation, paused: loadPaused, recoveredWorld }
      setRestoring(true)
      onPausedChange(true)
      const documentToApply: GameTesterDocument = recoveredWorld
        ? { world, assets: new Map([...payload.assets, ...assets]) }
        : { world: payload.world, assets: payload.assets }
      setRestored({
        document: applyDocument ? null : documentToApply,
        snapshot: payload.snapshot,
        generation,
        worldId: payload.snapshot.worldId,
      })
      applyDocument?.(documentToApply)
    })
  }, [applyDocument, assets, confirmRestore, onPausedChange, resetFailedRestore, world])

  const onSceneRestored = useCallback((result: GameTesterRestoreResult) => {
    const pending = pendingRestore.current
    if (!pending || pending.generation !== restored?.generation) return
    window.clearTimeout(pending.timer)
    pendingRestore.current = null
    if (result.ok) {
      setRestoring(false)
      onPausedChange(pending.paused)
      setRestored((previous) => (previous ? { ...previous, snapshot: null } : previous))
      pending.resolve(pending.recoveredWorld
        ? { ...result, warnings: [...result.warnings, 'Die gespeicherte Ausgangswelt war beschädigt. Die passende aktuell geladene Welt wurde verwendet.'] }
        : result)
    } else {
      resetFailedRestore()
      pending.reject(new Error(`${result.warnings.join(' ')} Die Ausgangswelt wurde pausiert neu geladen.`))
    }
  }, [onPausedChange, resetFailedRestore, restored?.generation])

  const step = useCallback(() => sceneRef.current?.stepGameTesterTick() ?? false, [sceneRef])

  useEffect(() => () => {
    const pending = pendingRestore.current
    if (pending) {
      window.clearTimeout(pending.timer)
      pending.reject(new Error('The game tester was closed.'))
      pendingRestore.current = null
    }
  }, [])

  return {
    open, setOpen, toggle, paused, setPaused: onPausedChange, speed, setSpeed, restoring,
    world, assets, worldId,
    generation: restored?.generation ?? 0,
    snapshot: restored?.snapshot ?? null,
    onSceneRestored,
    captureSnapshot, captureWithPreview, captureMoment, restoreCamera, restore, step,
  }
}

export default useGameTesterSession
