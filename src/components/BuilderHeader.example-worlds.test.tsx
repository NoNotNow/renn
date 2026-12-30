import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import BuilderHeader from './BuilderHeader'
import { recordRecentExample } from '@/persistence/lastProjectId'

const noop = (): void => {}

vi.mock('@/hooks/useProjectContext', () => ({
  useProjectContext: () => ({
    projects: [],
    currentProject: { id: null, name: 'Test', isDirty: false },
    exportProject: noop,
    copyWorldToClipboard: noop,
    importProject: noop,
    refreshProjects: noop,
    deleteProject: noop,
    handlePlay: noop,
    fileInputRef: createRef<HTMLInputElement>(),
    onFileChange: noop,
  }),
}))

vi.mock('@/utils/discoverExampleWorldIds', () => ({
  discoverExampleWorldIdsFromBuild: () => [
    'hunt',
    'crux_holdout_1',
    'crux_train_1',
    'maze_train_1',
    'policy_chains_maze',
    'policy_v3_free',
    'schlau_1',
    'schlau_maze_1',
    'wf_maze_1',
    'world1',
  ],
}))

async function openFileMenu(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'File' }))
}

async function openExampleWorldsSubmenu(): Promise<void> {
  const user = userEvent.setup()
  await openFileMenu(user)
  // The submenu stays disabled until the example world ids resolve (fetch fallback in tests).
  const submenuItem = await screen.findByRole('menuitem', { name: /Example Worlds/ })
  await waitFor(() => {
    expect(submenuItem).not.toHaveAttribute('aria-disabled', 'true')
  })
  // Plain click (no hover): the submenu toggles open, whereas a hovered click would close it again.
  fireEvent.click(submenuItem)
}

describe('BuilderHeader example worlds menu', () => {
  const baseProps = {
    onNew: noop,
    onSave: noop,
    onSaveAs: noop,
    onOpen: noop,
    onReload: noop,
    onResetCamera: noop,
  }

  it('reopens an example from Recent Projects', async () => {
    const user = userEvent.setup()
    const onOpenExampleWorld = vi.fn().mockReturnValue(true)
    const onOpen = vi.fn()
    const previousUrl = window.location.href
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    })
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const url = String(input)
      if (url.includes('/__renn-agent/dev/example-worlds')) return new Response(JSON.stringify({ ids: [] }))
      if (url.includes('/hunt/world.json')) return new Response(JSON.stringify({ version: '1.0', world: {}, entities: [] }))
      throw new Error(`Unexpected request: ${url}`)
    }))
    recordRecentExample('hunt')
    try {
      render(<BuilderHeader {...baseProps} onOpen={onOpen} gizmoMode="translate" onGizmoModeChange={noop} onOpenExampleWorld={onOpenExampleWorld} />)
      await openFileMenu(user)
      fireEvent.click(screen.getByRole('menuitem', { name: /Recent Projects/ }))
      await user.click(await screen.findByRole('menuitem', { name: 'hunt (Example)' }))
      await waitFor(() => expect(onOpenExampleWorld).toHaveBeenCalled())
      expect(onOpen).not.toHaveBeenCalled()
    } finally {
      window.history.replaceState(window.history.state, '', previousUrl)
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows loading feedback immediately while a menu world is downloading', async () => {
    let finish!: (response: Response) => void
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const url = String(input)
      if (url.includes('/__renn-agent/dev/example-worlds')) return new Response(JSON.stringify({ ids: ['world1'] }))
      return new Promise<Response>((resolve) => { finish = resolve })
    }))
    render(<BuilderHeader {...baseProps} gizmoMode="translate" onGizmoModeChange={noop} onOpenExampleWorld={() => true} />)
    await openExampleWorldsSubmenu()
    await userEvent.click(await screen.findByRole('menuitem', { name: 'world1' }))
    expect(await screen.findByRole('progressbar', { name: 'Project loading progress' })).toBeInTheDocument()
    finish(new Response(JSON.stringify({ version: '1.0', world: {}, entities: [] })))
    await waitFor(() => expect(screen.queryByRole('progressbar', { name: 'Project loading progress' })).not.toBeInTheDocument())
  })

  it('hides training worlds (maze/crux/wf/schlau/schlau_maze/policy) from the Example Worlds submenu; only non-training examples stay', async () => {
    // DEV-mode example world list API: fail so the menu falls back to build discovery (mocked above).
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    render(
      <BuilderHeader {...baseProps} gizmoMode="translate" onGizmoModeChange={noop} />,
    )
    await openExampleWorldsSubmenu()
    expect(await screen.findByText('world1')).toBeInTheDocument()
    expect(screen.getByText('hunt')).toBeInTheDocument()
    expect(screen.queryByText('policy_chains_maze')).not.toBeInTheDocument()
    expect(screen.queryByText('policy_v3_free')).not.toBeInTheDocument()
    // every playable training world lives in the Training dialog only, never in the global menu — the
    // schlau MAZE worlds (schlau_maze_*) moved into the dialog's "Schlau Mazes" tab, same exclusion set
    expect(screen.queryByText('maze_train_1')).not.toBeInTheDocument()
    expect(screen.queryByText('crux_train_1')).not.toBeInTheDocument()
    expect(screen.queryByText('crux_holdout_1')).not.toBeInTheDocument()
    expect(screen.queryByText('wf_maze_1')).not.toBeInTheDocument()
    expect(screen.queryByText('schlau_1')).not.toBeInTheDocument()
    expect(screen.queryByText('schlau_maze_1')).not.toBeInTheDocument()
  })

  it('hides the schlau maze worlds from the DEV agent-list source too (both menu sources share the exclusion)', async () => {
    // DEV-mode agent example-world list API serves ids the build glob does not know; the merged menu must
    // still filter the training-set worlds out (the exclusion applies to the merged list, not just the glob).
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input)
        if (url.includes('/__renn-agent/dev/example-worlds')) {
          return { ok: true, json: async () => ({ ids: ['schlau_maze_7', 'schlau_9', 'agent_only_world'] }) }
        }
        throw new Error(`unexpected fetch: ${url}`)
      }),
    )
    render(
      <BuilderHeader {...baseProps} gizmoMode="translate" onGizmoModeChange={noop} />,
    )
    await openExampleWorldsSubmenu()
    // the agent-only non-training world joined the menu through the merge
    expect(await screen.findByText('agent_only_world')).toBeInTheDocument()
    // the merged-in training worlds (schlau maze + schlau set) stay hidden
    expect(screen.queryByText('schlau_maze_7')).not.toBeInTheDocument()
    expect(screen.queryByText('schlau_9')).not.toBeInTheDocument()
  })

  it('opens a repository world in synced mode and changes the URL only if opening succeeds', async () => {
    const user = userEvent.setup()
    const world = { version: '1.0', world: { gravity: [0, -9.81, 0] }, entities: [] }
    const onOpenExampleWorld = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const url = String(input)
      if (url.includes('/__renn-agent/dev/example-worlds')) return { ok: true, json: async () => ({ ids: ['repo_world'] }) }
      if (url.includes('/repo_world/world.json')) return new Response(JSON.stringify(world), {
        headers: { 'content-type': 'application/json' },
      })
      throw new Error(`unexpected fetch: ${url}`)
    }))
    render(<BuilderHeader {...baseProps} gizmoMode="translate" onGizmoModeChange={noop} onOpenExampleWorld={onOpenExampleWorld} />)

    const initialUrl = window.location.href
    async function openRepoWorld() {
      await openFileMenu(user)
      const submenuItem = await screen.findByRole('menuitem', { name: /Open Synced World/ })
      await waitFor(() => expect(submenuItem).not.toHaveAttribute('aria-disabled', 'true'))
      fireEvent.click(submenuItem)
      await user.click(await screen.findByRole('menuitem', { name: 'repo_world' }))
    }

    try {
      await openRepoWorld()
      await waitFor(() => expect(onOpenExampleWorld).toHaveBeenCalledTimes(1))
      expect(window.location.href).toBe(initialUrl)

      await openRepoWorld()
      await waitFor(() => expect(onOpenExampleWorld).toHaveBeenCalledTimes(2))
      expect(onOpenExampleWorld).toHaveBeenLastCalledWith(world, 'repo_world', new Map(), { syncToRepository: true })
      expect(new URLSearchParams(window.location.search).get('sync')).toBe('1')
      expect(new URLSearchParams(window.location.search).get('example')).toBe('repo_world')
    } finally {
      window.history.replaceState(window.history.state, '', initialUrl)
    }
  })

  it('offers ONE merged "Training…" entry which calls onOpenTraining (no per-set entries)', async () => {
    const user = userEvent.setup()
    const onOpenTraining = vi.fn()
    render(
      <BuilderHeader
        {...baseProps}
        gizmoMode="translate"
        onGizmoModeChange={noop}
        onOpenTraining={onOpenTraining}
      />,
    )
    await openFileMenu(user)
    const item = screen.getByRole('menuitem', { name: 'Training…' })
    expect(item).toBeInTheDocument()
    await user.click(item)
    expect(onOpenTraining).toHaveBeenCalledTimes(1)
    // the separate per-set dialog entries are gone (merged into the tabbed dialog)
    expect(screen.queryByRole('menuitem', { name: /Training Mazes…/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /Training Crux…/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /Widen-freeze Worlds…/ })).not.toBeInTheDocument()
  })
})
