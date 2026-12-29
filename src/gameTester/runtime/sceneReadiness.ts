/** Tracks scene generations and asynchronous edits for Game Tester capture only. */
export class GameTesterSceneReadiness {
  private activeKey: string | null = null
  private pending = new Set<object>()
  private synchronized = true

  start(key: string): void {
    this.activeKey = key
    this.pending = new Set()
    this.synchronized = true
  }

  stop(): void {
    this.activeKey = null
    this.pending = new Set()
  }

  canCapture(key: string): boolean {
    return this.activeKey === key && this.synchronized && this.pending.size === 0
  }

  /** A missed or failed edit requires a fresh scene before capture can be trusted. */
  invalidate(): void {
    this.synchronized = false
  }

  async track<T>(work: () => Promise<T>): Promise<T> {
    const pending = this.pending
    const token = {}
    pending.add(token)
    try {
      return await work()
    } catch (error) {
      if (this.pending === pending) this.invalidate()
      throw error
    } finally {
      pending.delete(token)
    }
  }
}
