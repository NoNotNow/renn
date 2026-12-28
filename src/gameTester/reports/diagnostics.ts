import type { RawInput, RawKeyboardState } from '@/types/transformer'

const MAX_LOGS = 50
const MAX_FRAMES = 120
const CONTROL_KEYS = ['w', 'a', 's', 'd', 'space', 'shift', 'arrowUp', 'arrowDown', 'arrowLeft', 'arrowRight'] as const
const LOG_LEVELS = ['info', 'warning', 'error'] as const
const LOG_SYSTEMS = ['runtime', 'physics', 'script', 'transformer', 'input'] as const
const LOG_EVENTS = ['spawn', 'despawn', 'collision', 'state-change', 'warning', 'error'] as const

export interface GameTesterRuntimeLog {
  tick: number
  level: typeof LOG_LEVELS[number]
  system: typeof LOG_SYSTEMS[number]
  event: typeof LOG_EVENTS[number]
}

export interface GameTesterDiagnosticsInput {
  worldId?: string | null
  gameId?: string | null
  buildId?: string | null
  worldHash?: string | null
  userAgent?: string
  fps?: number | null
  frameTimesMs?: readonly number[]
  activeEntityCount?: number | null
  seed?: number | null
  logs?: readonly unknown[]
  input?: RawInput | null
}

export interface GameTesterDiagnostics {
  identity: { worldId: string | null; gameId: string | null; buildId: string | null; worldHash: string | null }
  browser: { family: string; version: string | null }
  fps: number | null
  frameTimesMs: number[]
  activeEntityCount: number | null
  seed: number | null
  logs: GameTesterRuntimeLog[]
  input: RawInput | null
}
export type GameTesterReportDiagnostics = GameTesterDiagnostics

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const numberIn = (value: unknown, min: number, max: number): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : null
const identifier = (value: unknown): string | null =>
  typeof value === 'string' && /^(?:(?:example|project|document):)?[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/.test(value) ? value : null
const member = <T extends string>(value: unknown, allowed: readonly T[]): value is T =>
  typeof value === 'string' && allowed.includes(value as T)

function sanitizeLog(raw: unknown): GameTesterRuntimeLog | null {
  const log = record(raw)
  const tick = log?.tick
  if (typeof tick !== 'number' || !Number.isSafeInteger(tick) || tick < 0 || !member(log?.level, LOG_LEVELS) ||
    !member(log?.system, LOG_SYSTEMS) || !member(log?.event, LOG_EVENTS)) return null
  return { tick, level: log.level, system: log.system, event: log.event }
}

/** Explicit game events only. The buffer never subscribes to console or browser events. */
export class GameTesterEventBuffer {
  private readonly entries: GameTesterRuntimeLog[] = []
  private readonly limit: number

  constructor(limit = MAX_LOGS) {
    this.limit = Number.isFinite(limit) ? Math.min(MAX_LOGS, Math.max(1, Math.floor(limit))) : MAX_LOGS
  }

  push(event: unknown): boolean {
    const clean = sanitizeLog(event)
    if (!clean) return false
    this.entries.push(clean)
    if (this.entries.length > this.limit) this.entries.shift()
    return true
  }

  getEntries(): GameTesterRuntimeLog[] {
    return this.entries.map(entry => ({ ...entry }))
  }

  clear(): void { this.entries.length = 0 }
}

function browserInfo(ua: string): GameTesterDiagnostics['browser'] {
  for (const [family, pattern] of [
    ['Edge', /Edg(?:A|iOS)?\/(\d+(?:\.\d+){0,3})/],
    ['Firefox', /(?:Firefox|FxiOS)\/(\d+(?:\.\d+){0,3})/],
    ['Chrome', /(?:Chrome|CriOS)\/(\d+(?:\.\d+){0,3})/],
    ['Safari', /Version\/(\d+(?:\.\d+){0,3}).*Safari\//],
  ] as const) {
    const match = pattern.exec(ua)
    if (match) return { family, version: match[1] ?? null }
  }
  return { family: 'Unknown', version: null }
}

function sanitizeInput(input: RawInput | null | undefined): RawInput | null {
  const keys = record(input?.keys)
  if (!keys) return null
  const cleanKeys = Object.fromEntries(CONTROL_KEYS.map(key => [key, keys[key] === true])) as unknown as RawKeyboardState
  const wheel = record(input?.wheel)
  const result: RawInput = {
    keys: cleanKeys,
    wheel: {
      deltaX: numberIn(wheel?.deltaX, -10000, 10000) ?? 0,
      deltaY: numberIn(wheel?.deltaY, -10000, 10000) ?? 0,
      pinchDelta: numberIn(wheel?.pinchDelta, -10000, 10000) ?? 0,
      mouseWheelDelta: numberIn(wheel?.mouseWheelDelta, -10000, 10000) ?? 0,
    },
  }
  const lookYaw = numberIn(input?.lookYaw, -100, 100)
  if (lookYaw !== null) result.lookYaw = lookYaw
  const touch = record(input?.touch)
  const steer = numberIn(touch?.steer, -1, 1)
  const drive = numberIn(touch?.drive, -1, 1)
  if (steer !== null && drive !== null) result.touch = { steer, drive }
  return result
}

/** Copy only allowlisted game data. No console messages, text fields, URLs or full user agents are retained. */
export function collectGameTesterDiagnostics(input: GameTesterDiagnosticsInput): GameTesterDiagnostics {
  const hash = typeof input.worldHash === 'string' && /^fnv1a32:[0-9a-f]{8}$/i.test(input.worldHash) ? input.worldHash : null
  const logs: GameTesterRuntimeLog[] = []
  for (const raw of input.logs?.slice(-MAX_LOGS) ?? []) {
    const log = sanitizeLog(raw)
    if (log) logs.push(log)
  }
  const count = numberIn(input.activeEntityCount, 0, Number.MAX_SAFE_INTEGER)
  const seed = input.seed
  return {
    identity: { worldId: identifier(input.worldId), gameId: identifier(input.gameId), buildId: identifier(input.buildId), worldHash: hash },
    browser: browserInfo(input.userAgent ?? ''),
    fps: numberIn(input.fps, 0, 1000),
    frameTimesMs: (input.frameTimesMs?.slice(-MAX_FRAMES) ?? []).flatMap(value => {
      const ms = numberIn(value, 0, 60000)
      return ms === null ? [] : [ms]
    }),
    activeEntityCount: count === null ? null : Math.floor(count),
    seed: typeof seed === 'number' && Number.isSafeInteger(seed) ? seed : null,
    logs,
    input: sanitizeInput(input.input),
  }
}
