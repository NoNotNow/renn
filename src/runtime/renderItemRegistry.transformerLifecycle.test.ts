import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { RenderItemRegistry } from './renderItemRegistry'
import { BaseTransformer, TransformerChain } from '@/transformers/transformer'
import { InputTransformer } from '@/transformers/presets/inputTransformer'
import { EMPTY_TRANSFORM_OUTPUT } from '@/types/transformer'
import { createTransformerChain } from '@/transformers/transformerRegistry'

vi.mock('@/transformers/transformerRegistry', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/transformers/transformerRegistry')>(),
  createTransformerChain: vi.fn(),
}))

function deferredChain(chain = new TransformerChain()) {
  let resolve!: (value: TransformerChain) => void
  const promise = new Promise<TransformerChain>((done) => { resolve = done })
  vi.mocked(createTransformerChain).mockReturnValueOnce(promise)
  return async () => {
    resolve(chain)
    await promise
    return chain
  }
}

function registryWithPendingChain() {
  const finishInitial = deferredChain()
  const registry = RenderItemRegistry.create([
    { entity: { id: 'box', transformers: ['input'] }, mesh: new THREE.Mesh() },
  ], null, undefined, undefined, { input: { type: 'input' } })
  return { registry, finishInitial }
}

describe('RenderItemRegistry asynchronous transformer lifecycle', () => {
  beforeEach(() => {
    vi.mocked(createTransformerChain).mockReset()
  })

  it('keeps the most recently requested chain when an older initialization finishes last', async () => {
    const { registry, finishInitial } = registryWithPendingChain()
    const finishEdit = deferredChain()
    registry.syncEntityTransformers('box', [{ type: 'car2' }])

    const latestChain = await finishEdit()
    expect(registry.get('box')!.transformerChain).toBe(latestChain)
    await finishInitial()

    expect(registry.get('box')!.transformerChain).toBe(latestChain)
  })

  it('does not reinstall a pending edit after clearing the entity transformers', async () => {
    const { registry, finishInitial } = registryWithPendingChain()
    await finishInitial()
    const finishEdit = deferredChain()
    registry.syncEntityTransformers('box', [{ type: 'car2' }])
    registry.syncEntityTransformers('box', undefined)
    expect(registry.get('box')!.transformerChain).toBeNull()

    await finishEdit()

    expect(registry.get('box')!.transformerChain).toBeNull()
  })

  it('does not install a pending chain on a removed item', async () => {
    const { registry, finishInitial } = registryWithPendingChain()
    const removed = registry.get('box')!
    registry.removeEntity('box')
    await finishInitial()

    expect(registry.get('box')).toBeUndefined()
    expect(removed.transformerChain).toBeNull()
  })

  it('keeps an in-place update when an earlier rebuild finishes later', async () => {
    class InputStage extends BaseTransformer {
      readonly type = 'input'
      constructor() { super() }
      transform() { return EMPTY_TRANSFORM_OUTPUT }
    }
    const chain = new TransformerChain()
    const stage = new InputStage()
    chain.add(stage)
    const finishInitial = deferredChain(chain)
    const registry = RenderItemRegistry.create([
      { entity: { id: 'box', transformers: ['input'] }, mesh: new THREE.Mesh() },
    ], null, undefined, undefined, { input: { type: 'input' } })
    await finishInitial()
    const finishRebuild = deferredChain()
    registry.syncEntityTransformers('box', [{ type: 'input' }, { type: 'car2' }])
    registry.syncEntityTransformers('box', [{ type: 'input', enabled: false }])
    expect(stage.enabled).toBe(false)

    await finishRebuild()

    expect(registry.get('box')!.transformerChain).toBe(chain)
    expect(stage.enabled).toBe(false)
  })

  it('uses the current input getter when initialization finishes', async () => {
    const chain = new TransformerChain()
    const input = new InputTransformer()
    const setGetter = vi.spyOn(input, 'setRawInputGetter')
    chain.add(input)
    const finishInitial = deferredChain(chain)
    const registry = RenderItemRegistry.create([
      { entity: { id: 'box', transformers: ['input'] }, mesh: new THREE.Mesh() },
    ], null, undefined, undefined, { input: { type: 'input' } })
    const currentGetter = () => null
    registry.setRawInputGetter(currentGetter)

    await finishInitial()

    expect(setGetter).toHaveBeenCalledWith(currentGetter)
  })

  it('preserves held-input masking when a replacement chain is installed', async () => {
    const raw = {
      keys: { w: true, a: false, s: false, d: false, space: false, shift: false,
        arrowUp: false, arrowDown: false, arrowLeft: false, arrowRight: false },
      wheel: { deltaX: 0, deltaY: 0, pinchDelta: 0, mouseWheelDelta: 0 },
    }
    const chain = new TransformerChain()
    chain.add(new InputTransformer())
    const finishInitial = deferredChain(chain)
    const registry = RenderItemRegistry.create([
      { entity: { id: 'box', transformers: ['input'] }, mesh: new THREE.Mesh() },
    ], null, () => raw, undefined, { input: { type: 'input' } })
    await finishInitial()
    registry.holdInputUntilRelease('box')
    const nextChain = new TransformerChain()
    const input = new InputTransformer()
    const setGetter = vi.spyOn(input, 'setRawInputGetter')
    nextChain.add(input)
    const finishRebuild = deferredChain(nextChain)
    registry.syncEntityTransformers('box', [{ type: 'input' }, { type: 'car2' }])

    await finishRebuild()

    const getter = setGetter.mock.calls.at(-1)![0]
    expect(getter()!.keys.w).toBe(false)
    raw.keys.w = false
    expect(getter()!.keys.w).toBe(false)
    raw.keys.w = true
    expect(getter()!.keys.w).toBe(true)
  })
})
