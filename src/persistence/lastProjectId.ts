import type { ProjectMeta } from '@/persistence/types'

export const LAST_PROJECT_ID_KEY = 'renn-last-project-id'
const RECENT_PROJECT_IDS_KEY = 'renn-recent-project-ids'
const RECENT_PROJECT_LIMIT = 50

export function getLastProjectId(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_ID_KEY)
  } catch {
    return null
  }
}

export function setLastProjectId(id: string): void {
  try {
    const recent = getRecentProjectIds().filter((recentId) => recentId !== id)
    localStorage.setItem(RECENT_PROJECT_IDS_KEY, JSON.stringify([id, ...recent].slice(0, RECENT_PROJECT_LIMIT)))
    localStorage.setItem(LAST_PROJECT_ID_KEY, id)
  } catch {
    // ignore quota or disabled localStorage
  }
}

/** Include the legacy last-project slot when upgrading an existing browser. */
export function getRecentProjectIds(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_PROJECT_IDS_KEY) ?? '[]')
    const ids = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
    const last = getLastProjectId()
    return [...new Set([...(last ? [last] : []), ...ids])]
  } catch {
    const last = getLastProjectId()
    return last ? [last] : []
  }
}

export function forgetRecentProject(id: string): void {
  try {
    const remaining = getRecentProjectIds().filter((recentId) => recentId !== id)
    if (getLastProjectId() === id) clearLastProjectId()
    localStorage.setItem(RECENT_PROJECT_IDS_KEY, JSON.stringify(remaining))
  } catch {
    // ignore disabled localStorage
  }
}

/** Older saved projects without an open history fall back to their save time. */
export function sortProjectsByRecent(projects: ProjectMeta[]): ProjectMeta[] {
  const order = new Map(getRecentProjectIds().map((id, index) => [id, index]))
  return [...projects].sort((a, b) => {
    const aOrder = order.get(a.id) ?? Infinity
    const bOrder = order.get(b.id) ?? Infinity
    return aOrder === bOrder ? b.updatedAt - a.updatedAt : aOrder < bOrder ? -1 : 1
  })
}

export function clearLastProjectId(): void {
  try {
    // Preserve the legacy last ID as history when opening an example or a new project.
    localStorage.setItem(RECENT_PROJECT_IDS_KEY, JSON.stringify(getRecentProjectIds().slice(0, RECENT_PROJECT_LIMIT)))
    localStorage.removeItem(LAST_PROJECT_ID_KEY)
  } catch {
    // ignore quota or disabled localStorage
  }
}
