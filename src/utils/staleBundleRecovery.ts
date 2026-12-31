/**
 * Recovery for stale hashed chunks after a deploy.
 *
 * Every production deploy replaces the content-hashed files under `assets/`, and
 * the deploy publishes by wiping the target branch, so the previous hashes stop
 * existing. A client that still runs the previous entry bundle — browser cache
 * or the Pages edge cache serving the old `index.html` — then fails on the first
 * lazy import because the chunk it names is gone (`Failed to fetch dynamically
 * imported module: .../assets/rapierPhysics-<hash>.js`). That is a cache
 * versioning artifact, not a load defect: reloading against the fresh entry
 * document resolves it. Detect the condition and reload once instead of
 * surfacing it as a fatal world-load error.
 *
 * The reload is guarded so a genuinely broken deploy (fresh document still
 * naming a missing chunk) degrades to the normal error UI instead of looping.
 */

const RELOAD_GUARD_KEY = 'renn:staleBundleReloadAt'
const RELOAD_GUARD_WINDOW_MS = 15_000

const STALE_BUNDLE_PATTERNS: readonly RegExp[] = [
  /failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /importing a module script failed/i,
  /loading chunk [\w-]+ failed/i,
  /loading css chunk [\w-]+ failed/i,
]

function messageOf(error: unknown): string {
  if (typeof error === 'string') return error
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) {
    const { message } = error as { message?: unknown }
    if (typeof message === 'string') return message
  }
  return ''
}

/** True when the failure means "the chunk this document asked for is not on the server". */
export function isStaleBundleError(error: unknown): boolean {
  const message = messageOf(error)
  return message !== '' && STALE_BUNDLE_PATTERNS.some((pattern) => pattern.test(message))
}

type GuardStorage = Pick<Storage, 'getItem' | 'setItem'>

export interface StaleBundleReloadEnvironment {
  now?: () => number
  /** Pass `null` to disable the guard; omit to use `sessionStorage` when reachable. */
  storage?: GuardStorage | null
  reload?: (reason: string) => void
}

function defaultStorage(): GuardStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    // Safari private mode and sandboxed iframes throw on access.
    return null
  }
}

function readLastReloadAt(storage: GuardStorage | null): number | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(RELOAD_GUARD_KEY)
    if (raw === null) return null
    const parsed = Number.parseInt(raw, 10)
    return Number.isFinite(parsed) ? parsed : null
  } catch {
    return null
  }
}

function writeLastReloadAt(storage: GuardStorage | null, at: number): void {
  try {
    storage?.setItem(RELOAD_GUARD_KEY, String(at))
  } catch {
    // Guard is best-effort; a missing guard costs one extra reload at worst.
  }
}

/**
 * Reloads the document once when `error` is a missing-chunk failure.
 * Returns true when a reload was issued.
 */
export function reloadOnStaleBundle(
  error: unknown,
  env: StaleBundleReloadEnvironment = {},
): boolean {
  if (!isStaleBundleError(error)) return false

  const now = env.now ?? (() => Date.now())
  const storage = env.storage === undefined ? defaultStorage() : env.storage
  const reload =
    env.reload ??
    ((reason: string) => {
      console.warn(`[StaleBundle] ${reason} — reloading to pick up the current build.`)
      window.location.reload()
    })

  const at = now()
  const lastReloadAt = readLastReloadAt(storage)
  if (lastReloadAt !== null && at - lastReloadAt < RELOAD_GUARD_WINDOW_MS) return false

  writeLastReloadAt(storage, at)
  reload(messageOf(error))
  return true
}

interface EventSourceLike {
  addEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: boolean | AddEventListenerOptions,
  ): void
  removeEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: boolean | EventListenerOptions,
  ): void
}

export interface StaleBundleRecoveryOptions extends StaleBundleReloadEnvironment {
  /** Defaults to the global `window`. */
  events?: EventSourceLike | null
}

/**
 * Installs the listeners that catch a missing-chunk failure wherever it surfaces:
 * Vite's preload helper, a rejected lazy import nobody awaited, or a failed
 * module script tag. Returns a disposer.
 */
export function installStaleBundleRecovery(options: StaleBundleRecoveryOptions = {}): () => void {
  const events =
    options.events === undefined
      ? typeof window === 'undefined'
        ? null
        : (window as unknown as EventSourceLike)
      : options.events
  if (!events) return () => {}

  const { events: _events, ...env } = options

  const onEvent = (event: Event): void => {
    const detail = event as Event & {
      payload?: unknown
      reason?: unknown
      error?: unknown
      target?: EventTarget | null
    }
    const failure = detail.payload ?? detail.reason ?? detail.error
    if (failure !== undefined && reloadOnStaleBundle(failure, env)) return

    // A failed `<script type="module">` has no error object; only its target.
    if (
      typeof HTMLScriptElement !== 'undefined' &&
      detail.target instanceof HTMLScriptElement
    ) {
      reloadOnStaleBundle('Importing a module script failed', env)
    }
  }

  events.addEventListener('vite:preloadError', onEvent)
  events.addEventListener('unhandledrejection', onEvent)
  events.addEventListener('error', onEvent, true)

  return () => {
    events.removeEventListener('vite:preloadError', onEvent)
    events.removeEventListener('unhandledrejection', onEvent)
    events.removeEventListener('error', onEvent, true)
  }
}
