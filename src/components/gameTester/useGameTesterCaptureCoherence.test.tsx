import type { RefObject } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PerspectiveCamera } from 'three'
import type { SceneViewHandle } from '@/components/SceneView'
import { captureGameTesterDocument } from '@/gameTester/captureDocument'
import { GameTesterFrameCaptureQueue } from '@/gameTester/runtime/captureFrame'
import { gameTesterWorldHash, type GameTesterSnapshot } from '@/gameTester/snapshot'
import type { RennWorld } from '@/types/world'
import { useGameTesterSession } from './useGameTesterSession'

function makeWorld(id: string): RennWorld {
  return {
    version: '1.0', world: {}, entities: [{ id, material: { map: 'texture' } }],
  } as unknown as RennWorld
}

function snapshot(world: RennWorld, worldId?: string): GameTesterSnapshot {
  return {
    version: 1, worldId: worldId ?? null, worldHash: gameTesterWorldHash(world), buildId: null,
    capturedAt: new Date(0).toISOString(), camera: null, diagnostics: { unsupported: [] },
    simulation: { tick: 12, time: 0.2, entities: [], activeAvatarId: null, scripts: null },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Game Tester capture coherence', () => {
  it.each([
    ['save', false], ['save', true], ['report', false], ['report', true],
  ] as const)('captures the rendered document for %s when replacement is %s', async (kind, replace) => {
    const initial = makeWorld('initial')
    const initialAssets = new Map([['texture', new Blob(['initial'])]])
    let renderedWorld = initial
    let renderedAssets = initialAssets
    let finishEncoding!: (value: { screenshot: Blob; warnings: string[] }) => void
    const queue = new GameTesterFrameCaptureQueue(() => new Promise(resolve => { finishEncoding = resolve }))
    const handle = {
      captureGameTesterMoment: (worldId?: string) => queue.request(() => ({
        snapshot: snapshot(renderedWorld, worldId),
        document: captureGameTesterDocument(renderedWorld, renderedAssets),
      })),
    }
    const sceneRef = { current: handle } as unknown as RefObject<SceneViewHandle>
    const { result, rerender } = renderHook(({ world, assets }) => useGameTesterSession({
      sceneRef, world, assets, worldId: 'project:fixture', paused: false, onPausedChange: () => {},
    }), { initialProps: { world: initial, assets: initialAssets } })

    const png = new Blob(['frame pixels'], { type: 'image/png' })
    const frameAsset = new Blob(['frame texture'], { type: 'image/png' })
    const close = vi.fn()
    let finishPreview!: (bitmap: { width: number; height: number; close: () => void }) => void
    const decode = vi.fn(() => new Promise(resolve => { finishPreview = resolve }))
    vi.stubGlobal('createImageBitmap', decode)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,cHJldmlldw==')

    const pending = kind === 'save' ? result.current.captureWithPreview() : result.current.captureMoment()
    expect(queue.hasPending).toBe(true)

    // The world changes after the request but before the next rendered frame.
    if (replace) {
      renderedWorld = makeWorld('frame')
      renderedAssets = new Map([['texture', frameAsset]])
    } else {
      renderedWorld.entities[0]!.id = 'frame'
      renderedAssets.set('texture', frameAsset)
    }
    rerender({ world: renderedWorld, assets: renderedAssets })
    const frameHash = gameTesterWorldHash(renderedWorld)
    queue.capture(document.createElement('canvas'), new PerspectiveCamera())

    // Further changes while PNG compression is pending must not leak into the capture.
    renderedWorld.entities[0]!.id = 'after frame'
    renderedAssets.set('texture', new Blob(['after frame']))
    rerender({ world: renderedWorld, assets: renderedAssets })
    await act(async () => {
      finishEncoding({ screenshot: png, warnings: [] })
      await Promise.resolve()
    })

    if (kind === 'save') {
      await waitFor(() => expect(decode).toHaveBeenCalledWith(png))
      // Preview decoding may also outlive a project or asset-map replacement.
      renderedAssets.clear()
      rerender({ world: makeWorld('replacement'), assets: new Map() })
      finishPreview({ width: 640, height: 360, close })
    }
    const capture = await pending
    const { payload } = capture
    expect(payload.world.entities[0]?.id).toBe('frame')
    expect(payload.snapshot.worldHash).toBe(frameHash)
    expect(gameTesterWorldHash(payload.world)).toBe(frameHash)
    expect(payload.assets.get('texture')).toBe(frameAsset)
    expect([...payload.assets.keys()]).toEqual(['texture'])
    if (kind === 'save') {
      expect(capture).toMatchObject({ preview: 'data:image/jpeg;base64,cHJldmlldw==' })
      expect(close).toHaveBeenCalledOnce()
    } else {
      expect(capture).toMatchObject({ screenshot: png })
      expect(decode).not.toHaveBeenCalled()
    }
  })
})
