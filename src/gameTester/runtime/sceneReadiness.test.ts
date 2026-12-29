import { describe, expect, it } from 'vitest'
import { GameTesterSceneReadiness } from './sceneReadiness'

function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

describe('Game Tester scene readiness', () => {
  it('only captures the active restart key and stops when the scene is disposed', () => {
    const readiness = new GameTesterSceneReadiness()
    expect(readiness.canCapture('first')).toBe(false)
    readiness.start('first')
    expect(readiness.canCapture('first')).toBe(true)
    expect(readiness.canCapture('second')).toBe(false)
    readiness.stop()
    expect(readiness.canCapture('first')).toBe(false)
    readiness.start('second')
    expect(readiness.canCapture('second')).toBe(true)
    expect(readiness.canCapture('first')).toBe(false)
  })

  it('waits for all overlapping edits, including failed edits', async () => {
    const readiness = new GameTesterSceneReadiness()
    readiness.start('scene')
    const first = deferred()
    const second = deferred()
    const a = readiness.track(() => first.promise)
    const b = readiness.track(() => second.promise)
    const failure = expect(b).rejects.toThrow('material failed')
    expect(readiness.canCapture('scene')).toBe(false)
    first.resolve()
    await a
    expect(readiness.canCapture('scene')).toBe(false)
    second.reject(new Error('material failed'))
    await failure
    expect(readiness.canCapture('scene')).toBe(false)
    readiness.start('scene')
    await expect(readiness.track(() => { throw new Error('sync failure') })).rejects.toThrow('sync failure')
    expect(readiness.canCapture('scene')).toBe(false)
  })

  it('requires a new scene after an edit could not be applied', () => {
    const readiness = new GameTesterSceneReadiness()
    readiness.start('scene')
    readiness.invalidate()
    expect(readiness.canCapture('scene')).toBe(false)
    readiness.start('scene')
    expect(readiness.canCapture('scene')).toBe(true)
  })

  it('does not carry old work into a new scene generation', async () => {
    const readiness = new GameTesterSceneReadiness()
    readiness.start('first')
    const old = deferred()
    const oldWork = readiness.track(() => old.promise)
    readiness.stop()
    readiness.start('second')
    const current = deferred()
    const currentWork = readiness.track(() => current.promise)
    old.resolve()
    await oldWork
    expect(readiness.canCapture('second')).toBe(false)
    current.resolve()
    await currentWork
    expect(readiness.canCapture('second')).toBe(true)
  })
})
