import type { ProjectMeta } from '@/persistence/types'

export const LAST_PROJECT_ID_KEY = 'renn-last-project-id'
const RECENT_PROJECT_IDS_KEY = 'renn-recent-project-ids'
const RECENT_DOCUMENTS_KEY = 'renn-recent-documents'
const RECENT_DOCUMENT_LIMIT = 50

export type RecentDocumentReference =
  | { kind: 'project'; id: string }
  | { kind: 'example'; id: string }

export type RecentDocument =
  | { kind: 'project'; id: string; project: ProjectMeta }
  | { kind: 'example'; id: string }

export function getLastProjectId(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_ID_KEY)
  } catch {
    return null
  }
}

function uniqueReferences(references: RecentDocumentReference[]): RecentDocumentReference[] {
  const seen = new Set<string>()
  return references.filter(({ kind, id }) => {
    const key = `${kind}:${id}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, RECENT_DOCUMENT_LIMIT)
}

/** Read the old project history when the combined history has not been stored yet. */
function legacyProjectReferences(): RecentDocumentReference[] {
  let ids: string[] = []
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_PROJECT_IDS_KEY) ?? '[]')
    if (Array.isArray(parsed)) ids = parsed.filter((id): id is string => typeof id === 'string' && !!id)
  } catch {
    // The last-project slot can still be recovered if the old list is invalid.
  }
  const last = getLastProjectId()
  return uniqueReferences([...(last ? [last] : []), ...ids].map((id) => ({ kind: 'project', id })))
}

function getRecentReferences(): RecentDocumentReference[] {
  try {
    const stored = localStorage.getItem(RECENT_DOCUMENTS_KEY)
    if (stored !== null) {
      const parsed: unknown = JSON.parse(stored)
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((item): item is RecentDocumentReference =>
          item !== null && typeof item === 'object' &&
          (item.kind === 'project' || item.kind === 'example') && typeof item.id === 'string' && !!item.id,
        )
        return uniqueReferences(valid)
      }
    }
  } catch {
    // Fall back to the old history or an empty list when storage is unavailable.
  }
  return legacyProjectReferences()
}

function saveRecentReferences(references: RecentDocumentReference[]): void {
  const recent = uniqueReferences(references)
  localStorage.setItem(RECENT_DOCUMENTS_KEY, JSON.stringify(recent))
  // Keep the legacy project-only slot compatible with older clients.
  localStorage.setItem(RECENT_PROJECT_IDS_KEY, JSON.stringify(
    recent.filter((reference) => reference.kind === 'project').map((reference) => reference.id),
  ))
}

function recordRecentDocument(reference: RecentDocumentReference): void {
  if (!reference.id) return
  try {
    saveRecentReferences([reference, ...getRecentReferences()])
  } catch {
    // Ignore quota or disabled localStorage.
  }
}

export function setLastProjectId(id: string): void {
  try {
    recordRecentDocument({ kind: 'project', id })
    localStorage.setItem(LAST_PROJECT_ID_KEY, id)
  } catch {
    // Ignore quota or disabled localStorage.
  }
}

/** Record an opened public example without creating a saved browser project. */
export function recordRecentExample(id: string): void {
  recordRecentDocument({ kind: 'example', id })
}

/** Project-only history, retained for callers that do not use examples. */
export function getRecentProjectIds(): string[] {
  return getRecentReferences().filter((reference) => reference.kind === 'project').map((reference) => reference.id)
}

export function forgetRecentProject(id: string): void {
  try {
    saveRecentReferences(getRecentReferences().filter((reference) => reference.kind !== 'project' || reference.id !== id))
    if (getLastProjectId() === id) localStorage.removeItem(LAST_PROJECT_ID_KEY)
  } catch {
    // Ignore disabled localStorage.
  }
}

export function clearLastProjectId(): void {
  try {
    // Migrate the legacy slot before clearing the active project, preserving its history.
    saveRecentReferences(getRecentReferences())
    localStorage.removeItem(LAST_PROJECT_ID_KEY)
  } catch {
    // Ignore disabled localStorage.
  }
}

/** Older saved projects without open history fall back to their save time. */
export function sortProjectsByRecent(projects: ProjectMeta[]): ProjectMeta[] {
  const order = new Map(getRecentProjectIds().map((id, index) => [id, index]))
  return [...projects].sort((a, b) => {
    const aOrder = order.get(a.id) ?? Infinity
    const bOrder = order.get(b.id) ?? Infinity
    return aOrder === bOrder ? b.updatedAt - a.updatedAt : aOrder < bOrder ? -1 : 1
  })
}

/** Resolve stored references against current browser projects and include older saves. */
export function listRecentDocuments(projects: ProjectMeta[]): RecentDocument[] {
  const projectsById = new Map(projects.map((project) => [project.id, project]))
  const documents: RecentDocument[] = []
  for (const reference of getRecentReferences()) {
    if (reference.kind === 'example') {
      documents.push(reference)
    } else {
      const project = projectsById.get(reference.id)
      if (project) {
        documents.push({ ...reference, project })
        projectsById.delete(reference.id)
      }
    }
  }
  const olderProjects = [...projectsById.values()].sort((a, b) => b.updatedAt - a.updatedAt)
  return [...documents, ...olderProjects.map((project): RecentDocument => ({ kind: 'project', id: project.id, project }))]
}
