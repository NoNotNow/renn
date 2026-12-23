/**
 * Builder UI: labeled watch values from custom transformer `api.watch` calls.
 * Published only when the bridge is enabled and the transformer has entity + stack index.
 */

export type TransformerWatchEntry = {
  entityId: string
  configStackIndex: number
  label: string
  value: string
  runId: number
  updatedAt: number
}

const EMPTY_ENTRIES: ReadonlyMap<string, TransformerWatchEntry> = new Map()
const EMPTY_TARGET_LIST: readonly TransformerWatchEntry[] = []
const EMPTY_ENTITY_LIST: readonly TransformerWatchEntry[] = []

let entriesByKey: ReadonlyMap<string, TransformerWatchEntry> = EMPTY_ENTRIES
let entriesByTargetCache: ReadonlyMap<string, readonly TransformerWatchEntry[]> = new Map()
/** The per-target index is rebuilt on first read after a change (a publish per stage per frame must not rebuild it when nobody reads it). */
let entriesByTargetDirty = false
let entriesByEntityCache: ReadonlyMap<string, readonly TransformerWatchEntry[]> = new Map()
/** Same lazy-rebuild pattern as the per-target index, but keyed by entity only (the reader may not know the stack index). */
let entriesByEntityDirty = false
let watchEnabled = false
/** When true, `api.watch` publishes even if Builder has not enabled the watch panel. */
let agentObservationWatchActive = false
let currentRunId = 0
const listeners = new Set<() => void>()

function rebuildEntriesByTargetCache(): void {
  const next = new Map<string, TransformerWatchEntry[]>()
  for (const entry of entriesByKey.values()) {
    const targetKey = `${entry.entityId}:${entry.configStackIndex}`
    const list = next.get(targetKey) ?? []
    list.push(entry)
    next.set(targetKey, list)
  }
  const frozen = new Map<string, readonly TransformerWatchEntry[]>()
  for (const [targetKey, list] of next) {
    list.sort((a, b) => a.label.localeCompare(b.label))
    frozen.set(targetKey, list)
  }
  entriesByTargetCache = frozen
  entriesByTargetDirty = false
}

function rebuildEntriesByEntityCache(): void {
  const next = new Map<string, TransformerWatchEntry[]>()
  for (const entry of entriesByKey.values()) {
    const list = next.get(entry.entityId) ?? []
    list.push(entry)
    next.set(entry.entityId, list)
  }
  const frozen = new Map<string, readonly TransformerWatchEntry[]>()
  for (const [entityId, list] of next) {
    list.sort((a, b) =>
      a.label === b.label ? a.configStackIndex - b.configStackIndex : a.label.localeCompare(b.label),
    )
    frozen.set(entityId, list)
  }
  entriesByEntityCache = frozen
  entriesByEntityDirty = false
}

export function watchEntryKey(entityId: string, configStackIndex: number, label: string): string {
  return `${entityId}:${configStackIndex}:${label}`
}

function notifyListeners(): void {
  entriesByTargetDirty = true
  entriesByEntityDirty = true
  for (const l of listeners) l()
}

export function setTransformerWatchEnabled(enabled: boolean): void {
  if (watchEnabled === enabled) return
  watchEnabled = enabled
}

export function isTransformerWatchEnabled(): boolean {
  return watchEnabled
}

export function setAgentObservationWatchActive(active: boolean): void {
  agentObservationWatchActive = active
}

export function isAgentObservationWatchActive(): boolean {
  return agentObservationWatchActive
}

/**
 * True when any watch consumer can read published entries: the Builder watch panel (`watchEnabled`) or an
 * observing agent (`agentObservationWatchActive`) — the same condition `publishTransformerWatchEntry` uses to
 * refuse entries. There is no per-label subscription (the panel subscribes globally via
 * `subscribeTransformerWatch`), so this is the "any consumer active" signal for the `api.isWatchActive` seam.
 */
export function isTransformerWatchConsumerActive(): boolean {
  return isWatchPublishingAllowed()
}

function isWatchPublishingAllowed(): boolean {
  return watchEnabled || agentObservationWatchActive
}

export function getTransformerWatchRunId(): number {
  return currentRunId
}

export function setTransformerWatchRunId(runId: number): void {
  if (!Number.isFinite(runId) || runId < 0) return
  currentRunId = Math.floor(runId)
}

export function incrementTransformerWatchRunId(): number {
  currentRunId += 1
  return currentRunId
}

export function publishTransformerWatchEntry(payload: {
  entityId: string
  configStackIndex: number
  label: string
  value: string
  runId?: number
}): void {
  if (!isWatchPublishingAllowed()) return
  const key = watchEntryKey(payload.entityId, payload.configStackIndex, payload.label)
  const nextEntry: TransformerWatchEntry = {
    entityId: payload.entityId,
    configStackIndex: payload.configStackIndex,
    label: payload.label,
    value: payload.value,
    runId: payload.runId ?? currentRunId,
    updatedAt: performance.now(),
  }
  const existing = entriesByKey.get(key)
  if (
    existing &&
    existing.value === nextEntry.value &&
    existing.runId === nextEntry.runId
  ) {
    return
  }
  // Subscribers (Builder panel) compare snapshots by identity, so they get a fresh Map per change. With nobody subscribed (headless sims, labs) the map is
  // updated in place: copying every entry on every publish of every stage every frame is quadratic in the number of watch labels.
  const next = listeners.size === 0 && entriesByKey !== EMPTY_ENTRIES ? (entriesByKey as Map<string, TransformerWatchEntry>) : new Map(entriesByKey)
  next.set(key, nextEntry)
  entriesByKey = next
  notifyListeners()
}

export function clearTransformerWatchEntries(): void {
  if (entriesByKey === EMPTY_ENTRIES || entriesByKey.size === 0) return
  entriesByKey = EMPTY_ENTRIES
  notifyListeners()
}

export function clearTransformerWatchEntriesForTarget(entityId: string, configStackIndex: number): void {
  let changed = false
  const next = new Map(entriesByKey)
  for (const [key, entry] of next) {
    if (entry.entityId === entityId && entry.configStackIndex === configStackIndex) {
      next.delete(key)
      changed = true
    }
  }
  if (!changed) return
  entriesByKey = next.size === 0 ? EMPTY_ENTRIES : next
  notifyListeners()
}

/** Clear all stored entries (tests, teardown). */
export function resetTransformerWatchBridgeForTests(): void {
  entriesByKey = EMPTY_ENTRIES
  entriesByTargetCache = new Map()
  entriesByTargetDirty = false
  entriesByEntityCache = new Map()
  entriesByEntityDirty = false
  watchEnabled = false
  agentObservationWatchActive = false
  currentRunId = 0
  notifyListeners()
}

export function subscribeTransformerWatch(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getTransformerWatchEntries(): ReadonlyMap<string, TransformerWatchEntry> {
  return entriesByKey
}

export function getTransformerWatchEntriesForTarget(
  entityId: string,
  configStackIndex: number,
): readonly TransformerWatchEntry[] {
  if (entriesByTargetDirty) rebuildEntriesByTargetCache()
  return entriesByTargetCache.get(`${entityId}:${configStackIndex}`) ?? EMPTY_TARGET_LIST
}

/** All stored entries of the entity, across every configStackIndex (stable array identity between publishes; sorted by label, then stack index). */
export function getTransformerWatchEntriesForEntity(entityId: string): readonly TransformerWatchEntry[] {
  if (entriesByEntityDirty) rebuildEntriesByEntityCache()
  return entriesByEntityCache.get(entityId) ?? EMPTY_ENTITY_LIST
}
