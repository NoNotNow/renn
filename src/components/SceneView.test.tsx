import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, waitFor, act, fireEvent } from '@testing-library/react'
import SceneView, { type SceneViewHandle } from '@/components/SceneView'
import {
  BUILDER_SCENE_CANVAS_HOST_ATTR,
  SUPPRESS_ESCAPE_SCENE_FOCUS_ATTR,
} from '@/config/constants'
import type { RennWorld } from '@/types/world'
import * as THREE from 'three'

const loadWorldMock = vi.fn(async (world: unknown, _assets?: unknown) => {
  const w = world as RennWorld
  return {
    scene: new THREE.Scene(),
    entities: w.entities.map((entity) => ({
      entity,
      mesh: new THREE.Mesh(),
    })),
    world: w,
    assetResolver: { dispose: vi.fn() },
    warnings: [] as string[],
  }
})

vi.mock('@/loader/loadWorld', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/loader/loadWorld')>()
  return {
    ...actual,
    loadWorld: (...args: Parameters<typeof actual.loadWorld>) => loadWorldMock(...args),
  }
})

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>()
  class MockWebGLRenderer {
    domElement = document.createElement('canvas')
    shadowMap = { enabled: true, type: 0 }
    info = { autoReset: true, render: { calls: 0, triangles: 0 }, reset() {} }
    setSize() {}
    setPixelRatio() {}
    dispose() {}
    render() {}
  }
  return {
    ...actual,
    WebGLRenderer: MockWebGLRenderer,
  }
})

const minimalWorld: RennWorld = {
  version: '1.0',
  world: {
    gravity: [0, -9.81, 0],
    camera: { control: 'free', mode: 'follow', target: 'box', distance: 10, height: 2 },
  },
  entities: [
    {
      id: 'box',
      bodyType: 'static',
      shape: { type: 'box', width: 1, height: 1, depth: 1 },
      position: [0, 0, 0],
    },
  ],
}

describe('SceneView', () => {
  let requestAnimationFrameId: number
  let playSpy: ReturnType<typeof vi.fn>
  let pauseSpy: ReturnType<typeof vi.fn>
  let originalAudio: typeof Audio

  beforeEach(() => {
    loadWorldMock.mockClear()
    loadWorldMock.mockImplementation(async (world: unknown, _assets?: unknown) => {
      const w = world as RennWorld
      return {
        scene: new THREE.Scene(),
        entities: w.entities.map((entity) => ({
          entity,
          mesh: new THREE.Mesh(),
        })),
        world: w,
        assetResolver: { dispose: vi.fn() },
        warnings: [] as string[],
      }
    })
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      requestAnimationFrameId = setTimeout(cb, 0) as unknown as number
      return requestAnimationFrameId
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    playSpy = vi.fn(async () => {})
    pauseSpy = vi.fn(() => {})
    originalAudio = globalThis.Audio
    vi.stubGlobal(
      'Audio',
      class MockAudio {
        loop = false
        volume = 1
        src = ''
        dataset: DOMStringMap = {}
        constructor(public _url?: string) {}
        play = playSpy
        pause = pauseSpy
      } as unknown as typeof Audio
    )
  })

  afterEach(() => {
    vi.stubGlobal('Audio', originalAudio)
    vi.unstubAllGlobals()
  })

  it('keeps mobile controls available while switching edit, play and paused navigation', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'maxTouchPoints')
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 2 })
    const world = {
      ...minimalWorld,
      entities: [{ ...minimalWorld.entities[0], transformers: ['input'] }],
      transformers: { input: { type: 'input', inputMapping: { keyboard: { w: 'forward', arrowUp: 'lift' } } } },
    } as unknown as RennWorld
    try {
      const { getByTestId, rerender, unmount } = render(
        <SceneView world={world} runPhysics={false} runScripts={false} editNavigationMode />,
      )
      expect(getByTestId('mobile-pad-wasd')).toBeInTheDocument()
      expect(getByTestId('mobile-pad-arrows')).toBeInTheDocument()
      rerender(<SceneView world={world} runPhysics runScripts playMode />)
      expect(getByTestId('mobile-pad-wasd')).toBeInTheDocument()
      rerender(<SceneView world={world} runPhysics runScripts editNavigationMode />)
      expect(getByTestId('mobile-pad-arrows')).toBeInTheDocument()
      unmount()
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'maxTouchPoints', descriptor)
      else Reflect.deleteProperty(navigator, 'maxTouchPoints')
    }
  })

  it('offers the touch control size only with touch input and renders the pads from it', () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'maxTouchPoints')
    // jsdom in this repo sees Node's experimental localStorage stub, so persist through a test double.
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    const world = {
      ...minimalWorld,
      entities: [{ ...minimalWorld.entities[0], transformers: ['input'] }],
      transformers: { input: { type: 'input', inputMapping: { keyboard: { w: 'forward' } } } },
    } as unknown as RennWorld
    try {
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 0 })
      const desktop = render(<SceneView world={world} runPhysics={false} runScripts={false} />)
      expect(desktop.queryByRole('group', { name: 'Touch controls size' })).toBeNull()
      expect(desktop.queryByTestId('mobile-keyboard-controls')).toBeNull()
      desktop.unmount()

      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 2 })
      const mobile = render(<SceneView world={world} runPhysics={false} runScripts={false} />)
      const controls = mobile.getByTestId('mobile-keyboard-controls')
      expect(controls).toHaveAttribute('data-control-scale', '1')
      fireEvent.click(mobile.getByRole('button', { name: 'Larger touch controls' }))
      expect(controls).toHaveAttribute('data-control-scale', '1.1')
      expect(mobile.getByTestId('mobile-pad-wasd')).toHaveStyle({ width: '70.4px', height: '70.4px' })
      fireEvent.click(mobile.getByRole('button', { name: 'Smaller touch controls' }))
      expect(controls).toHaveAttribute('data-control-scale', '1')
      mobile.unmount()
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'maxTouchPoints', descriptor)
      else Reflect.deleteProperty(navigator, 'maxTouchPoints')
    }
  })

  it('hides scene bootstrap overlay after loadWorld completes', async () => {
    render(<SceneView world={minimalWorld} runPhysics={false} runScripts={false} />)
    const container = document.querySelector('div[style*="width: 100%"]')
    expect(container).toBeInTheDocument()
    expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).toBeInTheDocument()
    await waitFor(() => {
      expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).not.toBeInTheDocument()
    })
  })

  it('Escape from a focused input moves focus to the scene canvas host', async () => {
    render(<SceneView world={minimalWorld} runPhysics={false} runScripts={false} />)
    await waitFor(() => {
      expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).not.toBeInTheDocument()
    })
    const host = document.querySelector(`[${BUILDER_SCENE_CANVAS_HOST_ATTR}]`)
    expect(host).toBeTruthy()

    const input = document.createElement('input')
    input.type = 'text'
    document.body.appendChild(input)
    input.focus()
    expect(document.activeElement).toBe(input)

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })

    expect(document.activeElement).toBe(host)
    document.body.removeChild(input)
  })

  it('Escape does not steal focus when the editable target has suppress attribute', async () => {
    render(<SceneView world={minimalWorld} runPhysics={false} runScripts={false} />)
    await waitFor(() => {
      expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).not.toBeInTheDocument()
    })

    const input = document.createElement('input')
    input.type = 'text'
    input.setAttribute(SUPPRESS_ESCAPE_SCENE_FOCUS_ATTR, '')
    document.body.appendChild(input)
    input.focus()

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })

    expect(document.activeElement).toBe(input)
    document.body.removeChild(input)
  })

  it('renders without error when given editor props', () => {
    const onSelectEntity = vi.fn()
    const onEntityPoseCommit = vi.fn()
    expect(() => {
      render(
        <SceneView
          world={minimalWorld}
          runPhysics={false}
          runScripts={false}
          selectedEntityIds={[]}
          onSelectEntity={onSelectEntity}
          onEntityPoseCommit={onEntityPoseCommit}
        />
      )
    }).not.toThrow()
    expect(onSelectEntity).not.toHaveBeenCalled()
    expect(onEntityPoseCommit).not.toHaveBeenCalled()
  })

  it('does not reload when only world shadowsEnabled toggles', async () => {
    const { rerender } = render(
      <SceneView world={minimalWorld} runPhysics={false} runScripts={false} />,
    )
    await waitFor(() => {
      expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).not.toBeInTheDocument()
    })
    expect(loadWorldMock).toHaveBeenCalledTimes(1)

    rerender(
      <SceneView
        world={{
          ...minimalWorld,
          world: { ...minimalWorld.world, shadowsEnabled: false },
        }}
        runPhysics={false}
        runScripts={false}
      />,
    )
    await act(async () => {
      await Promise.resolve()
    })
    expect(loadWorldMock).toHaveBeenCalledTimes(1)
  })

  it('exposes setViewPreset via ref', () => {
    const ref = { current: null as SceneViewHandle | null }
    render(
      <SceneView ref={ref} world={minimalWorld} runPhysics={false} runScripts={false} />
    )
    expect(ref.current).not.toBeNull()
    expect(ref.current?.setViewPreset).toBeTypeOf('function')
    expect(() => ref.current?.setViewPreset('top')).not.toThrow()
    expect(() => ref.current?.setViewPreset('front')).not.toThrow()
    expect(() => ref.current?.setViewPreset('right')).not.toThrow()
  })

  it('queues a tester Schritt only while the simulation is paused', () => {
    const ref = { current: null as SceneViewHandle | null }
    const scene = (paused: boolean) => (
      <SceneView ref={ref} world={minimalWorld} runPhysics={false} runScripts={false} playMode gameTesterPaused={paused} />
    )
    const { rerender } = render(scene(false))
    // Closed tester (nothing paused): a step is impossible and changes nothing.
    expect(ref.current?.stepGameTesterTick()).toBe(false)
    rerender(scene(true))
    expect(ref.current?.stepGameTesterTick()).toBe(true)
    expect(ref.current?.stepGameTesterTick()).toBe(true)
    // Resuming drops queued steps instead of firing them later.
    rerender(scene(false))
    expect(ref.current?.stepGameTesterTick()).toBe(false)
  })

  it('does not reload when only excluded entity fields change (position)', async () => {
    const { rerender } = render(
      <SceneView world={minimalWorld} runPhysics={false} runScripts={false} />,
    )
    await waitFor(() => {
      expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).not.toBeInTheDocument()
    })
    expect(loadWorldMock).toHaveBeenCalledTimes(1)

    rerender(
      <SceneView
        world={{
          ...minimalWorld,
          entities: [{ ...minimalWorld.entities[0]!, position: [1, 0, 0] }],
        }}
        runPhysics={false}
        runScripts={false}
      />,
    )
    await act(async () => {
      await Promise.resolve()
    })
    expect(loadWorldMock).toHaveBeenCalledTimes(1)
  })

  it('reloads when sceneKey changes (world assets)', async () => {
    const { rerender } = render(
      <SceneView world={minimalWorld} runPhysics={false} runScripts={false} />,
    )
    await waitFor(() => {
      expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).not.toBeInTheDocument()
    })
    const firstResult = await loadWorldMock.mock.results[0]?.value
    const firstResolver = firstResult?.assetResolver
    expect(firstResolver).toBeDefined()

    rerender(
      <SceneView
        world={{
          ...minimalWorld,
          assets: { tex: { type: 'texture', path: 'a.png' } },
        }}
        runPhysics={false}
        runScripts={false}
      />,
    )
    await waitFor(() => {
      expect(loadWorldMock).toHaveBeenCalledTimes(2)
    })
    expect(firstResolver!.dispose).toHaveBeenCalled()
  })

  it('reloads when scene version prop bumps without sceneKey change', async () => {
    const { rerender } = render(
      <SceneView world={minimalWorld} version={0} runPhysics={false} runScripts={false} />,
    )
    await waitFor(() => {
      expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).not.toBeInTheDocument()
    })

    rerender(
      <SceneView world={minimalWorld} version={1} runPhysics={false} runScripts={false} />,
    )
    await waitFor(() => {
      expect(loadWorldMock).toHaveBeenCalledTimes(2)
    })
  })

  it('disposes asset resolver when unmounted before loadWorld resolves', async () => {
    type LoadWorldResolved = Awaited<ReturnType<typeof loadWorldMock>>
    let resolveLoad!: (value: LoadWorldResolved) => void
    loadWorldMock.mockImplementationOnce(
      () =>
        new Promise<LoadWorldResolved>((resolve) => {
          resolveLoad = resolve
        }),
    )

    const { unmount } = render(<SceneView world={minimalWorld} runPhysics={false} runScripts={false} />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(loadWorldMock).toHaveBeenCalledTimes(1)

    const pendingResolver = { dispose: vi.fn() }
    unmount()
    resolveLoad({
      scene: new THREE.Scene(),
      entities: [],
      world: minimalWorld,
      assetResolver: pendingResolver,
      warnings: [],
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(pendingResolver.dispose).toHaveBeenCalled()
  })

  it('offers mobile performance mode in play and toggles it without reloading the scene', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true, addEventListener: () => {}, removeEventListener: () => {},
    }))
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    const { getByRole } = render(<SceneView world={minimalWorld} runPhysics={false} runScripts={false} playMode />)
    await waitFor(() => {
      expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).not.toBeInTheDocument()
    })
    const toggle = getByRole('button', { name: 'Performance mode' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(loadWorldMock).toHaveBeenCalledTimes(1)
  })

  it('offers performance mode on laptops with a fine pointer without enabling it by default', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false, addEventListener: () => {}, removeEventListener: () => {},
    }))
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    })
    const { getByRole } = render(<SceneView world={minimalWorld} runPhysics={false} runScripts={false} playMode />)
    await waitFor(() => {
      expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).not.toBeInTheDocument()
    })
    const toggle = getByRole('button', { name: 'Performance mode' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(storage.get('rennMobilePerformance')).toBe('true')
    expect(loadWorldMock).toHaveBeenCalledTimes(1)
  })

  it('offers performance and the minimap in Builder without enabling the game HUD', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true, addEventListener: () => {}, removeEventListener: () => {},
    }))
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    const { getByRole, queryByRole } = render(<SceneView world={minimalWorld} runPhysics={false} runScripts={false} />)
    await waitFor(() => {
      expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).not.toBeInTheDocument()
    })
    const performance = getByRole('button', { name: 'Performance mode' })
    const minimap = getByRole('button', { name: 'Minimap' })
    expect(performance).toHaveAttribute('aria-pressed', 'false')
    expect(minimap).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(performance)
    fireEvent.click(minimap)
    expect(performance).toHaveAttribute('aria-pressed', 'true')
    expect(getByRole('group', { name: 'Live mini-map' })).toBeTruthy()
    fireEvent.click(getByRole('button', { name: 'Collapse scene tools' }))
    expect(queryByRole('button', { name: 'Performance mode' })).toBeNull()
    expect(getByRole('group', { name: 'Live mini-map' })).toBeTruthy()
    fireEvent.click(getByRole('button', { name: 'Expand scene tools' }))
    fireEvent.click(getByRole('button', { name: 'Minimap' }))
    expect(queryByRole('group', { name: 'Live mini-map' })).toBeNull()
    expect(loadWorldMock).toHaveBeenCalledTimes(1)
  })

  it('toggles the minimap independently in play and keeps frame stats accessible', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false, addEventListener: () => {}, removeEventListener: () => {},
    }))
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    const { getByRole, queryByRole } = render(<SceneView world={minimalWorld} runPhysics={false} runScripts={false} playMode showGameHud />)
    await waitFor(() => {
      expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).not.toBeInTheDocument()
    })
    const minimap = getByRole('button', { name: 'Minimap' })
    expect(minimap).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(minimap)
    expect(queryByRole('group', { name: 'Live mini-map' })).toBeNull()
    fireEvent.click(minimap)
    expect(getByRole('group', { name: 'Live mini-map' })).toBeTruthy()
    fireEvent.click(getByRole('button', { name: 'Frame stats' }))
    expect(queryByRole('button', { name: 'Frame stats' })).toBeNull()
  })

  it('does not reload the scene when showGameHud toggles', async () => {
    const { rerender } = render(
      <SceneView world={minimalWorld} runPhysics={false} runScripts={false} showGameHud={false} />,
    )
    await waitFor(() => {
      expect(document.querySelector('[data-testid="scene-bootstrap-loading"]')).not.toBeInTheDocument()
    })
    expect(loadWorldMock).toHaveBeenCalledTimes(1)

    rerender(
      <SceneView world={minimalWorld} runPhysics={false} runScripts={false} showGameHud={true} />,
    )
    await act(async () => {
      await Promise.resolve()
    })
    expect(loadWorldMock).toHaveBeenCalledTimes(1)

    rerender(
      <SceneView world={minimalWorld} runPhysics={false} runScripts={false} showGameHud={false} />,
    )
    await act(async () => {
      await Promise.resolve()
    })
    expect(loadWorldMock).toHaveBeenCalledTimes(1)
  })

  it('applies world sound settings and responds to manual playback command', () => {
    const worldWithSound: RennWorld = {
      ...minimalWorld,
      world: {
        ...minimalWorld.world,
        sound: {
          assetId: 'bgm',
          volume: 0.6,
          loop: true,
          autoplay: false,
        },
      },
      assets: {
        bgm: { type: 'audio', path: 'assets/bgm.mp3' },
      },
    }
    const assets = new Map<string, Blob>([['bgm', new Blob(['abc'], { type: 'audio/mpeg' })]])
    const { rerender } = render(
      <SceneView world={worldWithSound} assets={assets} runPhysics={false} runScripts={false} />
    )
    expect(playSpy).not.toHaveBeenCalled()
    rerender(
      <SceneView
        world={worldWithSound}
        assets={assets}
        runPhysics={false}
        runScripts={false}
        soundPlaybackCommand={{ action: 'play', nonce: 1 }}
      />
    )
    expect(playSpy).toHaveBeenCalled()
    rerender(
      <SceneView
        world={worldWithSound}
        assets={assets}
        runPhysics={false}
        runScripts={false}
        soundPlaybackCommand={{ action: 'stop', nonce: 2 }}
      />
    )
    expect(pauseSpy).toHaveBeenCalled()
  })
})
