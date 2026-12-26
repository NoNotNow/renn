import { describe, expect, it } from 'vitest'
import { createRenderStats, resetRenderStats, type RenderStats } from './renderStats'
import { addSceneFrameTiming, emptySceneFrameTiming } from './frameTiming'

const COUNTER_KEYS: (keyof RenderStats)[] = [
  'totalEntities',
  'visibleEntities',
  'culledDistance',
  'culledFrustum',
  'culledOcclusion',
  'lodNear',
  'lodMedium',
  'lodFar',
  'lodImpostor',
  'instancedEntities',
  'instancedBatches',
  'detailMeshes',
  'shadowCasters',
  'drawCalls',
  'triangles',
  'shadowDrawCalls',
  'rearViewDrawCalls',
  'mainRenderMs',
  'shadowRenderMs',
  'rearViewRenderMs',
]

describe('render stats bundle', () => {
  it('creates every counter at zero', () => {
    const stats = createRenderStats()
    expect(Object.keys(stats).sort()).toEqual([...COUNTER_KEYS].sort())
    for (const key of COUNTER_KEYS) expect(stats[key]).toBe(0)
  })

  it('zeroes in place without replacing the object', () => {
    const stats = createRenderStats()
    const captured = stats
    for (const key of COUNTER_KEYS) stats[key] = 42
    expect(resetRenderStats(stats)).toBeUndefined()
    expect(captured).toBe(stats)
    for (const key of COUNTER_KEYS) expect(captured[key]).toBe(0)
    expect(Object.keys(stats).sort()).toEqual([...COUNTER_KEYS].sort())
  })
})

describe('SceneFrameTiming renderStats', () => {
  it('starts empty from emptySceneFrameTiming', () => {
    const timing = emptySceneFrameTiming()
    expect(timing.renderStats).toBeDefined()
    for (const key of COUNTER_KEYS) expect(timing.renderStats[key]).toBe(0)
  })

  it('copies renderer counts only from a rendered step and accumulates pass ms', () => {
    const total = emptySceneFrameTiming()
    const idle = emptySceneFrameTiming()
    idle.renderStats.totalEntities = 50
    idle.renderStats.culledDistance = 40
    idle.renderStats.drawCalls = 99
    idle.renderStats.triangles = 9999
    idle.renderStats.mainRenderMs = 5

    const rendered = emptySceneFrameTiming()
    rendered.renderStats.totalEntities = 50
    rendered.renderStats.visibleEntities = 8
    rendered.renderStats.culledFrustum = 2
    rendered.renderStats.lodNear = 3
    rendered.renderStats.lodImpostor = 5
    rendered.renderStats.instancedEntities = 6
    rendered.renderStats.instancedBatches = 2
    rendered.renderStats.detailMeshes = 2
    rendered.renderStats.shadowCasters = 4
    rendered.renderStats.drawCalls = 12
    rendered.renderStats.triangles = 3456
    rendered.renderStats.shadowDrawCalls = 4
    rendered.renderStats.rearViewDrawCalls = 1
    rendered.renderStats.mainRenderMs = 3
    rendered.renderStats.shadowRenderMs = 1.5
    rendered.renderStats.rearViewRenderMs = 0.5
    rendered.renderCalls = 12
    rendered.renderTriangles = 3456
    rendered.geometries = 7

    addSceneFrameTiming(total, idle, false)
    expect(total.renderStats.drawCalls).toBe(0)
    expect(total.renderStats.totalEntities).toBe(0)
    expect(total.renderStats.mainRenderMs).toBe(5)

    addSceneFrameTiming(total, rendered, true)
    expect(total.renderStats).toMatchObject({
      totalEntities: 50,
      visibleEntities: 8,
      culledFrustum: 2,
      lodNear: 3,
      lodImpostor: 5,
      instancedEntities: 6,
      instancedBatches: 2,
      detailMeshes: 2,
      shadowCasters: 4,
      drawCalls: 12,
      triangles: 3456,
      shadowDrawCalls: 4,
      rearViewDrawCalls: 1,
    })
    expect(total.renderStats.mainRenderMs).toBe(8)
    expect(total.renderStats.shadowRenderMs).toBe(1.5)
    expect(total.renderStats.rearViewRenderMs).toBe(0.5)
    // Existing consumer fields stay in step with the renderer counts.
    expect(total).toMatchObject({ renderCalls: 12, renderTriangles: 3456, geometries: 7 })
  })

  it('keeps the accumulated bundle identity across steps', () => {
    const total = emptySceneFrameTiming()
    const bundle = total.renderStats
    addSceneFrameTiming(total, emptySceneFrameTiming(), true)
    expect(total.renderStats).toBe(bundle)
  })
})
