import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearLastProjectId,
  forgetRecentProject,
  getLastProjectId,
  getRecentProjectIds,
  listRecentDocuments,
  recordRecentExample,
  setLastProjectId,
  sortProjectsByRecent,
} from './lastProjectId'
import type { ProjectMeta } from './types'

const projects: ProjectMeta[] = [
  { id: 'alpha', name: 'Alpha', updatedAt: 10 },
  { id: 'beta', name: 'Beta', updatedAt: 20 },
  { id: 'gamma', name: 'Gamma', updatedAt: 30 },
]

describe('recent documents', () => {
  let storage: Map<string, string>

  beforeEach(() => {
    storage = new Map()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('orders opened examples and saved projects together and moves reopened items to the top', () => {
    setLastProjectId('alpha')
    recordRecentExample('world1')
    clearLastProjectId()
    setLastProjectId('beta')
    recordRecentExample('world1')
    clearLastProjectId()

    expect(listRecentDocuments(projects)).toEqual([
      { kind: 'example', id: 'world1' },
      { kind: 'project', id: 'beta', project: projects[1] },
      { kind: 'project', id: 'alpha', project: projects[0] },
      { kind: 'project', id: 'gamma', project: projects[2] },
    ])
    expect(getRecentProjectIds()).toEqual(['beta', 'alpha'])
    expect(getLastProjectId()).toBeNull()
    expect(sortProjectsByRecent(projects).map((project) => project.id)).toEqual(['beta', 'alpha', 'gamma'])
  })

  it('migrates the last project and old project history before recording an example', () => {
    storage.set('renn-last-project-id', 'beta')
    storage.set('renn-recent-project-ids', JSON.stringify(['alpha', 'beta']))
    recordRecentExample('world1')
    clearLastProjectId()

    expect(listRecentDocuments(projects).map(({ kind, id }) => [kind, id])).toEqual([
      ['example', 'world1'], ['project', 'beta'], ['project', 'alpha'], ['project', 'gamma'],
    ])
  })

  it('keeps an example with the same id when its saved project is deleted', () => {
    setLastProjectId('alpha')
    recordRecentExample('alpha')
    forgetRecentProject('alpha')

    expect(listRecentDocuments(projects.slice(1)).map(({ kind, id }) => [kind, id])).toEqual([
      ['example', 'alpha'], ['project', 'gamma'], ['project', 'beta'],
    ])
    expect(getLastProjectId()).toBeNull()
  })

  it('filters deleted projects and includes older saved projects by save time', () => {
    setLastProjectId('deleted')
    recordRecentExample('world1')
    expect(listRecentDocuments(projects).map(({ kind, id }) => [kind, id])).toEqual([
      ['example', 'world1'], ['project', 'gamma'], ['project', 'beta'], ['project', 'alpha'],
    ])
  })

  it('preserves legacy history when clearing the active project', () => {
    storage.set('renn-last-project-id', 'alpha')
    storage.set('renn-recent-project-ids', JSON.stringify(['beta']))
    clearLastProjectId()
    expect(getRecentProjectIds()).toEqual(['alpha', 'beta'])
    expect(getLastProjectId()).toBeNull()
  })

  it('recovers the old project history if combined storage is invalid', () => {
    storage.set('renn-recent-documents', '{invalid')
    storage.set('renn-last-project-id', 'alpha')
    expect(getRecentProjectIds()).toEqual(['alpha'])
  })

  it('limits the combined history to the 50 most recently opened documents', () => {
    setLastProjectId('alpha')
    for (let index = 0; index < 50; index++) recordRecentExample(`example-${index}`)
    const recent = listRecentDocuments([])
    expect(recent).toHaveLength(50)
    expect(recent[0]).toEqual({ kind: 'example', id: 'example-49' })
    expect(recent[49]).toEqual({ kind: 'example', id: 'example-0' })
    expect(getRecentProjectIds()).toEqual([])
  })
})
