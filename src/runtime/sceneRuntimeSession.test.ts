import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'
import {
  buildSceneRuntimeRestartKey,
  createDefaultSceneRuntimeRuntimeDeps,
  createSceneRuntimeSession,
  createSceneRuntimeSessionStub,
  type SceneRuntimeHostCallbacks,
  type SceneRuntimeRuntimeDeps,
} from './sceneRuntimeSession'
import {
  disposeAssetResolverIfStaleLoadWorld,
  disposeStaleLoadWorldEntities,
  isStaleSceneRuntimeLoadGeneration,
} from './sceneRuntimeSessionLoad'
import { acquireGeometry, acquireMaterial } from '@/loader/sharedAssets'
import {
  canApplySceneRuntimeRegistryGeneration,
  runSceneRuntimePhysicsAndRegistry,
} from './sceneRuntimeSessionPhysics'
import { disposeSceneRuntimeSession } from './sceneRuntimeSessionTeardown'
import { createSceneRenderer } from './sceneRenderer'
import { RenderItemRegistry } from '@/runtime/renderItemRegistry'
import { restoreInitialPosesIntoRegistry } from '@/runtime/restoreInitialPoses'
import { createWorldLights } from '@/loader/worldLights'
import { getSceneUserData } from '@/types/sceneUserData'
import { DEFAULT_GRAVITY, type RennWorld } from '@/types/world'
import { GAME_TESTER_SNAPSHOT_VERSION, gameTesterWorldHash } from '@/gameTester/snapshot'
import * as browserState from '@/gameTester/runtime/browserState'

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>()
  class MockWebGLRenderer {
    domElement = document.createElement('canvas')
    shadowMap = { enabled: true, type: 0 }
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

vi.mock('./sceneRenderer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./sceneRenderer')>()
  return { ...actual, createSceneRenderer: vi.fn(actual.createSceneRenderer) }
})

const minimalWorld: RennWorld = {
  version: '1.0',
  world: { gravity: [0, -9.81, 0] },
  entities: [],
}

function createHostSpy(): SceneRuntimeHostCallbacks {
  return {
    setSceneBootstrapPending: vi.fn(),
    setScene: vi.fn(),
    setCamera: vi.fn(),
    setRenderer: vi.fn(),
    setWorldLoadError: vi.fn(),
    setSchemaLoadWarnings: vi.fn(),
    setRegistryEpoch: vi.fn(),
    setScriptSnackbarMessage: vi.fn(),
    setHudScore: vi.fn(),
    setHudDamage: vi.fn(),
    setHudDrive: vi.fn(),
    resetHud: vi.fn(),
  }
}

function createMinimalHandleBag(): import('./sceneRuntimeSession').SceneRuntimeHandleBag {
  const mk = <T>(v: T) => ({ current: v })
  return {
    effectIdRef: mk(0),
    assetResolverRef: mk(null),
    entitiesRef: mk([]),
    registryRef: mk(null),
    cameraCtrlRef: mk(null),
    avatarSessionRef: mk(null),
    physicsRef: mk(null),
    scriptRunnerRef: mk(null),
    css2dRendererRef: mk(null),
    variableOverlayControllerRef: mk(null),
    coordinateOverlayControllerRef: mk(null),
    frameRef: mk(0),
    frameTimingRef: mk(null),
    resizeHandlerRef: mk(null),
    savedCameraStateRef: mk(null),
    disposePickGizmoRef: mk(null),
    syncGizmoAttachRef: mk(null),
    gizmoDraggingRef: mk(false),
    worldRef: mk(minimalWorld),
    assetsRef: mk(new Map()),
    playModeRef: mk(false),
    editNavigationModeRef: mk(false),
    runPhysicsRef: mk(true),
    runScriptsRef: mk(true),
    rawKeyboardRef: mk(null),
    rawWheelRef: mk(null),
    timeRef: mk(0),
    recordFrameStatsOverlayRef: mk(false),
    activeDebugForcesRef: mk([]),
    freeFlyKeysRef: mk(null),
    rawMouseDragRef: mk(null),
    orbitWheelRef: mk({ deltaX: 0, deltaY: 0, zoomLog: 0 }),
    lastEditorPoseWriteTimeRef: mk(0),
    selectedEntityIdsRef: mk([]),
    gizmoModeRef: mk('translate'),
    onSelectEntityRef: mk(undefined),
    onEntityPoseCommitRef: mk(undefined),
    onCurrentAvatarChangeRef: mk(undefined),
    onTexturePaintStrokeEndRef: mk(undefined),
    pushUndoBeforePaintStrokeRef: mk(undefined),
    textureBrushRgbRef: mk([1, 1, 1]),
    textureBrushAlphaRef: mk(1),
    textureBrushRadiusPxRef: mk(8),
    getPaintTargetAssetIdRef: mk(undefined),
    prepareWorldPaintStrokeRef: mk(undefined),
    showGameHudRef: mk(false),
    hudPatchBridgeRef: mk(() => {}),
    lastHudDriveRef: mk(null),
    rearViewCameraRef: mk(null),
    skyDomeRef: mk(null),
    coordinateOverlayDisplayVidRef: mk(null),
  }
}

describe('createDefaultSceneRuntimeRuntimeDeps', () => {
  it('cancelAnimationFrame does not throw when unbound from window (Illegal invocation)', () => {
    const deps = createDefaultSceneRuntimeRuntimeDeps()
    expect(() => deps.cancelAnimationFrame(0)).not.toThrow()
  })
})

describe('buildSceneRuntimeRestartKey', () => {
  const base = {
    sceneKey: 'k1',
    sceneVersion: 0,
    logarithmicDepthBuffer: undefined,
    videoTextureMaxAnisotropy: undefined,
    playMode: false,
  }

  it('changes when sceneKey changes', () => {
    const a = buildSceneRuntimeRestartKey(base)
    const b = buildSceneRuntimeRestartKey({ ...base, sceneKey: 'k2' })
    expect(a).not.toBe(b)
  })

  it('changes when sceneVersion prop changes', () => {
    const a = buildSceneRuntimeRestartKey(base)
    const b = buildSceneRuntimeRestartKey({ ...base, sceneVersion: 1 })
    expect(a).not.toBe(b)
  })

  it('is stable for identical inputs', () => {
    expect(buildSceneRuntimeRestartKey(base)).toBe(buildSceneRuntimeRestartKey({ ...base }))
  })

  it('includes playMode and render-quality flags', () => {
    const a = buildSceneRuntimeRestartKey(base)
    const b = buildSceneRuntimeRestartKey({ ...base, playMode: true })
    const c = buildSceneRuntimeRestartKey({ ...base, logarithmicDepthBuffer: true })
    expect(a).not.toBe(b)
    expect(a).not.toBe(c)
  })

  it('does not encode shadow settings (shadows are incremental in SceneView)', () => {
    expect(buildSceneRuntimeRestartKey(base)).not.toMatch(/shadow/i)
  })
})

describe('isStaleSceneRuntimeLoadGeneration', () => {
  it('is stale when cancelled', () => {
    expect(isStaleSceneRuntimeLoadGeneration(() => true, { current: 1 }, 1)).toBe(true)
  })

  it('is stale when effectId differs', () => {
    expect(isStaleSceneRuntimeLoadGeneration(() => false, { current: 2 }, 1)).toBe(true)
  })

  it('is fresh when active and effectId matches', () => {
    expect(isStaleSceneRuntimeLoadGeneration(() => false, { current: 3 }, 3)).toBe(false)
  })
})

vi.mock('@/runtime/renderItemRegistry', () => ({
  RenderItemRegistry: {
    create: vi.fn(() => ({ mockRegistry: true, clear: vi.fn() })),
  },
}))

vi.mock('@/runtime/restoreInitialPoses', () => ({
  restoreInitialPosesIntoRegistry: vi.fn(),
}))

describe('canApplySceneRuntimeRegistryGeneration', () => {
  it('is false when cancelled', () => {
    expect(canApplySceneRuntimeRegistryGeneration(() => true, { current: 1 }, 1)).toBe(false)
  })

  it('is false when effectId differs', () => {
    expect(canApplySceneRuntimeRegistryGeneration(() => false, { current: 2 }, 1)).toBe(false)
  })

  it('is true when active and effectId matches', () => {
    expect(canApplySceneRuntimeRegistryGeneration(() => false, { current: 3 }, 3)).toBe(true)
  })
})

describe('runSceneRuntimePhysicsAndRegistry', () => {
  beforeEach(() => {
    vi.mocked(RenderItemRegistry.create).mockClear()
    vi.mocked(restoreInitialPosesIntoRegistry).mockClear()
  })

  it('sync path sets registry epoch when runPhysics is false', () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    const installPickGizmoIfBuilder = vi.fn()
    runSceneRuntimePhysicsAndRegistry({
      config: {
        world: minimalWorld,
        restartKey: 'k',
        host,
        container: document.createElement('div'),
        handles,
        runPhysics: false,
        runScripts: false,
        shadowsEnabled: true,
      },
      host,
      handles,
      deps: createSessionTestDeps(vi.fn() as never),
      cancelled: () => false,
      currentEffectId: handles.effectIdRef.current,
      loadedWorld: minimalWorld,
      entities: [],
      installPickGizmoIfBuilder,
    })

    expect(RenderItemRegistry.create).toHaveBeenCalledWith(
      [],
      null,
      expect.any(Function),
      undefined,
      undefined,
      undefined,
    )
    expect(handles.registryRef.current).toMatchObject({ mockRegistry: true })
    expect(restoreInitialPosesIntoRegistry).toHaveBeenCalled()
    expect(installPickGizmoIfBuilder).toHaveBeenCalled()
    expect(host.setRegistryEpoch).toHaveBeenCalledWith(expect.any(Function))
  })

  it('waits for transformer initialization before notifying the restore path', async () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    let initialized!: () => void
    const ready = new Promise<void>(resolve => { initialized = resolve })
    const onRegistryReady = vi.fn()
    vi.mocked(RenderItemRegistry.create).mockReturnValueOnce({ waitForTransformerInitialization: () => ready } as never)
    runSceneRuntimePhysicsAndRegistry({
      config: {
        world: minimalWorld, restartKey: 'restore', host, container: document.createElement('div'),
        handles, runPhysics: false, runScripts: true, shadowsEnabled: false,
        gameTesterRestore: {
          version: GAME_TESTER_SNAPSHOT_VERSION, worldHash: gameTesterWorldHash(minimalWorld), worldId: null,
          capturedAt: new Date().toISOString(), buildId: null,
          simulation: { tick: 20, time: 1 / 3, entities: [], activeAvatarId: null, scripts: null },
          camera: null, diagnostics: { unsupported: [] },
        },
      },
      host, handles, deps: createSessionTestDeps(vi.fn() as never), cancelled: () => false,
      currentEffectId: handles.effectIdRef.current, loadedWorld: minimalWorld, entities: [],
      installPickGizmoIfBuilder: vi.fn(), onRegistryReady,
    })
    expect(onRegistryReady).not.toHaveBeenCalled()
    initialized()
    await ready
    expect(onRegistryReady).toHaveBeenCalledOnce()
  })

  it.each(['transformer', 'rapier import', 'rapier world'] as const)('reports %s rejection to active restores', async (failure) => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    const deps = createSessionTestDeps(vi.fn() as never)
    const error = new Error('restore failed')
    const onRegistryError = vi.fn()
    const onRegistryReady = vi.fn()
    if (failure === 'transformer') vi.mocked(RenderItemRegistry.create).mockReturnValueOnce({ waitForTransformerInitialization: () => Promise.reject(error) } as never)
    if (failure === 'rapier import') deps.importRapierPhysics = vi.fn().mockRejectedValue(error)
    if (failure === 'rapier world') deps.importRapierPhysics = vi.fn().mockResolvedValue({ createPhysicsWorld: vi.fn().mockRejectedValue(error) })
    runSceneRuntimePhysicsAndRegistry({
      config: {
        world: minimalWorld, restartKey: 'restore', host, container: document.createElement('div'),
        handles, runPhysics: failure !== 'transformer', runScripts: true, shadowsEnabled: false,
        gameTesterRestore: {
          version: GAME_TESTER_SNAPSHOT_VERSION, worldHash: gameTesterWorldHash(minimalWorld), worldId: null,
          capturedAt: new Date().toISOString(), buildId: null,
          simulation: { tick: 20, time: 1 / 3, entities: [], activeAvatarId: null, scripts: null },
          camera: null, diagnostics: { unsupported: [] },
        },
      },
      host, handles, deps, cancelled: () => false,
      currentEffectId: handles.effectIdRef.current, loadedWorld: minimalWorld, entities: [],
      installPickGizmoIfBuilder: vi.fn(), onRegistryReady, onRegistryError,
    })
    await vi.waitFor(() => expect(onRegistryError).toHaveBeenCalledWith(error))
    expect(onRegistryError).toHaveBeenCalledOnce()
    expect(onRegistryReady).not.toHaveBeenCalled()
  })

  it.each(['new generation', 'disposal'] as const)('ignores a transformer failure after %s', async (reason) => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    let cancelled = false
    let reject!: (error: Error) => void
    const ready = new Promise<void>((_resolve, onReject) => { reject = onReject })
    const onRegistryError = vi.fn()
    vi.mocked(RenderItemRegistry.create).mockReturnValueOnce({ waitForTransformerInitialization: () => ready } as never)
    runSceneRuntimePhysicsAndRegistry({
      config: {
        world: minimalWorld, restartKey: 'restore', host, container: document.createElement('div'),
        handles, runPhysics: false, runScripts: true, shadowsEnabled: false,
        gameTesterRestore: {
          version: GAME_TESTER_SNAPSHOT_VERSION, worldHash: gameTesterWorldHash(minimalWorld), worldId: null,
          capturedAt: new Date().toISOString(), buildId: null,
          simulation: { tick: 20, time: 1 / 3, entities: [], activeAvatarId: null, scripts: null },
          camera: null, diagnostics: { unsupported: [] },
        },
      },
      host, handles, deps: createSessionTestDeps(vi.fn() as never), cancelled: () => cancelled,
      currentEffectId: handles.effectIdRef.current, loadedWorld: minimalWorld, entities: [],
      installPickGizmoIfBuilder: vi.fn(), onRegistryError,
    })
    if (reason === 'new generation') handles.effectIdRef.current += 1
    else cancelled = true
    reject(new Error('stale'))
    await Promise.resolve()
    await Promise.resolve()
    expect(onRegistryError).not.toHaveBeenCalled()
  })

  it('adopts and restores the registry before notifying readiness and installing Builder controls', () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    const order: string[] = []
    const registry = { mockRegistry: true } as unknown as RenderItemRegistry
    vi.mocked(RenderItemRegistry.create).mockReturnValueOnce(registry)
    vi.mocked(restoreInitialPosesIntoRegistry).mockImplementationOnce(() => { order.push('restore') })
    vi.mocked(host.setRegistryEpoch).mockImplementation(() => { order.push('epoch') })
    runSceneRuntimePhysicsAndRegistry({
      config: {
        world: minimalWorld, restartKey: 'activation', host, container: document.createElement('div'),
        handles, runPhysics: false, runScripts: false, shadowsEnabled: false,
      },
      host, handles, deps: createSessionTestDeps(vi.fn() as never), cancelled: () => false,
      currentEffectId: handles.effectIdRef.current, loadedWorld: minimalWorld, entities: [],
      onRegistryAdopted: adopted => {
        expect(adopted).toBe(registry)
        expect(handles.registryRef.current).toBe(registry)
        order.push('adopt')
      },
      onRegistryReady: () => { order.push('ready') },
      installPickGizmoIfBuilder: () => { order.push('install') },
    })
    expect(order).toEqual(['adopt', 'restore', 'ready', 'install', 'epoch'])
  })

  it('does not install Builder controls if readiness synchronously stops the session', () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    let cancelled = false
    const installPickGizmoIfBuilder = vi.fn()
    runSceneRuntimePhysicsAndRegistry({
      config: {
        world: minimalWorld, restartKey: 'activation', host, container: document.createElement('div'),
        handles, runPhysics: false, runScripts: false, shadowsEnabled: false,
      },
      host, handles, deps: createSessionTestDeps(vi.fn() as never), cancelled: () => cancelled,
      currentEffectId: handles.effectIdRef.current, loadedWorld: minimalWorld, entities: [],
      onRegistryReady: () => { cancelled = true }, installPickGizmoIfBuilder,
    })
    expect(installPickGizmoIfBuilder).not.toHaveBeenCalled()
    expect(host.setRegistryEpoch).not.toHaveBeenCalled()
  })

  it('reports synchronous registry creation errors to the active session', () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    const error = new Error('registry creation failed')
    const onRegistryError = vi.fn()
    vi.mocked(RenderItemRegistry.create).mockImplementationOnce(() => { throw error })
    runSceneRuntimePhysicsAndRegistry({
      config: {
        world: minimalWorld, restartKey: 'activation', host, container: document.createElement('div'),
        handles, runPhysics: false, runScripts: false, shadowsEnabled: false,
      },
      host, handles, deps: createSessionTestDeps(vi.fn() as never), cancelled: () => false,
      currentEffectId: handles.effectIdRef.current, loadedWorld: minimalWorld, entities: [],
      installPickGizmoIfBuilder: vi.fn(), onRegistryError,
    })
    expect(onRegistryError).toHaveBeenCalledExactlyOnceWith(error)
    expect(handles.registryRef.current).toBeNull()
    expect(host.setRegistryEpoch).not.toHaveBeenCalled()
  })

  it('does not report restore readiness after the generation changes', async () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    let initialized!: () => void
    const ready = new Promise<void>(resolve => { initialized = resolve })
    const onRegistryReady = vi.fn()
    vi.mocked(RenderItemRegistry.create).mockReturnValueOnce({ waitForTransformerInitialization: () => ready } as never)
    runSceneRuntimePhysicsAndRegistry({
      config: {
        world: minimalWorld, restartKey: 'restore', host, container: document.createElement('div'),
        handles, runPhysics: false, runScripts: true, shadowsEnabled: false,
        gameTesterRestore: createRestoreSnapshot(),
      },
      host, handles, deps: createSessionTestDeps(vi.fn() as never), cancelled: () => false,
      currentEffectId: handles.effectIdRef.current, loadedWorld: minimalWorld, entities: [],
      installPickGizmoIfBuilder: vi.fn(), onRegistryReady,
    })
    handles.effectIdRef.current++
    initialized()
    await ready
    expect(onRegistryReady).not.toHaveBeenCalled()
  })

  it('async physics path assigns registry when effect stays active', async () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    handles.effectIdRef.current = 1
    const pwDispose = vi.fn()
    const setGravity = vi.fn()
    const createPhysicsWorld = vi.fn(() =>
      Promise.resolve({ dispose: pwDispose, setGravity }),
    )
    const deps = createSessionTestDeps(vi.fn() as never)
    deps.importRapierPhysics = vi.fn(() =>
      Promise.resolve({ createPhysicsWorld } as never),
    )

    runSceneRuntimePhysicsAndRegistry({
      config: {
        world: minimalWorld,
        restartKey: 'k',
        host,
        container: document.createElement('div'),
        handles,
        runPhysics: true,
        runScripts: false,
        shadowsEnabled: true,
      },
      host,
      handles,
      deps,
      cancelled: () => false,
      currentEffectId: 1,
      loadedWorld: minimalWorld,
      entities: [],
      installPickGizmoIfBuilder: vi.fn(),
    })

    await vi.waitFor(() => {
      expect(handles.physicsRef.current).not.toBeNull()
    })
    expect(setGravity).toHaveBeenCalled()
    expect(host.setRegistryEpoch).toHaveBeenCalled()
    expect(pwDispose).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'edited gravity', gravity: [0, -30, 2] as [number, number, number], expected: [0, -30, 2] },
    { name: 'default gravity', gravity: undefined, expected: DEFAULT_GRAVITY },
  ])('applies $name from the current document when physics finishes', async ({ gravity, expected }) => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    const deps = createSessionTestDeps(vi.fn() as never)
    let resolvePhysics!: (physics: { dispose: () => void; setGravity: ReturnType<typeof vi.fn> }) => void
    const physicsReady = new Promise<{ dispose: () => void; setGravity: ReturnType<typeof vi.fn> }>(resolve => {
      resolvePhysics = resolve
    })
    const createPhysicsWorld = vi.fn(() => physicsReady)
    deps.importRapierPhysics = vi.fn(async () => ({ createPhysicsWorld }) as never)
    const loadedWorld: RennWorld = { ...minimalWorld, world: { gravity: [0, -5, 0] } }
    handles.worldRef.current = loadedWorld

    runSceneRuntimePhysicsAndRegistry({
      config: {
        world: loadedWorld, restartKey: 'gravity', host, container: document.createElement('div'),
        handles, runPhysics: true, runScripts: false, shadowsEnabled: false,
      },
      host, handles, deps, cancelled: () => false, currentEffectId: handles.effectIdRef.current,
      loadedWorld, entities: [], installPickGizmoIfBuilder: vi.fn(),
    })

    await vi.waitFor(() => expect(createPhysicsWorld).toHaveBeenCalledOnce())
    handles.worldRef.current = { ...loadedWorld, world: { gravity } }
    const physics = { dispose: vi.fn(), setGravity: vi.fn() }
    resolvePhysics(physics)
    await vi.waitFor(() => expect(handles.physicsRef.current).toBe(physics))
    expect(physics.setGravity).toHaveBeenCalledExactlyOnceWith(expected)
    expect(physics.dispose).not.toHaveBeenCalled()
  })

  it('disposes cancelled physics without applying the current document gravity', async () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    const deps = createSessionTestDeps(vi.fn() as never)
    let cancelled = false
    let resolvePhysics!: (physics: { dispose: () => void; setGravity: ReturnType<typeof vi.fn> }) => void
    const physicsReady = new Promise<{ dispose: () => void; setGravity: ReturnType<typeof vi.fn> }>(resolve => {
      resolvePhysics = resolve
    })
    const createPhysicsWorld = vi.fn(() => physicsReady)
    deps.importRapierPhysics = vi.fn(async () => ({ createPhysicsWorld }) as never)
    runSceneRuntimePhysicsAndRegistry({
      config: {
        world: minimalWorld, restartKey: 'gravity', host, container: document.createElement('div'),
        handles, runPhysics: true, runScripts: false, shadowsEnabled: false,
      },
      host, handles, deps, cancelled: () => cancelled, currentEffectId: handles.effectIdRef.current,
      loadedWorld: minimalWorld, entities: [], installPickGizmoIfBuilder: vi.fn(),
    })

    await vi.waitFor(() => expect(createPhysicsWorld).toHaveBeenCalledOnce())
    cancelled = true
    const physics = { dispose: vi.fn(), setGravity: vi.fn() }
    resolvePhysics(physics)
    await vi.waitFor(() => expect(physics.dispose).toHaveBeenCalledOnce())
    expect(physics.setGravity).not.toHaveBeenCalled()
    expect(handles.physicsRef.current).toBeNull()
    expect(handles.registryRef.current).toBeNull()
  })

  it('disposes pw when physics completes after effectId bump', async () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    handles.effectIdRef.current = 1
    const pwDispose = vi.fn()
    let resolvePw!: (pw: { dispose: () => void; setGravity: () => void }) => void
    const createPhysicsWorld = vi.fn(
      () =>
        new Promise<{ dispose: () => void; setGravity: () => void }>((resolve) => {
          resolvePw = resolve
        }),
    )
    const deps = createSessionTestDeps(vi.fn() as never)
    deps.importRapierPhysics = vi.fn(() =>
      Promise.resolve({ createPhysicsWorld } as never),
    )

    runSceneRuntimePhysicsAndRegistry({
      config: {
        world: minimalWorld,
        restartKey: 'k',
        host,
        container: document.createElement('div'),
        handles,
        runPhysics: true,
        runScripts: false,
        shadowsEnabled: true,
      },
      host,
      handles,
      deps,
      cancelled: () => false,
      currentEffectId: 1,
      loadedWorld: minimalWorld,
      entities: [],
      installPickGizmoIfBuilder: vi.fn(),
    })

    await Promise.resolve()
    handles.effectIdRef.current = 2
    resolvePw({ dispose: pwDispose, setGravity: vi.fn() })
    await Promise.resolve()

    expect(pwDispose).toHaveBeenCalledTimes(1)
    expect(handles.physicsRef.current).toBeNull()
    expect(host.setRegistryEpoch).not.toHaveBeenCalled()
  })
})

describe('disposeAssetResolverIfStaleLoadWorld', () => {
  it('disposes resolver when present', () => {
    const dispose = vi.fn()
    disposeAssetResolverIfStaleLoadWorld({ dispose } as never)
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('no-ops when resolver is null', () => {
    expect(() => disposeAssetResolverIfStaleLoadWorld(null)).not.toThrow()
  })
})

describe('stale scene resource cleanup', () => {
  it('releases only the stale scene reference to shared geometry and materials', () => {
    const geometry = acquireGeometry('runtime-ownership-geometry', () => new THREE.BoxGeometry())
    const material = acquireMaterial('runtime-ownership-material', () => new THREE.MeshBasicMaterial())
    const freshGeometry = acquireGeometry('runtime-ownership-geometry', () => new THREE.BoxGeometry())
    const freshMaterial = acquireMaterial('runtime-ownership-material', () => new THREE.MeshBasicMaterial())
    const geometryDispose = vi.spyOn(geometry, 'dispose')
    const materialDispose = vi.spyOn(material, 'dispose')
    const stale = { mesh: new THREE.Mesh(geometry, material) }
    const fresh = { mesh: new THREE.Mesh(freshGeometry, freshMaterial) }

    disposeStaleLoadWorldEntities([stale] as never)
    expect(geometryDispose).not.toHaveBeenCalled()
    expect(materialDispose).not.toHaveBeenCalled()
    disposeStaleLoadWorldEntities([fresh] as never)
    expect(geometryDispose).toHaveBeenCalledOnce()
    expect(materialDispose).toHaveBeenCalledOnce()
  })
})

function createSessionTestDeps(
  loadWorldImpl: SceneRuntimeRuntimeDeps['loadWorld'],
): SceneRuntimeRuntimeDeps {
  return {
    loadWorld: loadWorldImpl,
    warmUpRendererTextures: vi.fn(),
    scheduleMaterialTextureDecodePrefetch: vi.fn(() => ({ cancel: vi.fn() })),
    collectMaterialMapAssetIds: vi.fn(() => []),
    requestAnimationFrame: vi.fn(() => 1),
    cancelAnimationFrame: vi.fn(),
    importRapierPhysics: vi.fn(() =>
      Promise.resolve({
        createPhysicsWorld: vi.fn(() => Promise.resolve({ dispose: vi.fn(), setGravity: vi.fn() })),
      } as never),
    ),
  }
}

function createRestoreSnapshot(): import('@/gameTester/snapshot').GameTesterSnapshot {
  return {
    version: GAME_TESTER_SNAPSHOT_VERSION, worldHash: gameTesterWorldHash(minimalWorld), worldId: null,
    capturedAt: new Date().toISOString(), buildId: null,
    simulation: { tick: 20, time: 1 / 3, entities: [], activeAvatarId: null, scripts: null },
    camera: null, diagnostics: { unsupported: [] },
  }
}

describe('Game Tester bootstrap restore ownership', () => {
  it('reports a fatal physics bootstrap failure and keeps the simulation locked', async () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    handles.gameTesterRestoringRef = { current: false }
    const deps = createSessionTestDeps(vi.fn(async () => ({
      scene: new THREE.Scene(), entities: [], world: minimalWorld, assetResolver: null, warnings: [],
    })) as never)
    deps.importRapierPhysics = vi.fn().mockRejectedValue(new Error('Physics initialization failed'))
    const onGameTesterRestored = vi.fn()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const session = createSceneRuntimeSession({
      world: minimalWorld, restartKey: 'fatal', host, handles, container: document.createElement('div'),
      runPhysics: true, runScripts: false, shadowsEnabled: false,
      gameTesterRestore: createRestoreSnapshot(), onGameTesterRestored,
    }, deps)
    try {
      session.start()
      await vi.waitFor(() => expect(onGameTesterRestored).toHaveBeenCalledOnce())
      expect(onGameTesterRestored).toHaveBeenCalledWith({ ok: false, fatal: true, warnings: ['Physics initialization failed'] })
      expect(handles.gameTesterRestoringRef.current).toBe(true)
      expect(host.setWorldLoadError).toHaveBeenCalledWith('Physics initialization failed')
    } finally { session.dispose(); log.mockRestore() }
  })

  it('unlocks the simulation after a partially applied restore', async () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    handles.gameTesterRestoringRef = { current: false }
    vi.mocked(RenderItemRegistry.create).mockReturnValueOnce({
      waitForTransformerInitialization: () => Promise.resolve(), clear: vi.fn(),
    } as never)
    const partial = { ok: false, warnings: ['Missing entity'] }
    const restore = vi.spyOn(browserState, 'restoreBrowserSnapshot').mockReturnValue(partial)
    const deps = createSessionTestDeps(vi.fn(async () => ({
      scene: new THREE.Scene(), entities: [], world: minimalWorld, assetResolver: null, warnings: [],
    })) as never)
    const onGameTesterRestored = vi.fn()
    const session = createSceneRuntimeSession({
      world: minimalWorld, restartKey: 'partial', host, handles, container: document.createElement('div'),
      runPhysics: false, runScripts: false, shadowsEnabled: false,
      gameTesterRestore: createRestoreSnapshot(), onGameTesterRestored,
    }, deps)
    try {
      session.start()
      expect(handles.gameTesterRestoringRef.current).toBe(true)
      await vi.waitFor(() => expect(onGameTesterRestored).toHaveBeenCalledWith(partial))
      expect(handles.gameTesterRestoringRef.current).toBe(false)
      expect(restore).toHaveBeenCalledOnce()
    } finally { session.dispose(); restore.mockRestore() }
  })

  it.each(['resolve', 'reject'] as const)('ignores a stale transformer %s after a new scene starts', async (settle) => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    handles.gameTesterRestoringRef = { current: false }
    let resolveOld!: () => void
    let rejectOld!: (error: Error) => void
    let resolveNew!: () => void
    const oldReady = new Promise<void>((resolve, reject) => { resolveOld = resolve; rejectOld = reject })
    const newReady = new Promise<void>(resolve => { resolveNew = resolve })
    const oldRegistry = { waitForTransformerInitialization: () => oldReady, clear: vi.fn() }
    const newRegistry = { waitForTransformerInitialization: () => newReady, clear: vi.fn() }
    vi.mocked(RenderItemRegistry.create).mockReturnValueOnce(oldRegistry as never).mockReturnValueOnce(newRegistry as never)
    const restore = vi.spyOn(browserState, 'restoreBrowserSnapshot').mockReturnValue({ ok: true, warnings: [] })
    const deps = createSessionTestDeps(vi.fn(async () => ({
      scene: new THREE.Scene(), entities: [], world: minimalWorld, assetResolver: null, warnings: [],
    })) as never)
    const onGameTesterRestored = vi.fn()
    const session = createSceneRuntimeSession({
      world: minimalWorld, restartKey: 'restart', host, handles, container: document.createElement('div'),
      runPhysics: false, runScripts: false, shadowsEnabled: false,
      gameTesterRestore: createRestoreSnapshot(), onGameTesterRestored,
    }, deps)
    try {
      session.start()
      await vi.waitFor(() => expect(handles.registryRef.current).toBe(oldRegistry))
      session.start()
      await vi.waitFor(() => expect(handles.registryRef.current).toBe(newRegistry))
      if (settle === 'resolve') resolveOld()
      else rejectOld(new Error('Stale failure'))
      await Promise.resolve()
      await Promise.resolve()
      expect(onGameTesterRestored).not.toHaveBeenCalled()
      expect(restore).not.toHaveBeenCalled()
      expect(handles.gameTesterRestoringRef.current).toBe(true)
      resolveNew()
      await vi.waitFor(() => expect(onGameTesterRestored).toHaveBeenCalledOnce())
      expect(handles.gameTesterRestoringRef.current).toBe(false)
    } finally { session.dispose(); restore.mockRestore() }
  })
})

describe('createSceneRuntimeSession load path', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('initializes the camera orbit from the supplied config during scene load', async () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    const scene = new THREE.Scene()
    const documentCamera = { control: 'follow', mode: 'thirdPerson', target: 'player', distance: 18 } as const
    const cameraConfig = { ...documentCamera, distance: 4.5 }
    scene.userData.camera = { ...documentCamera }
    const world: RennWorld = { ...minimalWorld, world: { ...minimalWorld.world, camera: documentCamera } }
    const deps = createSessionTestDeps(vi.fn(async () => ({
      scene, entities: [], world, assetResolver: null, warnings: [],
    })) as never)
    const session = createSceneRuntimeSession({
      world, cameraConfig, restartKey: 'camera-config', host, handles,
      container: document.createElement('div'), runPhysics: false, runScripts: false, shadowsEnabled: true,
    }, deps)
    try {
      session.start()
      await vi.waitFor(() => expect(handles.cameraCtrlRef.current).not.toBeNull())
      expect(handles.cameraCtrlRef.current?.captureAvatarFocusState()).toMatchObject({
        control: 'follow', mode: 'thirdPerson', target: 'player', distance: 4.5, orbitDistance: 4.5,
      })
      expect(scene.userData.camera).toEqual(documentCamera)
    } finally {
      session.dispose()
    }
  })

  it('completes load path with fake loadWorld and clears bootstrap pending', async () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientWidth', { value: 640, configurable: true })
    Object.defineProperty(container, 'clientHeight', { value: 480, configurable: true })

    const scene = new THREE.Scene()
    const loadWorld = vi.fn(async () => ({
      scene,
      entities: [],
      world: minimalWorld,
      assetResolver: { dispose: vi.fn() },
      warnings: [] as string[],
    })) as unknown as SceneRuntimeRuntimeDeps['loadWorld']
    const deps = createSessionTestDeps(loadWorld)

    const session = createSceneRuntimeSession(
      {
        world: minimalWorld,
        restartKey: 'k',
        host,
        container,
        handles,
        runPhysics: false,
        runScripts: false,
        shadowsEnabled: true,
      },
      deps,
    )

    session.start()
    expect(host.setSceneBootstrapPending).toHaveBeenCalledWith(true)
    await vi.waitFor(() => {
      expect(host.setScene).toHaveBeenCalledWith(scene)
    })
    expect(deps.warmUpRendererTextures).toHaveBeenCalled()
    expect(host.setSceneBootstrapPending).toHaveBeenLastCalledWith(false)
    session.dispose()
  })

  it('disposes resolver and skips host scene when disposed before loadWorld resolves', async () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    const container = document.createElement('div')
    const resolverDispose = vi.fn()
    let resolveLoad!: (value: unknown) => void
    const loadWorld = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveLoad = resolve
        }),
    )
    const deps = createSessionTestDeps(loadWorld as SceneRuntimeRuntimeDeps['loadWorld'])

    const session = createSceneRuntimeSession(
      {
        world: minimalWorld,
        restartKey: 'k',
        host,
        container,
        handles,
        runPhysics: false,
        runScripts: false,
        shadowsEnabled: true,
      },
      deps,
    )

    session.start()
    session.dispose()
    const loadedScene = new THREE.Scene()
    resolveLoad({
      scene: loadedScene,
      entities: [],
      world: minimalWorld,
      assetResolver: { dispose: resolverDispose },
      warnings: [],
    })
    await Promise.resolve()
    expect(resolverDispose).toHaveBeenCalledTimes(1)
    expect(host.setScene).not.toHaveBeenCalledWith(loadedScene)
  })

  it('drops stale loadWorld result when start() bumps effectId', async () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientWidth', { value: 800, configurable: true })
    Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true })

    const staleResolverDispose = vi.fn()
    const freshScene = new THREE.Scene()
    let firstResolve!: (value: unknown) => void
    let call = 0
    const loadWorld = vi.fn(
      () =>
        new Promise((resolve) => {
          call += 1
          if (call === 1) firstResolve = resolve
          else {
            resolve({
              scene: freshScene,
              entities: [],
              world: minimalWorld,
              assetResolver: { dispose: vi.fn() },
              warnings: [],
            })
          }
        }),
    )
    const deps = createSessionTestDeps(loadWorld as SceneRuntimeRuntimeDeps['loadWorld'])

    const session = createSceneRuntimeSession(
      {
        world: minimalWorld,
        restartKey: 'k',
        host,
        container,
        handles,
        runPhysics: false,
        runScripts: false,
        shadowsEnabled: true,
      },
      deps,
    )

    session.start()
    session.start()
    firstResolve({
      scene: new THREE.Scene(),
      entities: [],
      world: minimalWorld,
      assetResolver: { dispose: staleResolverDispose },
      warnings: [],
    })
    await vi.waitFor(() => {
      expect(host.setScene).toHaveBeenCalledWith(freshScene)
    })
    expect(staleResolverDispose).toHaveBeenCalledTimes(1)
    session.dispose()
  })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function createOwnershipSession(
  deps: SceneRuntimeRuntimeDeps,
  runPhysics = false,
) {
  const host = createHostSpy()
  const handles = createMinimalHandleBag()
  const container = document.createElement('div')
  const session = createSceneRuntimeSession({
    world: minimalWorld,
    restartKey: 'ownership',
    host,
    container,
    handles,
    runPhysics,
    runScripts: false,
    shadowsEnabled: true,
  }, deps)
  return { host, handles, container, session }
}

function ownershipLoadResult(scene = new THREE.Scene()) {
  const geometry = new THREE.BoxGeometry()
  const material = new THREE.MeshBasicMaterial()
  const mesh = new THREE.Mesh(geometry, material)
  const geometryDispose = vi.spyOn(geometry, 'dispose')
  const materialDispose = vi.spyOn(material, 'dispose')
  const resolverDispose = vi.fn()
  scene.add(mesh)
  return {
    result: {
      scene,
      entities: [{ entity: { id: 'ownership-entity' }, mesh }],
      world: minimalWorld,
      assetResolver: { dispose: resolverDispose },
      warnings: [],
    },
    geometryDispose,
    materialDispose,
    resolverDispose,
  }
}

// All continuations in these tests are promises. A task boundary lets the full
// load, renderer and physics chains settle before checking that nothing attached.
async function settleOwnershipContinuations() {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

describe('scene runtime asynchronous ownership', () => {
  it('lets a restart requested during teardown supersede the earlier restart', () => {
    const pending = deferred<unknown>()
    const loadWorld = vi.fn(() => pending.promise)
    const { session, host } = createOwnershipSession(createSessionTestDeps(loadWorld as never))
    session.start()
    let restarted = false
    vi.mocked(host.setSceneBootstrapPending).mockImplementation((pending) => {
      if (!pending && !restarted) {
        restarted = true
        session.start()
      }
    })

    session.start()
    expect(restarted).toBe(true)
    expect(loadWorld).toHaveBeenCalledTimes(2)
    session.dispose()
  })

  beforeEach(() => {
    vi.mocked(createSceneRenderer).mockClear()
  })

  it('releases the loaded scene without publishing it after disposal', async () => {
    const load = deferred<unknown>()
    const owned = ownershipLoadResult()
    const deps = createSessionTestDeps(vi.fn(() => load.promise) as never)
    const { session, host, handles, container } = createOwnershipSession(deps)
    session.start()
    session.dispose()
    vi.clearAllMocks()

    load.resolve(owned.result)
    await settleOwnershipContinuations()

    expect(owned.resolverDispose).toHaveBeenCalledTimes(1)
    expect(owned.geometryDispose).toHaveBeenCalledTimes(1)
    expect(owned.materialDispose).toHaveBeenCalledTimes(1)
    expect(host.setScene).not.toHaveBeenCalled()
    expect(host.setRenderer).not.toHaveBeenCalled()
    expect(handles.entitiesRef.current).toEqual([])
    expect(handles.assetResolverRef.current).toBeNull()
    expect(container.children).toHaveLength(0)
  })

  it('disposes a renderer that finishes after the session is disposed', async () => {
    const rendererReady = deferred<unknown>()
    const owned = ownershipLoadResult()
    const rendererDispose = vi.fn()
    const canvas = document.createElement('canvas')
    vi.mocked(createSceneRenderer).mockImplementationOnce(() => rendererReady.promise as never)
    const deps = createSessionTestDeps(vi.fn(async () => owned.result) as never)
    const { session, host, handles, container } = createOwnershipSession(deps)
    session.start()
    await vi.waitFor(() => expect(createSceneRenderer).toHaveBeenCalled())

    session.dispose()
    // The pending renderer may still be compiling these resources.
    expect(owned.resolverDispose).not.toHaveBeenCalled()
    expect(owned.geometryDispose).not.toHaveBeenCalled()
    expect(owned.materialDispose).not.toHaveBeenCalled()
    vi.clearAllMocks()
    container.appendChild(canvas)
    rendererReady.resolve({
      renderer: { domElement: canvas, dispose: rendererDispose },
      backend: 'webgl',
      meshlets: false,
      fallbackReason: null,
    })
    await settleOwnershipContinuations()

    expect(rendererDispose).toHaveBeenCalledTimes(1)
    expect(owned.resolverDispose).toHaveBeenCalledTimes(1)
    expect(owned.geometryDispose).toHaveBeenCalledTimes(1)
    expect(owned.materialDispose).toHaveBeenCalledTimes(1)
    expect(host.setRenderer).not.toHaveBeenCalled()
    expect(host.setCamera).not.toHaveBeenCalled()
    expect(handles.cameraCtrlRef.current).toBeNull()
    expect(handles.scriptRunnerRef.current).toBeNull()
    expect(handles.css2dRendererRef.current).toBeNull()
    expect(container.children).toHaveLength(0)
  })

  it('disposes a physics world that finishes after the session is disposed', async () => {
    const physicsReady = deferred<unknown>()
    const physics = { dispose: vi.fn(), setGravity: vi.fn() }
    const createPhysicsWorld = vi.fn(() => physicsReady.promise)
    const owned = ownershipLoadResult()
    const deps = createSessionTestDeps(vi.fn(async () => owned.result) as never)
    deps.importRapierPhysics = vi.fn(async () => ({ createPhysicsWorld }) as never)
    const { session, host, handles } = createOwnershipSession(deps, true)
    session.start()
    await vi.waitFor(() => expect(createPhysicsWorld).toHaveBeenCalled())

    session.dispose()
    vi.clearAllMocks()
    physicsReady.resolve(physics)
    await settleOwnershipContinuations()

    expect(physics.dispose).toHaveBeenCalledTimes(1)
    expect(physics.setGravity).not.toHaveBeenCalled()
    expect(handles.physicsRef.current).toBeNull()
    expect(handles.registryRef.current).toBeNull()
    expect(host.setRegistryEpoch).not.toHaveBeenCalled()
  })

  it('releases an older load without disturbing a newer scene', async () => {
    const oldLoad = deferred<unknown>()
    const old = ownershipLoadResult()
    const fresh = ownershipLoadResult()
    const loadWorld = vi.fn()
      .mockReturnValueOnce(oldLoad.promise)
      .mockResolvedValueOnce(fresh.result)
    const { session, host, handles } = createOwnershipSession(createSessionTestDeps(loadWorld as never))
    session.start()
    session.start()
    await vi.waitFor(() => expect(host.setScene).toHaveBeenCalledWith(fresh.result.scene))
    await settleOwnershipContinuations()
    const freshCamera = handles.cameraCtrlRef.current
    const freshRegistry = handles.registryRef.current
    const freshResolver = handles.assetResolverRef.current
    const freshEntities = handles.entitiesRef.current
    vi.mocked(host.setScene).mockClear()
    vi.mocked(host.setRenderer).mockClear()

    oldLoad.resolve(old.result)
    await settleOwnershipContinuations()

    expect(old.resolverDispose).toHaveBeenCalledTimes(1)
    expect(old.geometryDispose).toHaveBeenCalledTimes(1)
    expect(old.materialDispose).toHaveBeenCalledTimes(1)
    expect(fresh.resolverDispose).not.toHaveBeenCalled()
    expect(handles.cameraCtrlRef.current).toBe(freshCamera)
    expect(handles.registryRef.current).toBe(freshRegistry)
    expect(handles.assetResolverRef.current).toBe(freshResolver)
    expect(handles.entitiesRef.current).toBe(freshEntities)
    expect(host.setScene).not.toHaveBeenCalled()
    expect(host.setRenderer).not.toHaveBeenCalled()
    session.dispose()
  })

  it('keeps the newer scene and handles when an older renderer finishes', async () => {
    const rendererReady = deferred<unknown>()
    const old = ownershipLoadResult()
    const fresh = ownershipLoadResult()
    const oldRendererDispose = vi.fn()
    const canvas = document.createElement('canvas')
    vi.mocked(createSceneRenderer).mockImplementationOnce(() => rendererReady.promise as never)
    const loadWorld = vi.fn()
      .mockResolvedValueOnce(old.result)
      .mockResolvedValueOnce(fresh.result)
    const deps = createSessionTestDeps(loadWorld as never)
    const { session, host, handles, container } = createOwnershipSession(deps)
    session.start()
    await vi.waitFor(() => expect(createSceneRenderer).toHaveBeenCalled())
    session.start()
    await vi.waitFor(() => expect(host.setScene).toHaveBeenCalledWith(fresh.result.scene))
    await settleOwnershipContinuations()
    const freshCamera = handles.cameraCtrlRef.current
    const freshRegistry = handles.registryRef.current
    const freshResolver = handles.assetResolverRef.current
    const freshEntities = handles.entitiesRef.current
    expect(old.resolverDispose).not.toHaveBeenCalled()
    expect(old.geometryDispose).not.toHaveBeenCalled()
    expect(old.materialDispose).not.toHaveBeenCalled()
    vi.mocked(host.setScene).mockClear()
    vi.mocked(host.setRenderer).mockClear()

    container.appendChild(canvas)
    rendererReady.resolve({
      renderer: { domElement: canvas, dispose: oldRendererDispose },
      backend: 'webgl',
      meshlets: false,
      fallbackReason: null,
    })
    await settleOwnershipContinuations()

    expect(oldRendererDispose).toHaveBeenCalledTimes(1)
    expect(old.resolverDispose).toHaveBeenCalledTimes(1)
    expect(old.geometryDispose).toHaveBeenCalledTimes(1)
    expect(old.materialDispose).toHaveBeenCalledTimes(1)
    expect(fresh.resolverDispose).not.toHaveBeenCalled()
    expect(handles.cameraCtrlRef.current).toBe(freshCamera)
    expect(handles.registryRef.current).toBe(freshRegistry)
    expect(handles.assetResolverRef.current).toBe(freshResolver)
    expect(handles.entitiesRef.current).toBe(freshEntities)
    expect(host.setScene).not.toHaveBeenCalled()
    expect(host.setRenderer).not.toHaveBeenCalled()
    expect(canvas.parentNode).toBeNull()
    session.dispose()
  })
})

describe('disposeSceneRuntimeSession', () => {
  it('matches legacy SceneView cleanup order (physics ref before rAF; registry before dispose)', () => {
    const order: string[] = []
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    const container = document.createElement('div')
    const canvas = document.createElement('canvas')
    container.appendChild(canvas)
    const rend = new THREE.WebGLRenderer()
    Object.defineProperty(rend, 'domElement', { value: canvas, configurable: true })
    const pwDispose = vi.fn(() => order.push('physics-dispose'))
    handles.physicsRef.current = { dispose: pwDispose } as never
    const registryClear = vi.fn(() => order.push('registry'))
    handles.registryRef.current = { clear: registryClear } as never
    const rendDispose = vi.spyOn(rend, 'dispose').mockImplementation(() => {
      order.push('dom-renderer')
    })

    disposeSceneRuntimeSession({
      config: {
        world: minimalWorld,
        restartKey: 'k',
        host,
        container,
        handles,
        runPhysics: true,
        runScripts: false,
        shadowsEnabled: true,
      },
      host,
      handles,
      deps: {
        ...createSessionTestDeps(vi.fn() as never),
        cancelAnimationFrame: vi.fn(() => {
          order.push('raf')
          expect(handles.physicsRef.current).toBeNull()
        }),
      },
      scriptSnackbarTimer: { id: undefined },
      prefetchDisposer: null,
      gpu: { cam: null, rend, cameraCtrl: null },
      listeners: { ro: null, removeAvatarKeydown: undefined },
      markCancelled: vi.fn(),
    })

    expect(order).toEqual(['raf', 'registry', 'physics-dispose', 'dom-renderer'])
    rendDispose.mockRestore()
  })

  it('saves free-fly camera pose to savedCameraStateRef', () => {
    const host = createHostSpy()
    const handles = createMinimalHandleBag()
    const cam = new THREE.PerspectiveCamera()
    cam.position.set(1, 2, 3)
    cam.quaternion.set(0, 0, 0, 1)
    cam.up.set(0, 1, 0)
    const cameraCtrl = {
      getConfig: () => ({ control: 'free' as const }),
    }

    disposeSceneRuntimeSession({
      config: {
        world: minimalWorld,
        restartKey: 'k',
        host,
        container: document.createElement('div'),
        handles,
        runPhysics: false,
        runScripts: false,
        shadowsEnabled: true,
      },
      host,
      handles,
      deps: createSessionTestDeps(vi.fn() as never),
      scriptSnackbarTimer: { id: undefined },
      prefetchDisposer: null,
      gpu: { cam, rend: null, cameraCtrl: cameraCtrl as never },
      listeners: { ro: null, removeAvatarKeydown: undefined },
      markCancelled: vi.fn(),
    })

    expect(handles.savedCameraStateRef.current?.position.toArray()).toEqual([1, 2, 3])
  })
})

describe('createSceneRuntimeSessionStub', () => {
  it('start toggles bootstrap pending; dispose clears scene graph state', () => {
    const host = createHostSpy()
    const session = createSceneRuntimeSessionStub({
      world: minimalWorld,
      restartKey: 'k',
      host,
      container: document.createElement('div'),
      handles: createMinimalHandleBag(),
      runPhysics: true,
      runScripts: true,
      shadowsEnabled: true,
    })

    session.start()
    expect(host.setSceneBootstrapPending).toHaveBeenCalledWith(true)
    expect(host.setSceneBootstrapPending).toHaveBeenCalledWith(false)

    session.dispose()
    expect(host.setScene).toHaveBeenCalledWith(null)
    expect(host.setCamera).toHaveBeenCalledWith(null)
    expect(host.setRenderer).toHaveBeenCalledWith(null)
    expect(host.resetHud).toHaveBeenCalled()

    session.start()
    expect(host.setSceneBootstrapPending).toHaveBeenCalledTimes(2)
  })
})

it('sizes an initially hidden scene and removes its resize listener on disposal', async () => {
  const disconnect = vi.fn()
  const observe = vi.fn()
  vi.stubGlobal('ResizeObserver', class {
    observe = observe
    disconnect = disconnect
    unobserve() {}
  })
  const loadWorld = vi.fn(async () => ({
    scene: new THREE.Scene(), entities: [], world: minimalWorld,
    assetResolver: { dispose: vi.fn() }, warnings: [],
  })) as unknown as SceneRuntimeRuntimeDeps['loadWorld']
  const { session, host, handles, container } = createOwnershipSession(createSessionTestDeps(loadWorld))
  const removeListener = vi.spyOn(window, 'removeEventListener')
  try {
    session.start()
    await vi.waitFor(() => expect(observe).toHaveBeenCalledWith(container))
    const camera = vi.mocked(host.setCamera).mock.calls.find(([value]) => value !== null)?.[0]
    expect(camera?.aspect).toBeCloseTo(800 / 600)
    expect(handles.css2dRendererRef.current?.domElement.style.width).toBe('800px')
    expect(handles.css2dRendererRef.current?.domElement.style.height).toBe('600px')
    const resizeHandler = handles.resizeHandlerRef.current
    expect(resizeHandler).toBeTypeOf('function')
    window.dispatchEvent(new Event('resize'))
    expect(camera?.aspect).toBe(1)
    expect(handles.css2dRendererRef.current?.domElement.style.width).toBe('1px')
    session.dispose()
    expect(disconnect).toHaveBeenCalledOnce()
    expect(removeListener).toHaveBeenCalledWith('resize', resizeHandler)
    expect(handles.resizeHandlerRef.current).toBeNull()
  } finally {
    session.dispose()
    removeListener.mockRestore()
    vi.unstubAllGlobals()
  }
})

/**
 * `ownershipLoadResult` plus the extra lights a lit world creates: one `world.pointLights` and one
 * `world.spotLights` entry on top of the ambient + directional pair. The loader owns the handle
 * write (`loadWorld.ts:150-151`), which these tests mirror because they inject `loadWorld`.
 */
function litOwnershipLoadResult() {
  const owned = ownershipLoadResult()
  const scene = owned.result.scene
  scene.add(new THREE.AmbientLight(0xffffff, 1))
  scene.add(new THREE.DirectionalLight(0xffffff, 1))
  const extraLights = createWorldLights(scene, {
    pointLights: [{ position: [0, 6, -30], intensity: 40 }],
    spotLights: [{ position: [0, 12, -29], target: [0, 1.4, -32.3] }],
  })
  getSceneUserData(scene).worldLights = extraLights
  const [pointLight, spotLight] = extraLights
  return { ...owned, scene, pointLight, spotLight, spotTarget: (spotLight as THREE.SpotLight).target }
}

/** Lights still attached to a scene, whatever their kind. */
function attachedLights(scene: THREE.Scene): THREE.Light[] {
  const lights: THREE.Light[] = []
  scene.traverse((child) => {
    if ((child as THREE.Light).isLight) lights.push(child as THREE.Light)
  })
  return lights
}

// The three release paths (`sceneRuntimeSessionTeardown.ts:66`, `sceneRuntimeLoadResources.ts:30`,
// `sceneRuntimeSession.ts:342`) plus the stale-load path (`sceneRuntimeSession.ts:392`) only differ
// in which caller reaches `disposeWorldLights`; each test below deletes one call and goes red.
describe('world light disposal on the scene release paths', () => {
  it('disposes the point light, the spot light and its target on session teardown', async () => {
    const first = litOwnershipLoadResult()
    const second = litOwnershipLoadResult()
    const loadWorld = vi.fn().mockResolvedValueOnce(first.result).mockResolvedValueOnce(second.result)
    const deps = createSessionTestDeps(loadWorld as never)
    const { session, host, handles, container } = createOwnershipSession(deps)
    session.start()
    await vi.waitFor(() => expect(host.setScene).toHaveBeenCalledWith(first.scene))
    await settleOwnershipContinuations()
    expect(attachedLights(first.scene)).toHaveLength(4) // ambient + directional + point + spot
    expect(first.scene.children).toContain(first.spotTarget)
    const pointDispose = vi.spyOn(first.pointLight, 'dispose')
    const spotDispose = vi.spyOn(first.spotLight, 'dispose')

    session.dispose()

    // The extras and the spot target leave the graph; ambient + directional stay exactly as loaded.
    expect(first.scene.children).not.toContain(first.pointLight)
    expect(first.scene.children).not.toContain(first.spotLight)
    expect(first.scene.children).not.toContain(first.spotTarget)
    expect(first.spotTarget.parent).toBeNull()
    expect(attachedLights(first.scene)).toHaveLength(2)
    expect(pointDispose).toHaveBeenCalledTimes(1)
    expect(spotDispose).toHaveBeenCalledTimes(1)
    // The handle is cleared, so no later teardown path can double-dispose these lights.
    expect(getSceneUserData(first.scene).worldLights).toBeUndefined()

    // The next run on the same handle bag starts from the world's own count, not from 4 extras.
    vi.mocked(host.setScene).mockClear()
    const next = createSceneRuntimeSession({
      world: minimalWorld, restartKey: 'ownership', host, container, handles,
      runPhysics: false, runScripts: false, shadowsEnabled: true,
    }, deps)
    next.start()
    await vi.waitFor(() => expect(host.setScene).toHaveBeenCalledWith(second.scene))
    await settleOwnershipContinuations()
    expect(getSceneUserData(second.scene).worldLights).toHaveLength(2)
    expect(attachedLights(second.scene)).toHaveLength(4)
    next.dispose()
    expect(attachedLights(second.scene)).toHaveLength(2)
  })

  it('disposes the owned scene world lights when another owner replaced the effect id', async () => {
    const owned = litOwnershipLoadResult()
    const deps = createSessionTestDeps(vi.fn(async () => owned.result) as never)
    const { session, host, handles } = createOwnershipSession(deps)
    session.start()
    await vi.waitFor(() => expect(host.setScene).toHaveBeenCalledWith(owned.scene))
    await settleOwnershipContinuations()
    expect(handles.registryRef.current).not.toBeNull()
    const pointDispose = vi.spyOn(owned.pointLight, 'dispose')
    const spotDispose = vi.spyOn(owned.spotLight, 'dispose')

    // The shared effect id changed outside this session (`SceneView`'s own effect bump): this
    // session must keep the newer generation's handles yet still release what it owns.
    handles.effectIdRef.current += 1
    session.dispose()

    expect(owned.scene.children).not.toContain(owned.pointLight)
    expect(owned.scene.children).not.toContain(owned.spotLight)
    expect(owned.scene.children).not.toContain(owned.spotTarget)
    expect(attachedLights(owned.scene)).toHaveLength(2)
    expect(pointDispose).toHaveBeenCalledTimes(1)
    expect(spotDispose).toHaveBeenCalledTimes(1)
    expect(getSceneUserData(owned.scene).worldLights).toBeUndefined()
  })

  it('disposes the world lights of a load that resolves after the session was disposed', async () => {
    const load = deferred<unknown>()
    const deps = createSessionTestDeps(vi.fn(() => load.promise) as never)
    const { session, host } = createOwnershipSession(deps)
    const loadedScene = new THREE.Scene()
    loadedScene.add(new THREE.AmbientLight(0xffffff, 1))
    loadedScene.add(new THREE.DirectionalLight(0xffffff, 1))
    const [pointLight, spotLight] = createWorldLights(loadedScene, {
      pointLights: [{ position: [0, 6, -30], intensity: 40 }],
      spotLights: [{ position: [0, 12, -29], target: [0, 1.4, -32.3] }],
    })
    getSceneUserData(loadedScene).worldLights = [pointLight, spotLight]
    const spotTarget = (spotLight as THREE.SpotLight).target
    const pointDispose = vi.spyOn(pointLight, 'dispose')
    const spotDispose = vi.spyOn(spotLight, 'dispose')

    session.start()
    session.dispose()
    load.resolve({
      scene: loadedScene,
      entities: [],
      world: minimalWorld,
      assetResolver: { dispose: vi.fn() },
      warnings: [],
    })
    await settleOwnershipContinuations()

    // The scene never reached the renderer or a registry, so this branch is its only release path.
    expect(host.setScene).not.toHaveBeenCalledWith(loadedScene)
    expect(loadedScene.children).not.toContain(pointLight)
    expect(loadedScene.children).not.toContain(spotLight)
    expect(loadedScene.children).not.toContain(spotTarget)
    expect(attachedLights(loadedScene)).toHaveLength(2)
    expect(pointDispose).toHaveBeenCalledTimes(1)
    expect(spotDispose).toHaveBeenCalledTimes(1)
    expect(getSceneUserData(loadedScene).worldLights).toBeUndefined()
  })

  it('disposes the world lights when a load that outlived the session finally releases its scene', async () => {
    const rendererReady = deferred<unknown>()
    const owned = litOwnershipLoadResult()
    const rendererDispose = vi.fn()
    const canvas = document.createElement('canvas')
    vi.mocked(createSceneRenderer).mockImplementationOnce(() => rendererReady.promise as never)
    const deps = createSessionTestDeps(vi.fn(async () => owned.result) as never)
    const { session, host, container } = createOwnershipSession(deps)
    session.start()
    await vi.waitFor(() => expect(createSceneRenderer).toHaveBeenCalled())
    const pointDispose = vi.spyOn(owned.pointLight, 'dispose')
    const spotDispose = vi.spyOn(owned.spotLight, 'dispose')

    // A pending renderer may still be compiling this scene, so teardown defers the release...
    session.dispose()
    expect(owned.scene.children).toContain(owned.pointLight)
    expect(pointDispose).not.toHaveBeenCalled()

    // ...and the load path's own `finally` (`releaseUnregisteredLoad`) must then dispose the scene.
    container.appendChild(canvas)
    rendererReady.resolve({
      renderer: { domElement: canvas, dispose: rendererDispose },
      backend: 'webgl',
      meshlets: false,
      fallbackReason: null,
    })
    await settleOwnershipContinuations()

    expect(rendererDispose).toHaveBeenCalledTimes(1)
    expect(owned.scene.children).not.toContain(owned.pointLight)
    expect(owned.scene.children).not.toContain(owned.spotLight)
    expect(owned.scene.children).not.toContain(owned.spotTarget)
    expect(attachedLights(owned.scene)).toHaveLength(2)
    expect(pointDispose).toHaveBeenCalledTimes(1)
    expect(spotDispose).toHaveBeenCalledTimes(1)
    expect(getSceneUserData(owned.scene).worldLights).toBeUndefined()
    // The late renderer is disposed, never published (only teardown's `setRenderer(null)` ran).
    expect(vi.mocked(host.setRenderer).mock.calls.every(([value]) => value === null)).toBe(true)
  })
})
