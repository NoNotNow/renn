import { claimPointer, releasePointer } from '@/input/pointerClaims'
import type { Vec3 } from '@/types/world'
import { paintTextureBlob } from '@/utils/texturePaint'

/** Default brush radius in texture pixels (Builder paint tool). */
export const TEXTURE_PAINT_RADIUS_PX = 6

/** Min/max brush radius in texture pixels (Builder UI slider). */
export const TEXTURE_BRUSH_RADIUS_MIN = 1
export const TEXTURE_BRUSH_RADIUS_MAX = 800

export const DEFAULT_TEXTURE_BRUSH_RGBA: readonly [number, number, number, number] = [0.12, 0.12, 0.14, 1]
export const DEFAULT_TEXTURE_BRUSH_RGB: Vec3 = [0.12, 0.12, 0.14]

export interface TexturePaintStrokePayload {
  entityId: string
  mapAssetId: string
  newBlob: Blob
}

type Source = { mapAssetId: string; blob: Blob; originalAssetId?: string }
type CommittedSource = Source & { entityId: string; originalAssetId: string }
type Uv = { x: number; y: number }

export interface ViewportPaintOptions {
  getAssets: () => Map<string, Blob>
  getBrushRgba: () => readonly [number, number, number, number]
  getBrushRadiusPx?: () => number
  /** Paint this layer asset when provided, otherwise use the entity's material map. */
  getPaintTargetAssetId?: (entityId: string) => string | null
  /** Provision a paintable texture when the selected entity has no paint source yet. */
  prepareWorldPaintStroke?: (entityId: string) => Promise<Source | null>
  pushUndoBeforePaintStroke: () => void
  /** Return the written asset ID if it can differ from the source. */
  onStrokeEnd: (payload: TexturePaintStrokePayload) => string | void | Promise<string | void>
}

interface Stroke {
  pointerId: number
  entityId: string
  source?: Source
  pendingUv?: Uv
  inFlight?: Promise<void>
  frame?: number
  ready?: Promise<void>
  queued: boolean
  ended: boolean
}

export function createViewportPaintStroke(canvas: HTMLElement, options: ViewportPaintOptions) {
  let stroke: Stroke | null = null
  let finalizing: Promise<CommittedSource | undefined> | null = null
  let disposed = false

  const release = (current: Stroke): void => {
    current.ended = true
    releasePointer(current.pointerId)
    if (canvas.hasPointerCapture?.(current.pointerId)) {
      canvas.releasePointerCapture(current.pointerId)
    }
    if (current.frame !== undefined) window.cancelAnimationFrame(current.frame)
    current.frame = undefined
  }

  const dab = (source: Source, uv: Uv): Promise<void> => {
    const radius = Math.round(options.getBrushRadiusPx?.() ?? TEXTURE_PAINT_RADIUS_PX)
    return paintTextureBlob(source.blob, {
      u: uv.x,
      v: uv.y,
      radiusPx: Number.isFinite(radius)
        ? Math.min(TEXTURE_BRUSH_RADIUS_MAX, Math.max(TEXTURE_BRUSH_RADIUS_MIN, radius))
        : TEXTURE_PAINT_RADIUS_PX,
      color: options.getBrushRgba() ?? DEFAULT_TEXTURE_BRUSH_RGBA,
    }).then((blob) => {
      source.blob = blob
    }).catch((err) => {
      console.error('[texture paint]', err)
    })
  }

  const schedule = (current: Stroke): void => {
    if (current.ended || !current.pendingUv || current.inFlight || current.frame !== undefined) return
    current.frame = window.requestAnimationFrame(() => {
      current.frame = undefined
      const { source, pendingUv } = current
      if (stroke === current && source && pendingUv) {
        current.pendingUv = undefined
        paint(current, source, pendingUv)
      }
    })
  }

  const paint = (current: Stroke, source: Source, uv: Uv): void => {
    current.inFlight = dab(source, uv).then(() => {
      current.inFlight = undefined
      if (stroke === current) schedule(current)
    })
  }

  const start = (
    pointerId: number,
    entityId: string,
    uv: Uv,
    getMaterialMap: () => string | undefined,
    isValid: () => boolean,
  ): void => {
    if (stroke || disposed) return
    const getSource = (previous?: CommittedSource): Source | undefined => {
      const mapAssetId = options.getPaintTargetAssetId?.(entityId) ?? getMaterialMap()
      // The write callback can complete before React publishes the updated assets and world.
      if (
        previous?.entityId === entityId &&
        (!mapAssetId || mapAssetId === previous.originalAssetId || mapAssetId === previous.mapAssetId)
      ) {
        return {
          mapAssetId: previous.mapAssetId,
          blob: previous.blob,
          originalAssetId: previous.originalAssetId,
        }
      }
      const blob = mapAssetId ? options.getAssets().get(mapAssetId) : undefined
      return mapAssetId && blob ? { mapAssetId, blob } : undefined
    }
    const previousCommit = finalizing
    const existingSource = previousCommit ? undefined : getSource()
    if (!previousCommit && !existingSource && !options.prepareWorldPaintStroke) return

    const current: Stroke = { pointerId, entityId, queued: !!previousCommit, ended: false }
    stroke = current
    // The host checks ownership as pointerdown bubbles, even if preparation is still pending.
    claimPointer(pointerId)
    try {
      canvas.setPointerCapture(pointerId)
    } catch {
      /* ignore */
    }

    current.ready = (async () => {
      try {
        const previous = previousCommit ? await previousCommit : undefined
        if (disposed) return
        let source = previousCommit ? getSource(previous) : existingSource
        if (!source && !current.ended) {
          source = (await options.prepareWorldPaintStroke?.(entityId)) ?? undefined
          if (current.ended || disposed) return
        }
        if (!source || !isValid()) {
          if (stroke === current) {
            release(current)
            stroke = null
          }
          return
        }
        options.pushUndoBeforePaintStroke()
        current.source = source
        paint(current, source, uv)
      } catch (err) {
        if (stroke === current) {
          release(current)
          stroke = null
        }
        console.error('[texture paint]', err)
      }
    })()
  }

  const move = (pointerId: number, uv: Uv): void => {
    if (stroke?.pointerId !== pointerId || stroke.ended) return
    stroke.pendingUv = uv
    if (stroke.source) schedule(stroke)
  }

  const end = (pointerId: number): void => {
    const current = stroke
    if (current?.pointerId !== pointerId || current.ended) return
    release(current)
    stroke = null
    if (!current.source && !current.queued) return

    const commit = (async () => {
      try {
        await current.ready
        await current.inFlight
        const { source, pendingUv } = current
        if (!source || disposed) return
        if (pendingUv) await dab(source, pendingUv)
        if (disposed) return
        const writtenAssetId = await options.onStrokeEnd({
          entityId: current.entityId,
          mapAssetId: source.mapAssetId,
          newBlob: source.blob,
        })
        return {
          entityId: current.entityId,
          originalAssetId: source.originalAssetId ?? source.mapAssetId,
          mapAssetId: writtenAssetId ?? source.mapAssetId,
          blob: source.blob,
        }
      } catch (err) {
        console.error('[texture paint]', err)
      }
    })()
    finalizing = commit
    void commit.then(() => {
      if (finalizing === commit) finalizing = null
    })
  }

  return {
    start,
    move,
    end,
    getEntityId: (pointerId: number) => stroke?.pointerId === pointerId && !stroke.ended ? stroke.entityId : undefined,
    dispose: () => {
      disposed = true
      if (stroke && !stroke.ended) release(stroke)
      stroke = null
    },
  }
}
