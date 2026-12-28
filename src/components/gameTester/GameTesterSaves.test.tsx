import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { gameTesterSaveStore } from '@/gameTester/saves/store'
import type { GameTesterSavePayload } from '@/gameTester/snapshot'
import GameTesterSaves from './GameTesterSaves'

const payload: GameTesterSavePayload = {
  world: { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities: [] },
  assets: new Map(),
  snapshot: {
    version: 1, worldId: 'test-world', worldHash: 'world-hash', buildId: 'old-build', capturedAt: '2026-01-01T04:00:00Z',
    simulation: {
      tick: 42, time: 0.7, activeAvatarId: 'player', scripts: null,
      entities: [{ id: 'player', position: [1, 2, 3], quaternion: [0, 0, 0, 1], scale: [1, 1, 1], linearVelocity: null, angularVelocity: null }],
    },
    camera: null, diagnostics: { unsupported: ['random state'] },
  },
}

afterEach(async () => {
  cleanup()
  const saves = await gameTesterSaveStore.list()
  await Promise.all(saves.map((save) => gameTesterSaveStore.remove(save.id)))
})

describe('Game Tester saved games', () => {
  it('creates a quick save with a fallback visualization and restores it paused', async () => {
    const capture = vi.fn(() => payload)
    const restore = vi.fn(async () => ({ ok: true, warnings: ['Physics contact cache was unavailable'] }))
    const panel = render(<GameTesterSaves capture={capture} restore={restore} currentIdentity={payload.snapshot} />)
    fireEvent.click(screen.getByRole('button', { name: 'Quick save' }))
    await screen.findByText('Saved Quick save.')
    expect(await screen.findByRole('img', { name: 'Preview of Quick save' })).toHaveAttribute('src', expect.stringContaining('data:image/svg+xml'))
    expect(screen.getByText('Partial snapshot: random state')).toBeInTheDocument()
    panel.unmount()

    render(<GameTesterSaves capture={capture} restore={restore} currentIdentity={payload.snapshot} />)
    await screen.findByRole('option', { name: /Quick save/ })
    fireEvent.click(screen.getByRole('button', { name: 'Quick load' }))
    await waitFor(() => expect(restore).toHaveBeenCalledWith(payload, true))
    expect(await screen.findByText('Physics contact cache was unavailable')).toBeInTheDocument()
    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('requires explicit confirmation to load a save created on a different build', async () => {
    const saved = await gameTesterSaveStore.save(payload, { name: 'Old game' })
    const capture = vi.fn(() => payload)
    const restore = vi.fn(async () => ({ ok: true, warnings: ['Physics contact cache was unavailable'] }))
    render(<GameTesterSaves capture={capture} restore={restore} currentIdentity={{ ...payload.snapshot, buildId: 'new-build' }} />)
    await screen.findByRole('option', { name: /Old game/ })
    expect(screen.getByText(/Build differs/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Load$/ }))
    const confirm = await screen.findByRole('button', { name: 'Load saved world anyway' })
    expect(restore).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Load paused' }))
    fireEvent.click(confirm)
    await waitFor(() => expect(restore).toHaveBeenCalledWith(payload, false))
    expect(capture).not.toHaveBeenCalled()
    expect((await gameTesterSaveStore.load(saved.id)).payload.snapshot.buildId).toBe('old-build')
  })
})
