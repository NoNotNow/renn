import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'
import type { Entity } from '@/types/world'
import { resolveDistanceCullingSettings } from '@/types/world'
import type { CullingCamera } from '@/utils/screenSpaceCulling'
import { createRenderStats, resetRenderStats } from './renderStats'
import { RenderItem } from './renderItem'
import { createInstanceBatchManager, type InstanceBatch } from './instanceBatches'
import {
  LEGACY_CALL_VERTICAL_FOV_RAD,
  LEGACY_CALL_VIEWPORT_HEIGHT_PX,
  applyDistanceCullingPass,
  clearDistanceCullingPass,
  resolveMinScreenPixels,
  type CullingViewContext,
  type DistanceCullingSleepToggleState,
} from './renderItemRegistryDistanceCulling'

/** Reference view for the numbers below: 900 CSS px tall at 55 deg vertical FOV. */
const VIEWPORT_HEIGHT_PX = 900
const TAN_HALF_FOV = Math.tan(LEGACY_CALL_VERTICAL_FOV_RAD * 0.5)

const view: CullingViewContext = {
  viewportHeightPx: VIEWPORT_HEIGHT_PX,
  fovRadians: LEGACY_CALL_VERTICAL_FOV_RAD,
}

function cameraAt(
  x: number,
  y: number,
  z: number,
  opts?: { viewportHeightPx?: number; fovRadians?: number },
): CullingCamera {
  return {
    positionX: x,
    positionY: y,
    positionZ: z,
    fovRadians: opts?.fovRadians ?? view.fovRadians,
    viewportHeightPx: opts?.viewportHeightPx ?? view.viewportHeightPx,
  }
}

/**
 * Camera distance at which a sphere of `diameter` projects `pixels` tall:
 * `pixels = diameter * (viewportHeight / 2) / (surfaceDistance * tan(fov / 2))`.
 */
function centreDistanceForPixels(pixels: number, diameter = 1): number {
  const surface = (diameter * (VIEWPORT_HEIGHT_PX / 2)) / (pixels * TAN_HALF_FOV)
  return surface + diameter / 2
}

function makeItem(
  id: string,
  position: [number, number, number],
  opts?: {
    worldSize?: number
    cullingRadius?: number
    withBody?: boolean
    castShadow?: boolean
    visible?: boolean
  },
): RenderItem {
  const entity: Entity = {
    id,
    bodyType: opts?.withBody ? 'dynamic' : 'static',
    shape: { type: 'box', width: 1, height: 1, depth: 1 },
    position,
    ...(opts?.visible === false ? { visible: false } : {}),
  }
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
  mesh.position.set(...position)
  mesh.castShadow = opts?.castShadow === true
  if (opts?.visible === false) mesh.visible = false
  const body = opts?.withBody ? ({} as never) : null
  const item = new RenderItem(entity, mesh, body)
  item.worldSize = opts?.worldSize ?? 1
  item.cullingRadius = opts?.cullingRadius ?? (opts?.worldSize ?? 1) / 2
  return item
}

function mockPhysicsWorld() {
  return {
    disableBodyForCulling: vi.fn(),
    enableBodyFromCulling: vi.fn(),
  }
}

const defaultSettings = resolveDistanceCullingSettings(undefined)!

describe('renderItemRegistryDistanceCulling', () => {
  let culledSleepingForScripts: Set<string>
  let sleepToggle: DistanceCullingSleepToggleState

  beforeEach(() => {
    culledSleepingForScripts = new Set()
    sleepToggle = { lastSleepCulled: undefined }
  })

  it('culls distant mobile draws without sleeping physics or scripts, and restores them on toggle', () => {
    const far = makeItem('far', [300, 0, 0], { withBody: true })
    const near = makeItem('near', [5, 0, 0], { worldSize: 2 })
    const physics = mockPhysicsWorld()
    const settings = resolveDistanceCullingSettings({
      maxDistance: 1200, minScreenPixels: 0, sleepCulled: true,
    })!
    const run = (mobile: boolean) => applyDistanceCullingPass(
      [far, near], [cameraAt(0, 0, 0)], settings, view, physics as never,
      culledSleepingForScripts, sleepToggle, undefined, undefined, mobile,
    )
    run(true)
    expect(far.mobileRenderCulled).toBe(true)
    expect(far.distanceCulled).toBe(false)
    expect(far.mesh.visible).toBe(false)
    expect(near.mesh.visible).toBe(true)
    expect(physics.disableBodyForCulling).not.toHaveBeenCalled()
    expect(culledSleepingForScripts.size).toBe(0)
    run(false)
    expect(far.mesh.visible).toBe(true)
    expect(far.mobileRenderCulled).toBe(false)
  })

  it('restores mobile-only visibility when culling is cleared', () => {
    const far = makeItem('far', [300, 0, 0])
    applyDistanceCullingPass(
      [far], [cameraAt(0, 0, 0)], defaultSettings, view, null,
      culledSleepingForScripts, sleepToggle, undefined, undefined, true,
    )
    expect(far.mesh.visible).toBe(false)
    clearDistanceCullingPass([far], null, culledSleepingForScripts, sleepToggle)
    expect(far.mesh.visible).toBe(true)
    expect(far.renderCulled).toBe(false)
  })

  function pass(
    items: RenderItem[],
    cameras: readonly CullingCamera[],
    settings = defaultSettings,
    pw: ReturnType<typeof mockPhysicsWorld> | null = null,
    stats?: ReturnType<typeof createRenderStats>,
    passView: CullingViewContext = view,
  ): void {
    applyDistanceCullingPass(
      items,
      cameras,
      settings,
      passView,
      pw as never,
      culledSleepingForScripts,
      sleepToggle,
      stats,
    )
  }

  it('keeps a 1 m box at 60 m visible (regression: the 0.02 ratio rule hid it at ~20.7 px)', () => {
    const item = makeItem('near', [60, 0, 0])
    // The old rule: worldSize / distance = 1 / 60 = 0.0167 < 0.02 → hidden, though it covers ~14 px.
    expect(1 / 60).toBeLessThan(0.02)

    pass([item], [cameraAt(0, 0, 0)])

    expect(item.distanceCulled).toBe(false)
    expect(item.mesh.visible).toBe(true)
  })

  it('culls a 1 m box at 900 m (below 2 px, inside the hard cap)', () => {
    const item = makeItem('far', [900, 0, 0])
    expect(900).toBeLessThan(defaultSettings.maxDistance)

    pass([item], [cameraAt(0, 0, 0)])

    expect(item.distanceCulled).toBe(true)
    expect(item.mesh.visible).toBe(false)
  })

  it('keeps an object whose centre is beyond maxDistance when its sphere still reaches inside', () => {
    // Centre at 3000 m, maxDistance 2000, radius 1500 → nearest surface at 1500 m.
    const straddling = makeItem('straddling', [3000, 0, 0], { worldSize: 3000, cullingRadius: 1500 })
    pass([straddling], [cameraAt(0, 0, 0)])
    expect(straddling.distanceCulled).toBe(false)
  })

  it('keeps an object that surrounds the camera', () => {
    const surrounding = makeItem('surrounding', [0, 0, 0], { worldSize: 8000, cullingRadius: 4000 })
    pass([surrounding], [cameraAt(500, 0, 0)])
    expect(surrounding.distanceCulled).toBe(false)
    expect(surrounding.mesh.visible).toBe(true)
  })

  it('culls beyond the hard cap on the sphere surface distance', () => {
    const item = makeItem('outOfRange', [4000, 0, 0], { worldSize: 2, cullingRadius: 1 })
    pass([item], [cameraAt(0, 0, 0)])
    expect(item.distanceCulled).toBe(true)
  })

  it('shows the item again when the camera moves closer', () => {
    const item = makeItem('far', [1000, 0, 0])
    const cameras = [cameraAt(0, 0, 0)]
    pass([item], cameras)
    expect(item.distanceCulled).toBe(true)

    pass([item], [cameraAt(950, 0, 0)])
    expect(item.distanceCulled).toBe(false)
    expect(item.mesh.visible).toBe(true)
  })

  it('keeps authored invisible entities hidden after culling and clearing', () => {
    const item = makeItem('proxy', [1000, 0, 0], { visible: false })
    pass([item], [cameraAt(0, 0, 0)])
    expect(item.distanceCulled).toBe(true)

    pass([item], [cameraAt(1000, 0, 0)])
    expect(item.distanceCulled).toBe(false)
    expect(item.mesh.visible).toBe(false)

    pass([item], [cameraAt(0, 0, 0)])
    clearDistanceCullingPass([item], null, culledSleepingForScripts, sleepToggle)
    expect(item.mesh.visible).toBe(false)
  })

  it('does not chatter with hysteresis (400 frames of jitter, at most 2 flips)', () => {
    const item = makeItem('jitter', [centreDistanceForPixels(1.8), 0, 0])
    const near = centreDistanceForPixels(2.2)
    const far = centreDistanceForPixels(1.8)
    let flips = 0
    let wasCulled = item.distanceCulled

    for (let frame = 0; frame < 400; frame++) {
      item.mesh.position.x = frame % 2 === 0 ? far : near
      pass([item], [cameraAt(0, 0, 0)])
      if (item.distanceCulled !== wasCulled) flips++
      wasCulled = item.distanceCulled
    }

    expect(flips).toBeLessThanOrEqual(2)
  })

  it('chatters without hysteresis (hysteresisFraction: 0)', () => {
    const settings = resolveDistanceCullingSettings({
      maxDistance: 2000,
      minSizeDistanceRatio: 0.02,
      minScreenPixels: 2,
      hysteresisFraction: 0,
    })!
    const item = makeItem('jitter', [centreDistanceForPixels(1.8), 0, 0])
    const near = centreDistanceForPixels(2.2)
    const far = centreDistanceForPixels(1.8)
    let flips = 0
    let wasCulled = item.distanceCulled

    for (let frame = 0; frame < 400; frame++) {
      item.mesh.position.x = frame % 2 === 0 ? far : near
      pass([item], [cameraAt(0, 0, 0)], settings)
      if (item.distanceCulled !== wasCulled) flips++
      wasCulled = item.distanceCulled
    }

    expect(flips).toBeGreaterThan(50)
  })

  it('freezes physics and registers script skip exactly for culled entities (sleepCulled)', () => {
    const pw = mockPhysicsWorld()
    const settings = resolveDistanceCullingSettings({
      maxDistance: 2000,
      minSizeDistanceRatio: 0.02,
      minScreenPixels: 2,
      sleepCulled: true,
    })!
    const near = makeItem('near', [5, 0, 0], { withBody: true })
    const far = makeItem('far', [900, 0, 0], { withBody: true })
    const farStatic = makeItem('farStatic', [900, 10, 0])

    pass([near, far, farStatic], [cameraAt(0, 0, 0)], settings, pw)

    expect(pw.disableBodyForCulling).toHaveBeenCalledTimes(1)
    expect(pw.disableBodyForCulling).toHaveBeenCalledWith('far')
    expect(near.distanceCullingPhysicsFrozen).toBe(false)
    expect(far.distanceCullingPhysicsFrozen).toBe(true)
    expect(farStatic.distanceCullingPhysicsFrozen).toBe(false)
    // The script-skip set is exactly the culled-and-sleeping set: culled entities, body or not
    // (a bodiless culled entity still has scripts that must not run).
    expect([...culledSleepingForScripts].sort()).toEqual(['far', 'farStatic'])
    expect(sleepToggle.lastSleepCulled).toBe(true)
  })

  it('unfreezes bodies and empties the script set when sleepCulled toggles off', () => {
    const pw = mockPhysicsWorld()
    const withSleep = resolveDistanceCullingSettings({
      maxDistance: 2000,
      minSizeDistanceRatio: 0.02,
      sleepCulled: true,
    })!
    const withoutSleep = resolveDistanceCullingSettings({
      maxDistance: 2000,
      minSizeDistanceRatio: 0.02,
      sleepCulled: false,
    })!
    const a = makeItem('a', [900, 0, 0], { withBody: true })
    const b = makeItem('b', [1000, 0, 0], { withBody: true })

    pass([a, b], [cameraAt(0, 0, 0)], withSleep, pw)
    expect(a.distanceCullingPhysicsFrozen).toBe(true)
    expect(b.distanceCullingPhysicsFrozen).toBe(true)
    expect(culledSleepingForScripts.size).toBe(2)

    pw.enableBodyFromCulling.mockClear()
    pass([a, b], [cameraAt(0, 0, 0)], withoutSleep, pw)

    expect(pw.enableBodyFromCulling).toHaveBeenCalledWith('a')
    expect(pw.enableBodyFromCulling).toHaveBeenCalledWith('b')
    expect(a.distanceCullingPhysicsFrozen).toBe(false)
    expect(culledSleepingForScripts.size).toBe(0)
    expect(sleepToggle.lastSleepCulled).toBe(false)
  })

  it('clearDistanceCullingPass restores visibility, physics, script set, and sleep toggle', () => {
    const pw = mockPhysicsWorld()
    const settings = resolveDistanceCullingSettings({
      maxDistance: 2000,
      minSizeDistanceRatio: 0.02,
      sleepCulled: true,
    })!
    const item = makeItem('x', [900, 0, 0], { withBody: true })
    pass([item], [cameraAt(0, 0, 0)], settings, pw)
    expect(item.distanceCulled).toBe(true)
    expect(culledSleepingForScripts.has('x')).toBe(true)

    clearDistanceCullingPass([item], pw as never, culledSleepingForScripts, sleepToggle)

    expect(pw.enableBodyFromCulling).toHaveBeenCalledWith('x')
    expect(item.distanceCullingPhysicsFrozen).toBe(false)
    expect(item.distanceCulled).toBe(false)
    expect(item.mesh.visible).toBe(true)
    expect(culledSleepingForScripts.size).toBe(0)
    expect(sleepToggle.lastSleepCulled).toBeUndefined()
  })

  it('minScreenPixels: 0 keeps everything inside the hard cap', () => {
    const settings = resolveDistanceCullingSettings({
      maxDistance: 2000,
      minSizeDistanceRatio: 0.02,
      minScreenPixels: 0,
    })!
    const tiny = makeItem('tiny', [900, 0, 0], { worldSize: 0.01, cullingRadius: 0.005 })
    const beyondCap = makeItem('beyondCap', [5000, 0, 0], { worldSize: 0.5, cullingRadius: 0.25 })

    pass([tiny, beyondCap], [cameraAt(0, 0, 0)], settings)

    expect(tiny.distanceCulled).toBe(false)
    expect(beyondCap.distanceCulled).toBe(true)
  })

  it('culls nothing against a zero-height viewport', () => {
    const item = makeItem('far', [5000, 0, 0], { worldSize: 0.5, cullingRadius: 0.25 })
    const zeroView: CullingViewContext = { viewportHeightPx: 0, fovRadians: view.fovRadians }
    pass([item], [cameraAt(0, 0, 0)], defaultSettings, null, undefined, zeroView)
    expect(item.distanceCulled).toBe(false)
    expect(item.mesh.visible).toBe(true)
  })

  it('culls nothing without a camera descriptor', () => {
    const item = makeItem('far', [5000, 0, 0], { worldSize: 0.5, cullingRadius: 0.25 })
    pass([item], [])
    expect(item.distanceCulled).toBe(false)
  })

  it('keeps an item that only the rear-view camera still shows', () => {
    // Main camera 500 m away from the item (sub-pixel there), rear-view camera 4 m away.
    const item = makeItem('behind', [0, 0, 0], { worldSize: 1, cullingRadius: 0.5 })
    const rearCamera = cameraAt(-4, 0, 0, { viewportHeightPx: 120 })

    pass([item], [cameraAt(-900, 0, 0)])
    expect(item.distanceCulled).toBe(true)

    pass([item], [cameraAt(-900, 0, 0), rearCamera])
    expect(item.distanceCulled).toBe(false)
    expect(item.mesh.visible).toBe(true)
  })

  it('counts total / visible / culled and shadow casters into RenderStats', () => {
    const stats = createRenderStats()
    const nearCaster = makeItem('nearCaster', [5, 0, 0], { castShadow: true })
    const nearNoCaster = makeItem('nearNoCaster', [6, 0, 0])
    const farCaster = makeItem('farCaster', [900, 0, 0], { castShadow: true })
    const farNoCaster = makeItem('farNoCaster', [900, 10, 0])

    pass([nearCaster, nearNoCaster, farCaster, farNoCaster], [cameraAt(0, 0, 0)], defaultSettings, null, stats)

    expect(stats.totalEntities).toBe(4)
    expect(stats.visibleEntities).toBe(2)
    expect(stats.culledDistance).toBe(2)
    expect(stats.visibleEntities + stats.culledDistance).toBe(stats.totalEntities)
    // Only visible meshes with castShadow, so the culled caster is not counted.
    expect(stats.shadowCasters).toBe(1)

    // The bundle describes one frame: resetting it clears the previous frame's counters.
    resetRenderStats(stats)
    expect(stats.totalEntities).toBe(0)
    pass([nearCaster], [cameraAt(0, 0, 0)], defaultSettings, null, stats)
    expect(stats.totalEntities).toBe(1)
    expect(stats.culledDistance).toBe(0)
  })

  it('does not count authored-invisible meshes as shadow casters', () => {
    const stats = createRenderStats()
    const hiddenCaster = makeItem('hiddenCaster', [5, 0, 0], { castShadow: true, visible: false })
    pass([hiddenCaster], [cameraAt(0, 0, 0)], defaultSettings, null, stats)
    expect(stats.visibleEntities).toBe(1)
    expect(stats.shadowCasters).toBe(0)
  })

  it('converts an authored legacy ratio into the frame pixel threshold', () => {
    // ratio 0.02 at 1080 px / 55 deg is the historical ~20.7 px cut-off.
    const legacy = resolveDistanceCullingSettings({
      maxDistance: 2000,
      minSizeDistanceRatio: 0.02,
    })!
    expect(legacy.minScreenPixels).toBeNull()
    expect(legacy.legacyMinSizeDistanceRatio).toBeCloseTo(0.02)
    const atReference = resolveMinScreenPixels(legacy, {
      viewportHeightPx: LEGACY_CALL_VIEWPORT_HEIGHT_PX,
      fovRadians: LEGACY_CALL_VERTICAL_FOV_RAD,
    })
    expect(atReference).toBeCloseTo(20.75, 1)

    const item = makeItem('near', [100, 0, 0])
    pass([item], [cameraAt(0, 0, 0)], legacy)
    // ~8.7 px at this viewport, below the converted legacy threshold (17.3 px here) → hidden, as
    // authored, even though the same object at 60 m would survive the 2 px engine default.
    const asDefault = makeItem('nearDefault', [100, 0, 0])
    pass([asDefault], [cameraAt(0, 0, 0)], defaultSettings)
    expect(item.distanceCulled).toBe(true)
    expect(asDefault.distanceCulled).toBe(false)
  })

  it('keeps the deprecated view-less call shape working (benchmark harness)', () => {
    const item = makeItem('far', [1000, 0, 0])
    applyDistanceCullingPass(
      [item],
      new THREE.Vector3(0, 0, 0),
      { maxDistance: 100, minSizeDistanceRatio: 0.02 },
      null,
      culledSleepingForScripts,
      sleepToggle,
    )
    expect(item.distanceCulled).toBe(true)

    // Inside the hard cap and above 2 px at the reference view: the legacy ratio is not applied,
    // because a view-less call cannot tell an authored ratio from `DEFAULT_DISTANCE_CULLING`.
    const nearItem = makeItem('near', [60, 0, 0])
    applyDistanceCullingPass(
      [nearItem],
      new THREE.Vector3(0, 0, 0),
      { maxDistance: 100, minSizeDistanceRatio: 0.02 },
      null,
      culledSleepingForScripts,
      sleepToggle,
    )
    expect(nearItem.distanceCulled).toBe(false)

    // The view-less shape still runs the pixel rule (reference view 1080 px, 55 deg): a 1 m box at
    // 1500 m covers 0.7 px, so it is hidden by size, not by the 2000 m hard cap.
    const subPixel = makeItem('subPixel', [1500, 0, 0])
    applyDistanceCullingPass(
      [subPixel],
      new THREE.Vector3(0, 0, 0),
      { maxDistance: 2000, minSizeDistanceRatio: 0.02 },
      null,
      culledSleepingForScripts,
      sleepToggle,
    )
    expect(1500).toBeLessThan(2000)
    expect(subPixel.distanceCulled).toBe(true)
  })

  it('falls back to worldSize / 2 when cullingRadius was never refreshed', () => {
    const item = makeItem('stale', [900, 0, 0], { worldSize: 1 })
    item.cullingRadius = 0
    pass([item], [cameraAt(0, 0, 0)])
    expect(item.distanceCulled).toBe(true)
  })
})
// -------------------------------------------------------------------------------------------------
// Batched items: the cull write goes to the instance row, never to `mesh.visible`
// -------------------------------------------------------------------------------------------------

describe('renderItemRegistryDistanceCulling — batched items', () => {
  let culledSleepingForScripts: Set<string>
  let sleepToggle: DistanceCullingSleepToggleState

  beforeEach(() => {
    culledSleepingForScripts = new Set()
    sleepToggle = { lastSleepCulled: undefined }
  })

  /**
   * Two items in one batch (the registry only batches a key two entities hold). Their own meshes are
   * already hidden by the manager, exactly like a real promotion/hide cycle.
   */
  function batchedPair(options?: { withBody?: boolean }): {
    items: RenderItem[]
    batch: InstanceBatch
    manager: ReturnType<typeof createInstanceBatchManager>
    rowOf: (id: string) => Float32Array
  } {
    const geometry = new THREE.BoxGeometry(1, 1, 1)
    const material = new THREE.MeshBasicMaterial()
    const manager = createInstanceBatchManager()
    const batch = manager.acquireBatch(
      { geometry, material, flags: { castShadow: false, receiveShadow: false, renderOrder: 0 } },
      { parent: null },
    )
    const items = [
      makeItem('near', [0, 0, 0], { withBody: options?.withBody }),
      makeItem('far', [900, 0, 0], { withBody: options?.withBody }),
    ]
    for (const item of items) {
      const matrix = new THREE.Matrix4().compose(item.mesh.position, item.mesh.quaternion, item.mesh.scale)
      manager.assign(batch, item.entity.id, matrix, { mesh: item.mesh })
      item.instanceBatch = batch
    }
    const rowOf = (id: string): Float32Array => {
      const slot = batch.slotOf.get(id)!
      const array = batch.mesh.instanceMatrix.array as Float32Array
      return array.subarray(slot * 16, slot * 16 + 16)
    }
    return { items, batch, manager, rowOf }
  }

  it('hides a culled batched instance by a zero-scale row and leaves mesh.visible alone', () => {
    const { items, batch, manager, rowOf } = batchedPair()
    const [near, far] = items as [RenderItem, RenderItem]
    for (const item of items) expect(item.mesh.visible).toBe(false)

    applyDistanceCullingPass(
      items,
      [cameraAt(0, 0, 0)],
      defaultSettings,
      view,
      null,
      culledSleepingForScripts,
      sleepToggle,
      undefined,
      manager,
    )

    // The near box survives, the far one is culled - and the write landed on the instance, not the mesh.
    expect(near.distanceCulled).toBe(false)
    expect(far.distanceCulled).toBe(true)
    expect(far.mesh.visible).toBe(false)
    expect(near.mesh.visible).toBe(false)
    expect(manager.isInstanceVisible(batch, 'far')).toBe(false)
    expect(manager.isInstanceVisible(batch, 'near')).toBe(true)
    const hidden = rowOf('far')
    for (let i = 0; i < 12; i += 1) expect(hidden[i]).toBe(0)
    expect(hidden[15]).toBe(1)
    // The pose survives the cull write, so unculling is a copy and the pick map stays valid.
    expect(rowOf('near')[12]).toBeCloseTo(0, 6)

    // Sleep / script-skip bookkeeping is identical to a detail item.
    expect(culledSleepingForScripts.has('far')).toBe(false)
  })

  it('restores the instance when culling is cleared or the item comes back on screen', () => {
    const { items, batch, manager, rowOf } = batchedPair()
    const far = items[1]!

    applyDistanceCullingPass(
      items,
      [cameraAt(0, 0, 0)],
      defaultSettings,
      view,
      null,
      culledSleepingForScripts,
      sleepToggle,
      undefined,
      manager,
    )
    expect(far.distanceCulled).toBe(true)

    clearDistanceCullingPass(items, null, culledSleepingForScripts, sleepToggle, manager)

    expect(far.distanceCulled).toBe(false)
    expect(manager.isInstanceVisible(batch, 'far')).toBe(true)
    expect(far.mesh.visible).toBe(false) // still owned by the batch manager, still not drawn
    const row = rowOf('far')
    expect(row[12]).toBeCloseTo(900, 6)
    expect(row[0]).toBeCloseTo(1, 6)
  })

  it('keeps the sleep bookkeeping for a batched item culled with sleepCulled', () => {
    const { items, manager } = batchedPair({ withBody: true })
    const settings = resolveDistanceCullingSettings({ maxDistance: 2000, sleepCulled: true })!
    const pw = mockPhysicsWorld()

    applyDistanceCullingPass(
      items,
      [cameraAt(0, 0, 0)],
      settings,
      view,
      pw as never,
      culledSleepingForScripts,
      sleepToggle,
      undefined,
      manager,
    )

    expect(culledSleepingForScripts.has('far')).toBe(true)
    expect(culledSleepingForScripts.has('near')).toBe(false)
    expect(pw.disableBodyForCulling).toHaveBeenCalledWith('far')
  })

  it('still writes mesh.visible for a detail item when no batch manager is passed', () => {
    const item = makeItem('detail', [900, 0, 0])
    applyDistanceCullingPass(
      [item],
      [cameraAt(0, 0, 0)],
      defaultSettings,
      view,
      null,
      culledSleepingForScripts,
      sleepToggle,
    )
    expect(item.distanceCulled).toBe(true)
    expect(item.mesh.visible).toBe(false)

    clearDistanceCullingPass([item], null, culledSleepingForScripts, sleepToggle)
    expect(item.mesh.visible).toBe(true)
  })
})
