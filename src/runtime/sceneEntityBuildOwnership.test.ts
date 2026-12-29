import { describe, expect, it, vi } from 'vitest'
import { buildIfCurrent, SceneEntityBuildOwnership } from './sceneEntityBuildOwnership'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

describe('scene entity build ownership', () => {
  it('disposes superseded builds and publishes only the latest same-ID entity', async () => {
    const owner = {}
    const ownership = new SceneEntityBuildOwnership<typeof owner>()
    const publish = vi.fn()
    const dispose = vi.fn()
    const old = deferred<string>()
    const edited = deferred<string>()
    const readded = deferred<string>()
    const first = ownership.begin('car', owner)
    const firstWork = buildIfCurrent(ownership, first, () => owner, () => old.promise, publish, dispose)
    const second = ownership.begin('car', owner)
    const secondWork = buildIfCurrent(ownership, second, () => owner, () => edited.promise, publish, dispose)
    ownership.invalidate('car')
    const third = ownership.begin('car', owner)
    const thirdWork = buildIfCurrent(ownership, third, () => owner, () => readded.promise, publish, dispose)

    readded.resolve('new car')
    expect(await thirdWork).toBe(true)
    edited.resolve('edited car')
    old.resolve('old car')
    expect(await secondWork).toBe(false)
    expect(await firstWork).toBe(false)
    expect(publish.mock.calls).toEqual([['new car']])
    expect(dispose.mock.calls).toEqual([['edited car'], ['old car']])
    expect(ownership.has('car', owner)).toBe(false)
  })

  it('never publishes into a replaced scene or registry', async () => {
    const firstOwner = {}
    const nextOwner = {}
    let activeOwner: object | null = firstOwner
    const ownership = new SceneEntityBuildOwnership<object>()
    const pending = deferred<string>()
    const publish = vi.fn()
    const dispose = vi.fn()
    const request = ownership.begin('box', firstOwner)
    const work = buildIfCurrent(ownership, request, () => activeOwner, () => pending.promise, publish, dispose)
    activeOwner = nextOwner
    const replacement = ownership.begin('box', nextOwner)
    pending.resolve('old mesh')
    expect(await work).toBe(false)
    expect(publish).not.toHaveBeenCalled()
    expect(dispose).toHaveBeenCalledExactlyOnceWith('old mesh')
    // Completing a stale request must not remove the replacement request.
    expect(ownership.isCurrent(replacement, nextOwner)).toBe(true)
    ownership.clear()
    expect(ownership.isCurrent(replacement, nextOwner)).toBe(false)
  })

  it('keeps independent entity builds while invalidating a single ID', async () => {
    const owner = {}
    const ownership = new SceneEntityBuildOwnership<typeof owner>()
    const first = deferred<string>()
    const second = deferred<string>()
    const publish = vi.fn()
    const dispose = vi.fn()
    const firstWork = buildIfCurrent(ownership, ownership.begin('first', owner), () => owner, () => first.promise, publish, dispose)
    const secondWork = buildIfCurrent(ownership, ownership.begin('second', owner), () => owner, () => second.promise, publish, dispose)

    ownership.invalidate('first')
    second.resolve('second mesh')
    first.resolve('first mesh')
    expect(await secondWork).toBe(true)
    expect(await firstWork).toBe(false)
    expect(publish.mock.calls).toEqual([['second mesh']])
    expect(dispose.mock.calls).toEqual([['first mesh']])
  })

  it('disposes an in-flight build when the scene is cleared', async () => {
    const owner = {}
    const ownership = new SceneEntityBuildOwnership<typeof owner>()
    const pending = deferred<string>()
    const publish = vi.fn()
    const dispose = vi.fn()
    const work = buildIfCurrent(ownership, ownership.begin('box', owner), () => owner, () => pending.promise, publish, dispose)
    ownership.clear()
    pending.resolve('discarded mesh')
    expect(await work).toBe(false)
    expect(publish).not.toHaveBeenCalled()
    expect(dispose).toHaveBeenCalledExactlyOnceWith('discarded mesh')
  })

  it('does not start an invalidated build and releases ownership on failure', async () => {
    const owner = {}
    const ownership = new SceneEntityBuildOwnership<typeof owner>()
    const request = ownership.begin('box', owner)
    const build = vi.fn(async () => 'mesh')
    const publish = vi.fn()
    const dispose = vi.fn()
    ownership.invalidate('box')
    expect(await buildIfCurrent(ownership, request, () => owner, build, publish, dispose)).toBe(false)
    expect(build).not.toHaveBeenCalled()

    const failed = ownership.begin('box', owner)
    await expect(buildIfCurrent(ownership, failed, () => owner, async () => {
      throw new Error('load failed')
    }, publish, dispose)).rejects.toThrow('load failed')
    expect(ownership.has('box', owner)).toBe(false)
    expect(publish).not.toHaveBeenCalled()
    expect(dispose).not.toHaveBeenCalled()
  })
})
