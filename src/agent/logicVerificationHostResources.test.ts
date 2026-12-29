import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import type { RennWorld } from '@/types/world'
import { LogicVerificationHost } from '@/agent/logicVerificationHost'

const resources = vi.hoisted(() => ({
  physicsDispose: vi.fn(),
  assetsDispose: vi.fn(),
  registryClear: vi.fn(),
  waitForInitialization: vi.fn(),
  createPhysics: vi.fn(),
  createRegistry: vi.fn(),
  createScripts: vi.fn(),
  observationDispose: vi.fn(),
  executeTransformers: vi.fn(),
  loadWorld: vi.fn(),
}))

vi.mock('@/physics/rapierPhysics', () => ({
  initRapier: vi.fn(),
  createPhysicsWorld: resources.createPhysics,
}))
vi.mock('@/loader/loadWorld', () => ({
  loadWorld: resources.loadWorld,
}))
vi.mock('@/runtime/renderItemRegistry', () => ({
  RenderItemRegistry: { create: resources.createRegistry },
}))
vi.mock('@/agent/prepareWorldForLogicVerification', () => ({
  prepareWorldForLogicVerification: (world: RennWorld) => world,
}))
vi.mock('@/agent/agentObservationSession', () => ({
  AgentObservationSession: class {
    setCompileErrors() {}
    dispose = resources.observationDispose
  },
}))
vi.mock('@/gameTester/headless/scriptAdapter', () => ({
  GameTesterHeadlessScripts: class {
    constructor() {
      resources.createScripts()
    }
  },
}))

const world = { world: {}, entities: [] } as unknown as RennWorld
const assets = new Map([['asset', new Blob(['asset'])]])

beforeEach(() => {
  vi.clearAllMocks()
  resources.loadWorld.mockReset().mockResolvedValue({
    entities: [],
    assetResolver: { dispose: resources.assetsDispose },
  })
  resources.waitForInitialization.mockReset().mockResolvedValue(undefined)
  resources.createPhysics.mockReset().mockResolvedValue({
    dispose: resources.physicsDispose,
    step: vi.fn(),
  })
  resources.createRegistry.mockReset().mockReturnValue({
    clear: resources.registryClear,
    waitForTransformerInitialization: resources.waitForInitialization,
    setRawInputGetter: vi.fn(),
    executeTransformers: resources.executeTransformers,
    syncFromPhysics: vi.fn(),
  })
  resources.createScripts.mockReset()
  resources.executeTransformers.mockReset()
})

describe('LogicVerificationHost resource ownership', () => {
  it('releases acquired resources when game tester transformer initialization rejects', async () => {
    const failure = new Error('transformer initialization failed')
    resources.waitForInitialization.mockRejectedValueOnce(failure)

    await expect(LogicVerificationHost.create({ world, assets, gameTesterScripts: 'run' }))
      .rejects.toBe(failure)

    expect(resources.registryClear).toHaveBeenCalledTimes(1)
    expect(resources.assetsDispose).toHaveBeenCalledTimes(1)
    expect(resources.physicsDispose).toHaveBeenCalledTimes(1)
  })

  it('releases loaded assets when physics creation rejects', async () => {
    const failure = new Error('physics creation failed')
    resources.createPhysics.mockRejectedValueOnce(failure)

    await expect(LogicVerificationHost.create({ world, assets })).rejects.toBe(failure)

    expect(resources.assetsDispose).toHaveBeenCalledTimes(1)
    expect(resources.physicsDispose).not.toHaveBeenCalled()
    expect(resources.registryClear).not.toHaveBeenCalled()
  })

  it('releases loaded meshes before a registry exists', async () => {
    const geometry = new THREE.BoxGeometry()
    const material = new THREE.MeshBasicMaterial()
    const disposeGeometry = vi.spyOn(geometry, 'dispose')
    const disposeMaterial = vi.spyOn(material, 'dispose')
    resources.loadWorld.mockResolvedValueOnce({
      entities: [{ mesh: new THREE.Mesh(geometry, material) }],
      assetResolver: { dispose: resources.assetsDispose },
    })
    const failure = new Error('physics creation failed')
    resources.createPhysics.mockRejectedValueOnce(failure)

    await expect(LogicVerificationHost.create({ world, assets })).rejects.toBe(failure)
    expect(disposeGeometry).toHaveBeenCalledTimes(1)
    expect(disposeMaterial).toHaveBeenCalledTimes(1)
    expect(resources.assetsDispose).toHaveBeenCalledTimes(1)
  })

  it('releases acquired resources when registry creation throws', async () => {
    const failure = new Error('registry creation failed')
    resources.createRegistry.mockImplementationOnce(() => { throw failure })

    await expect(LogicVerificationHost.create({ world, assets })).rejects.toBe(failure)

    expect(resources.assetsDispose).toHaveBeenCalledTimes(1)
    expect(resources.physicsDispose).toHaveBeenCalledTimes(1)
    expect(resources.registryClear).not.toHaveBeenCalled()
  })

  it('releases acquired resources when game tester scripts fail to start', async () => {
    const failure = new Error('script startup failed')
    resources.createScripts.mockImplementationOnce(() => { throw failure })

    await expect(LogicVerificationHost.create({ world, assets, gameTesterScripts: 'run' }))
      .rejects.toBe(failure)

    expect(resources.registryClear).toHaveBeenCalledTimes(1)
    expect(resources.assetsDispose).toHaveBeenCalledTimes(1)
    expect(resources.physicsDispose).toHaveBeenCalledTimes(1)
    expect(resources.observationDispose).toHaveBeenCalledTimes(1)
  })

  it('preserves the startup error and continues cleanup when a release fails', async () => {
    const failure = new Error('script startup failed')
    resources.createScripts.mockImplementationOnce(() => { throw failure })
    resources.registryClear.mockImplementationOnce(() => { throw new Error('cleanup failed') })

    await expect(LogicVerificationHost.create({ world, assets, gameTesterScripts: 'run' }))
      .rejects.toBe(failure)
    expect(resources.observationDispose).toHaveBeenCalledTimes(1)
    expect(resources.assetsDispose).toHaveBeenCalledTimes(1)
    expect(resources.physicsDispose).toHaveBeenCalledTimes(1)
  })

  it('releases acquired resources when warmup fails', async () => {
    const failure = new Error('warmup failed')
    resources.executeTransformers.mockImplementationOnce(() => { throw failure })

    await expect(LogicVerificationHost.create({
      world, assets, gameTesterScripts: 'run', warmupSteps: 1,
    })).rejects.toBe(failure)

    expect(resources.registryClear).toHaveBeenCalledTimes(1)
    expect(resources.assetsDispose).toHaveBeenCalledTimes(1)
    expect(resources.physicsDispose).toHaveBeenCalledTimes(1)
  })

  it('transfers resources to the host on success until disposal', async () => {
    const host = await LogicVerificationHost.create({ world, assets, gameTesterScripts: 'run' })

    expect(resources.registryClear).not.toHaveBeenCalled()
    expect(resources.assetsDispose).not.toHaveBeenCalled()
    expect(resources.physicsDispose).not.toHaveBeenCalled()

    host.dispose()
    expect(resources.registryClear).toHaveBeenCalledTimes(1)
    expect(resources.assetsDispose).toHaveBeenCalledTimes(1)
    expect(resources.physicsDispose).toHaveBeenCalledTimes(1)
  })
})
