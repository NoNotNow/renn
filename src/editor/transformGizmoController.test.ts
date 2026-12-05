import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { isPointerClaimed } from '@/input/pointerClaims'
import { paintTextureBlob } from '@/utils/texturePaint'
import type { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import type { Entity } from '@/types/world'
import {
  averageUnlockedSelectionWorldPosition,
  clampGizmoScaleAxes,
  GIZMO_MIN_AXIS_SCALE,
  installBuilderPickAndGizmo,
} from './transformGizmoController'

vi.mock('@/utils/texturePaint', () => ({
  paintTextureBlob: vi.fn(async (blob: Blob) => blob),
}))

function entityStub(id: string, locked = false): Entity {
  return { id, locked } as Entity
}

describe('averageUnlockedSelectionWorldPosition', () => {
  it('returns mean position of unlocked selected entities', () => {
    const reg = {
      getPosition: (id: string) =>
        id === 'a' ? ([0, 0, 0] as const) : id === 'b' ? ([10, 0, 10] as const) : null,
    } as unknown as RenderItemRegistry
    const entities = [entityStub('a'), entityStub('b')]
    const getEntity = (id: string) => entities.find((e) => e.id === id)
    expect(averageUnlockedSelectionWorldPosition(reg, ['a', 'b'], getEntity)).toEqual([5, 0, 5])
  })

  it('omits locked entities', () => {
    const reg = {
      getPosition: (id: string) => (id === 'a' ? ([0, 0, 0] as const) : ([20, 0, 0] as const)),
    } as unknown as RenderItemRegistry
    const entities = [entityStub('a'), entityStub('b', true)]
    const getEntity = (id: string) => entities.find((e) => e.id === id)
    expect(averageUnlockedSelectionWorldPosition(reg, ['a', 'b'], getEntity)).toEqual([0, 0, 0])
  })

  it('returns null when no usable positions', () => {
    const reg = { getPosition: () => null } as unknown as RenderItemRegistry
    expect(averageUnlockedSelectionWorldPosition(reg, ['x'], () => entityStub('x'))).toBeNull()
  })
})

describe('clampGizmoScaleAxes', () => {
  it('leaves positive scales unchanged', () => {
    expect(clampGizmoScaleAxes(2, 0.5, 1)).toEqual([2, 0.5, 1])
  })

  it('clamps negative components to minimum', () => {
    expect(clampGizmoScaleAxes(-1, 2, 3)).toEqual([GIZMO_MIN_AXIS_SCALE, 2, 3])
    expect(clampGizmoScaleAxes(2, -0.5, 1)).toEqual([2, GIZMO_MIN_AXIS_SCALE, 1])
  })

  it('clamps zero to minimum', () => {
    expect(clampGizmoScaleAxes(0, 1, 1)).toEqual([GIZMO_MIN_AXIS_SCALE, 1, 1])
  })

  it('clamps mixed signs', () => {
    expect(clampGizmoScaleAxes(-2, 0, -0.1)).toEqual([
      GIZMO_MIN_AXIS_SCALE,
      GIZMO_MIN_AXIS_SCALE,
      GIZMO_MIN_AXIS_SCALE,
    ])
  })
})

describe('first texture paint stroke', () => {
  function setup() {
    const host = document.createElement('div')
    const canvas = document.createElement('canvas')
    host.appendChild(canvas)
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100))
    canvas.setPointerCapture = vi.fn()
    canvas.releasePointerCapture = vi.fn()

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(60, 1)
    camera.position.z = 5
    camera.updateMatrixWorld()
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2))
    mesh.userData.entityId = 'a'
    scene.add(mesh)

    const prepared = deferred<{ mapAssetId: string; blob: Blob } | null>()
    const assets = new Map<string, Blob>()
    const onStrokeEnd = vi.fn(
      ({ mapAssetId, newBlob }: { mapAssetId: string; newBlob: Blob }): string | void => {
        assets.set(mapAssetId, newBlob)
      },
    )
    const gizmo = installBuilderPickAndGizmo({
      scene,
      camera,
      domElement: canvas,
      getRegistry: () => null,
      getEntity: entityStub,
      getSelectedIds: () => ['a'],
      getGizmoMode: () => 'paint',
      onSelectEntity: vi.fn(),
      onPoseCommit: vi.fn(),
      setGizmoDragging: vi.fn(),
      texturePaint: {
        getAssets: () => assets,
        getPaintTargetAssetId: () => 'layer',
        getBrushRgba: () => [1, 0, 0, 1],
        prepareWorldPaintStroke: () => prepared.promise,
        pushUndoBeforePaintStroke: vi.fn(),
        onStrokeEnd,
      },
    })

    const pointer = (type: string, pointerId = 1, clientX = 50): void => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 50 })
      Object.defineProperties(event, {
        pointerId: { value: pointerId },
        pointerType: { value: 'touch' },
      })
      canvas.dispatchEvent(event)
    }

    return { ...gizmo, host, onStrokeEnd, pointer, prepared }
  }

  function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((settle) => { resolve = settle })
    return { promise, resolve }
  }

  it('claims the touch before the host sees pointerdown and keeps it through preparation', async () => {
    const test = setup()
    try {
      const claimAtHost = vi.fn(() => isPointerClaimed(1))
      test.host.addEventListener('pointerdown', claimAtHost)
      test.pointer('pointerdown')
      expect(claimAtHost).toHaveReturnedWith(true)

      const blob = new Blob()
      test.prepared.resolve({ mapAssetId: 'layer', blob })
      await test.prepared.promise
      expect(isPointerClaimed(1)).toBe(true)

      test.pointer('pointerup')
      expect(isPointerClaimed(1)).toBe(false)
      await vi.waitFor(() => {
        expect(test.onStrokeEnd).toHaveBeenCalledWith({ entityId: 'a', mapAssetId: 'layer', newBlob: blob })
      })
    } finally {
      test.dispose()
    }
  })

  it.each(['pointerup', 'pointercancel', 'dispose'])(
    'releases the claim on %s and ignores late preparation',
    async (end) => {
      const test = setup()
      try {
        test.pointer('pointerdown')
        test.pointer('pointerup', 2)
        expect(isPointerClaimed(1)).toBe(true)
        if (end === 'dispose') test.dispose()
        else test.pointer(end)
        expect(isPointerClaimed(1)).toBe(false)

        test.prepared.resolve({ mapAssetId: 'layer', blob: new Blob() })
        await test.prepared.promise
        expect(isPointerClaimed(1)).toBe(false)
        test.pointer('pointerup')
        expect(test.onStrokeEnd).not.toHaveBeenCalled()
      } finally {
        if (end !== 'dispose') test.dispose()
      }
    },
  )

  it('releases the claim when preparation finds no paintable texture', async () => {
    const test = setup()
    try {
      test.pointer('pointerdown')
      expect(isPointerClaimed(1)).toBe(true)
      test.prepared.resolve(null)
      await test.prepared.promise
      expect(isPointerClaimed(1)).toBe(false)
      expect(test.onStrokeEnd).not.toHaveBeenCalled()
    } finally {
      test.dispose()
    }
  })

  it('waits for the initial dab and applies the last movement to its result before committing', async () => {
    const test = setup()
    const initial = new Blob(['initial'])
    const first = new Blob(['first'])
    const last = new Blob(['last'])
    const firstDab = deferred<Blob>()
    const paint = vi.mocked(paintTextureBlob)
    paint.mockClear()
    paint.mockImplementationOnce(() => firstDab.promise).mockResolvedValueOnce(last)
    try {
      test.pointer('pointerdown')
      test.prepared.resolve({ mapAssetId: 'layer', blob: initial })
      await test.prepared.promise
      test.pointer('pointermove', 1, 60)
      test.pointer('pointerup')
      expect(paint).toHaveBeenCalledTimes(1)
      expect(test.onStrokeEnd).not.toHaveBeenCalled()
      firstDab.resolve(first)

      await vi.waitFor(() => {
        expect(paint).toHaveBeenCalledTimes(2)
        expect(paint).toHaveBeenNthCalledWith(2, first, expect.objectContaining({ u: expect.any(Number) }))
        expect(test.onStrokeEnd).toHaveBeenCalledWith({ entityId: 'a', mapAssetId: 'layer', newBlob: last })
      })
    } finally {
      test.dispose()
    }
  })

  it('claims a quick second tap and paints it on top of the first committed stroke', async () => {
    const test = setup()
    const initial = new Blob(['initial'])
    const first = new Blob(['first'])
    const second = new Blob(['second'])
    const firstDab = deferred<Blob>()
    const paint = vi.mocked(paintTextureBlob)
    paint.mockClear()
    paint.mockImplementationOnce(() => firstDab.promise).mockResolvedValueOnce(second)
    test.onStrokeEnd.mockReturnValueOnce('new-map')
    try {
      test.pointer('pointerdown')
      test.prepared.resolve({ mapAssetId: 'layer', blob: initial })
      await test.prepared.promise
      test.pointer('pointerup')
      test.pointer('pointerdown', 2)
      expect(isPointerClaimed(2)).toBe(true)
      test.pointer('pointerup', 2)
      expect(isPointerClaimed(2)).toBe(false)
      expect(paint).toHaveBeenCalledTimes(1)

      firstDab.resolve(first)
      await vi.waitFor(() => {
        expect(paint).toHaveBeenNthCalledWith(2, first, expect.anything())
        expect(test.onStrokeEnd).toHaveBeenNthCalledWith(2, {
          entityId: 'a',
          mapAssetId: 'new-map',
          newBlob: second,
        })
      })
    } finally {
      test.dispose()
    }
  })
})
