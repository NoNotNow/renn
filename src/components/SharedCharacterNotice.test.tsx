import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SharedCharacterNotice from './SharedCharacterNotice'
import { createGlobalCharacterPlacement, resolveGlobalCharacters } from '@/globalCharacters/resolveGlobalCharacters'

afterEach(() => { vi.unstubAllGlobals() })

describe('shared character notice', () => {
  it('saves the selected definition explicitly and reports the result', async () => {
    const world = resolveGlobalCharacters({
      version: '1.0', world: {}, entities: [createGlobalCharacterPlacement('explorer', 'test')],
    })
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetch)
    render(<SharedCharacterNotice world={world} entities={world.entities} />)
    expect(screen.getByText('Shared character · Explorer')).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save to shared library' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Saved'))
    expect(fetch).toHaveBeenCalledOnce()
    const [, options] = fetch.mock.calls[0]!
    expect(JSON.parse(options.body).entity.model).toBe('global-explorer-model')
    expect(JSON.parse(options.body).entity.position).toBeUndefined()
  })

  it('explains unavailable library saves', async () => {
    const world = resolveGlobalCharacters({
      version: '1.0', world: {}, entities: [createGlobalCharacterPlacement('explorer', 'test')],
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html></html>', {
      headers: { 'Content-Type': 'text/html' },
    })))
    render(<SharedCharacterNotice world={world} entities={world.entities} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save to shared library' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('development server'))
  })
})
