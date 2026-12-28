import { afterEach, describe, expect, it, vi } from 'vitest'
import { runSceneFrame } from '@/runtime/sceneFrameLoop'
import { installSceneRuntimeAvatarCycleKeydown, scheduleSceneRuntimeFrameLoop, type SceneRuntimeFrameLoopContext } from './sceneRuntimeSessionFrame'
import { emptySceneFrameTiming } from './frameTiming'

vi.mock('@/runtime/sceneFrameLoop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/runtime/sceneFrameLoop')>()
  return { ...actual, runSceneFrame: vi.fn() }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.mocked(runSceneFrame).mockReset()
})

describe('avatar interaction key', () => {
  it('tracks E outside editable fields and releases it on keyup, blur and cleanup', () => {
    let down = false
    const session = {
      setInteractionDown: (value: boolean) => { down = value },
    } as unknown as Parameters<typeof installSceneRuntimeAvatarCycleKeydown>[0]
    const handles = {
      showGameHudRef: { current: false },
    } as Parameters<typeof installSceneRuntimeAvatarCycleKeydown>[1]
    const remove = installSceneRuntimeAvatarCycleKeydown(session, handles)
    const press = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }))
    press()
    expect(down).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE' }))
    expect(down).toBe(false)
    press()
    window.dispatchEvent(new Event('blur'))
    expect(down).toBe(false)
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }))
    expect(down).toBe(false)
    input.remove()
    press()
    expect(down).toBe(true)
    remove()
    expect(down).toBe(false)
    press()
    expect(down).toBe(false)
  })
})

describe('scheduleSceneRuntimeFrameLoop', () => {
  it('aggregates catch-up steps and records unscaled animation intervals', () => {
    vi.spyOn(performance, 'now').mockReturnValue(123)
    vi.mocked(runSceneFrame).mockImplementation((input) => {
      input.frameTimingRef.current = {
        ...emptySceneFrameTiming(),
        frameMs: 2,
        simulationSteps: input.skipSimulation ? 0 : 1,
        transformersMs: input.skipSimulation ? 0 : 0.5,
        physicsMs: input.skipSimulation ? 0 : 1,
        renderMs: input.skipRender ? 0 : 1,
        renderCalls: input.skipRender ? 0 : 7,
      }
    })

    let callback: FrameRequestCallback = () => {}
    const requestAnimationFrame = (next: FrameRequestCallback): number => {
      callback = next
      return 1
    }
    const frameTimingRef = { current: null }
    const handles = {
      worldRef: { current: { world: { simulation: { fixedDt: 0.02, timeScale: 2, maxStepsPerFrame: 4 } } } },
      recordFrameStatsOverlayRef: { current: true },
      frameTimingRef,
      frameRef: { current: 0 },
      runPhysicsRef: { current: true },
      runScriptsRef: { current: true },
      showGameHudRef: { current: false },
      css2dRendererRef: { current: null },
    }
    const ctx = {
      handles,
      requestAnimationFrame,
      host: { setHudDrive: () => {} },
      isCancelled: () => false,
      cam: null,
      rend: null,
      loadedScene: null,
    } as unknown as SceneRuntimeFrameLoopContext
    scheduleSceneRuntimeFrameLoop(ctx)
    callback(100)
    expect(frameTimingRef.current).toMatchObject({
      rafDeltaMs: 0, simulationSteps: 0, renderMs: 1, renderCalls: 7,
    })
    vi.mocked(runSceneFrame).mockClear()
    callback(135)
    expect(runSceneFrame).toHaveBeenCalledTimes(3)
    expect(vi.mocked(runSceneFrame).mock.calls.map(([input]) => input.skipRender)).toEqual([true, true, false])
    const catchUpFrameIndices = vi.mocked(runSceneFrame).mock.calls.map(([input]) => input.transformerFrameIndex)
    expect(new Set(catchUpFrameIndices).size).toBe(1)
    expect(catchUpFrameIndices[0]).toBeDefined()
    expect(frameTimingRef.current).toMatchObject({
      frameMs: 0,
      rafDeltaMs: 35,
      simulationSteps: 3,
      transformersMs: 1.5,
      physicsMs: 3,
      renderMs: 1,
      renderCalls: 7,
    })
    callback(136)
    expect(frameTimingRef.current).toMatchObject({ rafDeltaMs: 1, simulationSteps: 0, renderMs: 1 })
    expect(vi.mocked(runSceneFrame).mock.lastCall?.[0].transformerFrameIndex).not.toBe(catchUpFrameIndices[0])
  })
})
