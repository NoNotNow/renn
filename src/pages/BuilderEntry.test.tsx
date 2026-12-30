import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ProjectProvider } from '@/contexts/ProjectContext'
import { useProjectContext } from '@/hooks/useProjectContext'
import { sampleWorld } from '@/data/sampleWorld'
import { getRecentProjectIds, setLastProjectId } from '@/persistence/lastProjectId'
import BuilderEntry from '@/pages/BuilderEntry'

const { listProjects, loadProject, loadExample, loadPlaySession } = vi.hoisted(() => ({
  listProjects: vi.fn(),
  loadProject: vi.fn(),
  loadExample: vi.fn(),
  loadPlaySession: vi.fn(),
}))

vi.mock('@/persistence/indexedDb', () => ({
  createIndexedDbPersistence: () => ({
    listProjects,
    loadProject,
    loadPlaySession,
    listModelPresets: vi.fn().mockResolvedValue([]),
    saveAsset: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock('@/utils/useExampleWorldIds', () => ({
  useExampleWorldIds: () => ['demo_world'],
}))

vi.mock('@/utils/loadExampleWorldFromPublicBase', () => ({
  loadExampleWorldFromPublicBase: loadExample,
}))

// The Builder is expensive to render. Show the loaded document and entry flag at its boundary.
vi.mock('@/pages/Builder', () => ({
  default: function MockBuilder({ initialExampleLoaded }: { initialExampleLoaded?: boolean }) {
    const { currentProject } = useProjectContext()
    return (
      <div
        data-testid="builder"
        data-project-id={currentProject.id ?? ''}
        data-dirty={String(currentProject.isDirty)}
        data-example-id={currentProject.exampleWorldId ?? ''}
      >
        {currentProject.name} / {String(initialExampleLoaded)}
      </div>
    )
  },
}))

function ExternalProjectLoader() {
  const { loadProject: openProject } = useProjectContext()
  return <button onClick={() => void openProject('older')}>External load</button>
}

function renderEntry(withExternalLoader = false) {
  return render(
    <ProjectProvider>
      <BuilderEntry />
      {withExternalLoader && <ExternalProjectLoader />}
    </ProjectProvider>,
  )
}

describe('Renn start page', () => {
  beforeEach(() => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    })
    vi.clearAllMocks()
    listProjects.mockResolvedValue([
      { id: 'newer', name: 'Newer save', updatedAt: 300 },
      { id: 'older', name: 'Older save', updatedAt: 100 },
      { id: 'middle', name: 'Middle save', updatedAt: 200 },
    ])
    loadProject.mockResolvedValue({ world: sampleWorld, assets: new Map() })
    loadExample.mockResolvedValue({ world: sampleWorld, assets: new Map() })
    loadPlaySession.mockResolvedValue(null)
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
  })

  it('offers recent projects and examples without opening a project automatically', async () => {
    setLastProjectId('middle')
    setLastProjectId('older')
    renderEntry()

    await screen.findByRole('button', { name: /Older save/ })
    const projects = screen.getByRole('region', { name: 'Recent projects' })
    expect(within(projects).getAllByRole('button').map((button) => button.textContent)).toEqual([
      expect.stringContaining('Older save'),
      expect.stringContaining('Middle save'),
      expect.stringContaining('Newer save'),
    ])
    expect(screen.getByRole('button', { name: 'demo_world' })).toBeInTheDocument()
    expect(screen.queryByTestId('builder')).not.toBeInTheDocument()
    expect(loadProject).not.toHaveBeenCalled()
  })

  it('opens the selected saved project and records it as most recent', async () => {
    const user = userEvent.setup()
    setLastProjectId('older')
    renderEntry()
    await user.click(await screen.findByRole('button', { name: /Newer save/ }))

    expect(await screen.findByTestId('builder')).toHaveTextContent('Newer save / false')
    expect(loadProject).toHaveBeenCalledWith('newer')
    expect(getRecentProjectIds()).toEqual(['newer', 'older'])
  })

  it('opens an example and preserves its shareable URL without loading it twice', async () => {
    const user = userEvent.setup()
    renderEntry()
    await user.click(await screen.findByRole('button', { name: 'demo_world' }))

    expect(await screen.findByTestId('builder')).toHaveTextContent('demo_world / true')
    expect(loadExample).toHaveBeenCalledTimes(1)
    expect(loadExample).toHaveBeenCalledWith(expect.any(String), 'demo_world', expect.any(Function), expect.any(AbortSignal))
    expect(new URLSearchParams(window.location.search).get('example')).toBe('demo_world')
    expect(loadProject).not.toHaveBeenCalled()
  })

  it('lists an opened example in Recent projects and reopens it after returning to the start page', async () => {
    const user = userEvent.setup()
    const first = renderEntry()
    await user.click(await screen.findByRole('button', { name: 'demo_world' }))
    expect(await screen.findByTestId('builder')).toHaveTextContent('demo_world')

    first.unmount()
    window.history.replaceState(null, '', '/')
    renderEntry()
    const recent = screen.getByRole('region', { name: 'Recent projects' })
    const example = await within(recent).findByRole('button', { name: /demo_world/ })
    await user.click(example)
    expect(await screen.findByTestId('builder')).toHaveTextContent('demo_world')
    expect(loadExample).toHaveBeenCalledTimes(2)
    expect(loadProject).not.toHaveBeenCalled()
  })

  it('creates a new project only when requested', async () => {
    const user = userEvent.setup()
    renderEntry()
    await user.click(await screen.findByRole('button', { name: 'New project' }))

    expect(await screen.findByTestId('builder')).toHaveTextContent('Untitled / false')
    expect(loadProject).not.toHaveBeenCalled()
    expect(loadExample).not.toHaveBeenCalled()
  })

  it('keeps the legacy last project in recent history when starting a new project', async () => {
    const user = userEvent.setup()
    localStorage.setItem('renn-last-project-id', 'older')
    renderEntry()
    await user.click(await screen.findByRole('button', { name: 'New project' }))

    expect(await screen.findByTestId('builder')).toHaveTextContent('Untitled / false')
    expect(localStorage.getItem('renn-last-project-id')).toBeNull()
    expect(getRecentProjectIds()).toEqual(['older'])
  })

  it('opens the Builder when a project is loaded externally while the start page is visible', async () => {
    const user = userEvent.setup()
    renderEntry(true)
    await screen.findByRole('button', { name: /Older save/ })
    await user.click(screen.getByRole('button', { name: 'External load' }))

    const builder = await screen.findByTestId('builder')
    expect(builder).toHaveTextContent('Older save / false')
    expect(builder).toHaveAttribute('data-project-id', 'older')
    expect(loadProject).toHaveBeenCalledWith('older')
  })

  it('resumes the Play session with its saved project identity and unsaved changes', async () => {
    window.history.replaceState(null, '', '/?resumePlay=1&other=keep')
    loadPlaySession.mockResolvedValue({
      world: sampleWorld,
      assets: new Map(),
      worldIdentity: { id: 'project:older', name: 'Older save', isDirty: true },
    })
    renderEntry()

    const builder = await screen.findByTestId('builder')
    expect(builder).toHaveTextContent('Older save / false')
    expect(builder).toHaveAttribute('data-project-id', 'older')
    expect(builder).toHaveAttribute('data-dirty', 'true')
    expect(getRecentProjectIds()).toEqual(['older'])
    expect(window.location.search).toBe('?other=keep')
    expect(loadPlaySession).toHaveBeenCalledOnce()
  })

  it('resumes an example Play session without treating it as a saved project', async () => {
    window.history.replaceState(null, '', '/?resumePlay=1')
    loadPlaySession.mockResolvedValue({
      world: sampleWorld,
      assets: new Map(),
      worldIdentity: { id: 'example:demo_world', name: 'demo_world', isDirty: true },
    })
    renderEntry()

    const builder = await screen.findByTestId('builder')
    expect(builder).toHaveTextContent('demo_world / false')
    expect(builder).toHaveAttribute('data-project-id', '')
    expect(builder).toHaveAttribute('data-example-id', 'demo_world')
    expect(builder).toHaveAttribute('data-dirty', 'true')
    expect(getRecentProjectIds()).toEqual([])
  })

  it('returns to the start page with an explanation when the Play session is missing', async () => {
    window.history.replaceState(null, '', '/?resumePlay=1')
    renderEntry()

    expect(await screen.findByRole('alert')).toHaveTextContent('The play session could not be restored')
    expect(screen.queryByTestId('builder')).not.toBeInTheDocument()
    expect(window.location.search).toBe('')
    expect(screen.getByRole('button', { name: 'New project' })).toBeEnabled()
  })

  it('returns to the start page if reading the Play session fails', async () => {
    window.history.replaceState(null, '', '/?resumePlay=1')
    loadPlaySession.mockRejectedValue(new Error('Storage unavailable'))
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      renderEntry()
      expect(await screen.findByRole('alert')).toHaveTextContent('The play session could not be restored')
      expect(screen.queryByTestId('builder')).not.toBeInTheDocument()
      expect(window.location.search).toBe('')
    } finally {
      logError.mockRestore()
    }
  })

  it('passes direct example links straight to the Builder', async () => {
    window.history.replaceState(null, '', '/?example=demo_world&entity=car')
    renderEntry()

    expect(await screen.findByTestId('builder')).toHaveTextContent('Untitled / false')
    expect(screen.queryByRole('heading', { name: 'Renn' })).not.toBeInTheDocument()
    expect(window.location.search).toBe('?example=demo_world&entity=car')
  })

  it('passes development bootstrap links straight to the Builder', async () => {
    window.history.replaceState(null, '', '/?rennAgentBundle=demo')
    renderEntry()

    expect(await screen.findByTestId('builder')).toHaveTextContent('Untitled / false')
    expect(screen.queryByRole('heading', { name: 'Renn' })).not.toBeInTheDocument()
  })

  it('keeps the start page available if opening a saved project fails', async () => {
    const user = userEvent.setup()
    loadProject.mockRejectedValue(new Error('Missing project'))
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      renderEntry()
      await user.click(await screen.findByRole('button', { name: /Older save/ }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not open this project')
      expect(screen.queryByTestId('builder')).not.toBeInTheDocument()
      await waitFor(() => expect(screen.getByRole('button', { name: 'New project' })).toBeEnabled())
    } finally {
      logError.mockRestore()
    }
  })
})
