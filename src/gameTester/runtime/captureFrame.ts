import type { PerspectiveCamera } from 'three'
import type { HudVisibility } from '@/runtime/hudVisibility'
import type { GameTesterSavePayload, GameTesterSnapshot } from '../snapshot'
import { GameTesterEventBuffer, type GameTesterRuntimeLog } from '../reports/diagnostics'

export interface GameTesterCapturedHud {
  score: number
  damage: number
  speedMs: number
  wheelAngle: number
  visibility: HudVisibility
}

interface FrameState {
  snapshot: GameTesterSnapshot
  document: Pick<GameTesterSavePayload, 'world' | 'assets'>
  hud?: GameTesterCapturedHud
  frameTimesMs?: number[]
  fps?: number | null
  logs?: GameTesterRuntimeLog[]
}

export interface GameTesterMoment extends FrameState {
  screenshot: Blob | null
  warnings: string[]
}

/** Bounded game-only telemetry, kept independently of the visible frame stats panel. */
export class GameTesterFrameMetrics {
  private readonly intervals: number[] = []
  private readonly events = new GameTesterEventBuffer()

  recordInterval(ms: number): void {
    if (!Number.isFinite(ms) || ms <= 0) return
    this.intervals.push(Math.min(ms, 60_000))
    if (this.intervals.length > 120) this.intervals.shift()
  }

  recordError(system: 'physics' | 'script', tick: number): void {
    this.events.push({ system, tick, level: 'error', event: 'error' })
  }

  snapshot(): Pick<FrameState, 'frameTimesMs' | 'fps' | 'logs'> {
    const frameTimesMs = [...this.intervals]
    const durationMs = frameTimesMs.reduce((sum, interval) => sum + interval, 0)
    return {
      frameTimesMs, fps: durationMs > 0 ? 1000 * frameTimesMs.length / durationMs : null,
      logs: this.events.getEntries(),
    }
  }

  clear(): void {
    this.intervals.length = 0
    this.events.clear()
  }
}

type CaptureState = (camera: PerspectiveCamera) => FrameState | null
interface CanvasCapture {
  screenshot: Blob | null
  warnings: string[]
}

type EncodeCanvas = (canvas: HTMLCanvasElement) => Promise<CanvasCapture>

const SCREENSHOT_TIMEOUT_MS = 10_000
const SCREENSHOT_WARNINGS = ['HTML HUD, CSS labels and game tester panels are excluded from the canvas PNG. HUD values are stored separately when visible.']

/** Copy the framebuffer immediately, before the next rAF can clear the GPU canvas. */
export function captureGameTesterCanvas(canvas: HTMLCanvasElement): Promise<CanvasCapture> {
  const warnings = [...SCREENSHOT_WARNINGS]
  if (canvas.dataset.renderer === 'webgpu') warnings.push('WebGPU canvas capture depends on browser GPU readback support.')
  try {
    if (!canvas.width || !canvas.height) throw new Error('Canvas has no drawable area')
    const copy = document.createElement('canvas')
    copy.width = canvas.width
    copy.height = canvas.height
    const context = copy.getContext('2d')
    if (!context) throw new Error('Could not create screenshot bitmap')
    // Canvas pixels are copied synchronously. PNG compression happens on the
    // detached bitmap, which no subsequent simulation or render can mutate.
    context.drawImage(canvas, 0, 0)
    return new Promise(resolve => {
      let complete = false
      const finish = (screenshot: Blob | null, error?: string): void => {
        if (complete) return
        complete = true
        clearTimeout(timeout)
        copy.width = 0
        copy.height = 0
        resolve({ screenshot, warnings: error ? [...warnings, error] : warnings })
      }
      const timeout = setTimeout(() => finish(null, 'PNG encoding timed out.'), SCREENSHOT_TIMEOUT_MS)
      try {
        copy.toBlob(blob => finish(blob, blob ? undefined : 'The canvas could not be encoded as PNG.'), 'image/png')
      } catch (error) {
        finish(null, `PNG encoding failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
  } catch (error) {
    return Promise.resolve({ screenshot: null, warnings: [...warnings, `Screenshot capture failed: ${error instanceof Error ? error.message : String(error)}`] })
  }
}

interface PendingCapture {
  capture: CaptureState
  resolve: (result: GameTesterMoment) => void
  reject: (error: Error) => void
  timeout: ReturnType<typeof setTimeout>
}

/** One queue per SceneView. State and pixel copy are sampled in the render callback's same call stack. */
export class GameTesterFrameCaptureQueue {
  private pending: PendingCapture[] = []

  constructor(private readonly encodeCanvas: EncodeCanvas = captureGameTesterCanvas, private readonly timeoutMs = SCREENSHOT_TIMEOUT_MS) {}

  get hasPending(): boolean { return this.pending.length > 0 }

  request(capture: CaptureState): Promise<GameTesterMoment> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending = this.pending.filter(request => request.timeout !== timeout)
        reject(new Error('No rendered game frame arrived before the capture deadline.'))
      }, this.timeoutMs)
      this.pending.push({ capture, resolve, reject, timeout })
    })
  }

  capture(canvas: HTMLCanvasElement, camera: PerspectiveCamera): void {
    if (!this.hasPending) return
    const requests = this.pending.splice(0)
    const captures: { request: PendingCapture; state: FrameState }[] = []
    for (const request of requests) {
      clearTimeout(request.timeout)
      try {
        const state = request.capture(camera)
        if (!state) throw new Error('The game runtime is not ready to capture.')
        captures.push({ request, state })
      } catch (error) {
        request.reject(error instanceof Error ? error : new Error(String(error)))
      }
    }
    if (!captures.length) return
    // Invoke immediately, in the same frame as the snapshot. Multiple requests
    // share one immutable screenshot because they refer to the same render.
    let encoded: Promise<CanvasCapture>
    try { encoded = this.encodeCanvas(canvas) }
    catch (error) { encoded = Promise.reject(error) }
    const finish = (result: CanvasCapture): void => {
      for (const { request, state } of captures) request.resolve({ ...state, screenshot: result.screenshot, warnings: [...result.warnings] })
    }
    void encoded.then(finish, error => finish({ screenshot: null, warnings: [`Screenshot capture failed: ${error instanceof Error ? error.message : String(error)}`] }))
  }

  cancelPending(reason = 'The scene was closed or reloaded before the screenshot frame arrived.'): void {
    for (const request of this.pending.splice(0)) {
      clearTimeout(request.timeout)
      request.reject(new Error(reason))
    }
  }
}
