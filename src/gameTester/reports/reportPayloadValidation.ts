import type { GameTesterReportArchiveManifest } from './archiveStructure'
import type { GameTesterReport, GameTesterReportDiagnostics, GameTesterReportStatus } from './types'
import type { GameTesterSnapshot } from '../snapshot'

const STATUSES = new Set<GameTesterReportStatus>(['draft', 'open', 'handedOff', 'readyForRetest', 'resolved'])

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function timestamp(value: unknown): value is string { return typeof value === 'string' && Number.isFinite(Date.parse(value)) }
function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value) }
function nullableString(value: unknown): boolean { return value === null || typeof value === 'string' }

type ReportValidationError = 'metadata' | 'field' | 'tags'
type ReportValidationResult =
  | { report: GameTesterReport; error?: never }
  | { report?: never; error: ReportValidationError; detail?: string }

/** Validate the report metadata against the already validated manifest. */
export function validateGameTesterReportMetadata(value: unknown, manifest: GameTesterReportArchiveManifest): ReportValidationResult {
  if (!object(value) || value.id !== manifest.reportId || (value.type !== 'bug' && value.type !== 'improvement') || typeof value.description !== 'string' ||
    !STATUSES.has(value.status as GameTesterReportStatus) || !timestamp(value.createdAt) || !timestamp(value.updatedAt) || !nullableString(value.worldId) ||
    !nullableString(value.buildId) || value.worldHash !== manifest.captures[0]!.worldHash || !Array.isArray(value.captureIds) ||
    value.captureIds.length !== manifest.captures.length || value.captureIds.some((id, i) => id !== manifest.captures[i]!.id)) return { error: 'metadata' }
  for (const key of ['title', 'expected', 'actual', 'steps', 'priority', 'frequency']) {
    if (value[key] !== undefined && typeof value[key] !== 'string') return { error: 'field', detail: key }
  }
  if (value.tags !== undefined && (!Array.isArray(value.tags) || value.tags.some(tag => typeof tag !== 'string'))) return { error: 'tags' }
  return { report: value as unknown as GameTesterReport }
}

/** Validate the diagnostics shape shared by root and capture files. */
export function validateGameTesterReportDiagnostics(value: unknown): GameTesterReportDiagnostics | null {
  if (!object(value) || !object(value.identity) || !object(value.browser) || !Array.isArray(value.frameTimesMs) || !Array.isArray(value.logs) ||
    !value.frameTimesMs.every(finite) || value.frameTimesMs.length > 120 || value.logs.length > 50 || (value.fps !== null && !finite(value.fps))) return null
  return value as unknown as GameTesterReportDiagnostics
}

/** The first capture supplies the report identity and duplicates the root diagnostics. */
export function matchesGameTesterReportRoot(
  report: GameTesterReport, rootDiagnostics: GameTesterReportDiagnostics,
  snapshot: GameTesterSnapshot, diagnostics: GameTesterReportDiagnostics,
): boolean {
  return JSON.stringify(diagnostics) === JSON.stringify(rootDiagnostics) &&
    snapshot.worldId === report.worldId && snapshot.buildId === report.buildId
}
