import { describe, expect, it } from 'vitest'
import { addSceneFrameTiming, emptySceneFrameTiming } from './frameTiming'

describe('animation frame timing aggregation', () => {
  it('sums every catch-up step and retains the rendered GPU counts', () => {
    const total = emptySceneFrameTiming()
    const first = {
      ...emptySceneFrameTiming(),
      frameMs: 3,
      simulationSteps: 1,
      transformersMs: 1,
      physicsMs: 1,
      cameraMs: 0.5,
      shadowSyncMs: 1,
      cullingMs: 2,
      instanceSyncMs: 3,
      scriptsOnUpdateMs: 0.5,
    }
    const last = {
      ...first,
      frameMs: 8,
      scriptCollisionsMs: 0.25,
      hudMs: 0.25,
      renderMs: 4.5,
      renderCalls: 7,
      renderTriangles: 1234,
      geometries: 9,
    }
    addSceneFrameTiming(total, first, false)
    addSceneFrameTiming(total, last, true)
    expect(total).toMatchObject({
      frameMs: 11,
      simulationSteps: 2,
      transformersMs: 2,
      physicsMs: 2,
      cameraMs: 1,
      shadowSyncMs: 2,
      cullingMs: 4,
      instanceSyncMs: 6,
      scriptsOnUpdateMs: 1,
      scriptCollisionsMs: 0.25,
      hudMs: 0.25,
      renderMs: 4.5,
      renderCalls: 7,
      renderTriangles: 1234,
      geometries: 9,
    })
  })

  it('records a render-only frame without a simulation step', () => {
    const total = emptySceneFrameTiming()
    addSceneFrameTiming(total, {
      ...emptySceneFrameTiming(),
      frameMs: 2,
      renderMs: 2,
      renderCalls: 3,
    }, true)
    expect(total).toMatchObject({ simulationSteps: 0, renderMs: 2, renderCalls: 3 })
  })
})
