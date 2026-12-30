import { useState } from 'react'
import { useProjectContext } from '@/hooks/useProjectContext'
import { listRecentDocuments } from '@/persistence/lastProjectId'
import { useExampleWorldIds } from '@/utils/useExampleWorldIds'
import { useExampleWorldLoader } from '@/hooks/useExampleWorldLoader'
import { setExampleWorldUrlParam } from '@/utils/exampleWorldUrlParam'
import { ProjectLoadingDialog } from '@/components/ProjectLoadingDialog'
import './BuilderStartPage.css'

export default function BuilderStartPage({ onOpened, initialError = null }: {
  onOpened: (exampleLoaded?: boolean) => void
  initialError?: string | null
}) {
  const { projects, projectsLoading, projectListError, refreshProjects, loadProject, loadExampleWorld, newProject } = useProjectContext()
  const exampleIds = useExampleWorldIds()
  const [openingProject, setOpeningProject] = useState<string | null>(null)
  const { exampleLoad, cancelExampleLoad, loadExample } = useExampleWorldLoader()
  const [error, setError] = useState<string | null>(initialError)

  const openProject = async (id: string) => {
    setError(null)
    setOpeningProject(id)
    const opened = await loadProject(id, { silent: true })
    if (opened) onOpened()
    else {
      setOpeningProject(null)
      setError('Could not open this project. Refresh the project list or try again.')
    }
  }

  const openExample = (id: string) => {
    setError(null)
    void loadExample(id, ({ world, assets }) => {
      loadExampleWorld(world, id, assets)
      setExampleWorldUrlParam(id)
      onOpened(true)
    }, (cause) => {
      console.error('Failed to open example world:', cause)
      setError('Could not open this example world. Please try again.')
    })
  }

  const busy = openingProject !== null || exampleLoad !== null
  const recentProjects = listRecentDocuments(projects)
  return (
    <main className="renn-start">
      <div className="renn-start-content">
        <header className="renn-start-header">
          <div>
            <p className="renn-start-eyebrow">World builder</p>
            <h1>Renn</h1>
            <p>Open a saved project or explore an example world.</p>
          </div>
          <button type="button" className="renn-start-new" disabled={busy} onClick={() => { newProject(); onOpened() }}>
            New project
          </button>
        </header>
        {error && <p className="renn-start-error" role="alert">{error}</p>}
        <div className="renn-start-columns">
          <section aria-labelledby="renn-start-projects">
            <h2 id="renn-start-projects">Recent projects</h2>
            <p className="renn-start-description">Saved projects and examples, most recently opened first.</p>
            {projectListError && (
              <p role="alert">Could not read saved projects. <button type="button" onClick={() => void refreshProjects()}>Retry</button></p>
            )}
            {projectsLoading && <p className="renn-start-empty" role="status">Loading saved projects…</p>}
            {!projectsLoading && recentProjects.length === 0 && !projectListError && (
              <div className="renn-start-empty">
                <strong>No saved projects yet</strong>
                <p>Projects and examples you open will appear here.</p>
              </div>
            )}
            <ul className="renn-start-list">
              {recentProjects.map((entry) => (
                <li key={`${entry.kind}:${entry.id}`}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => entry.kind === 'project' ? void openProject(entry.id) : openExample(entry.id)}
                  >
                    <span>{entry.kind === 'project' ? entry.project.name : entry.id}</span>
                    <small>{entry.kind === 'example' ? 'Example' : openingProject === entry.id ? 'Opening…' : 'Saved'}</small>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="renn-start-examples">
            <h2 id="renn-start-examples">Example worlds</h2>
            <p className="renn-start-description">Explore the worlds included with Renn.</p>
            {exampleIds.length === 0 && <p className="renn-start-empty">No example worlds available.</p>}
            <ul className="renn-start-list">
              {exampleIds.map((id) => (
                <li key={id}>
                  <button type="button" disabled={busy} onClick={() => openExample(id)}>{id}</button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
      {exampleLoad && <ProjectLoadingDialog {...exampleLoad} onCancel={cancelExampleLoad} />}
    </main>
  )
}
