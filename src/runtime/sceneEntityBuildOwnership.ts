export interface SceneEntityBuildRequest<T extends object> {
  readonly id: string
  readonly owner: T
}

/** Owns asynchronous entity builds until a newer edit or scene replaces them. */
export class SceneEntityBuildOwnership<T extends object> {
  private readonly requests = new Map<string, SceneEntityBuildRequest<T>>()

  begin(id: string, owner: T): SceneEntityBuildRequest<T> {
    const request = { id, owner }
    this.requests.set(id, request)
    return request
  }

  has(id: string, owner: T): boolean {
    return this.requests.get(id)?.owner === owner
  }

  invalidate(id: string): void {
    this.requests.delete(id)
  }

  clear(): void {
    this.requests.clear()
  }

  isCurrent(request: SceneEntityBuildRequest<T>, owner: T | null): boolean {
    return request.owner === owner && this.requests.get(request.id) === request
  }

  finish(request: SceneEntityBuildRequest<T>): void {
    if (this.requests.get(request.id) === request) this.requests.delete(request.id)
  }
}

/** Publish only while the request still owns the entity and scene. */
export async function buildIfCurrent<T extends object, V>(
  ownership: SceneEntityBuildOwnership<T>,
  request: SceneEntityBuildRequest<T>,
  getOwner: () => T | null,
  build: () => Promise<V>,
  publish: (value: V) => void,
  dispose: (value: V) => void,
): Promise<boolean> {
  try {
    if (!ownership.isCurrent(request, getOwner())) return false
    const value = await build()
    if (!ownership.isCurrent(request, getOwner())) {
      dispose(value)
      return false
    }
    publish(value)
    return true
  } finally {
    ownership.finish(request)
  }
}
