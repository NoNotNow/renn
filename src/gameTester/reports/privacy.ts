import { isSnapshotSocketGrabs, type GameTesterSnapshot } from '@/gameTester/snapshot'
import { collectGameTesterDiagnostics } from './diagnostics'

const MAX_DEPTH = 8
const MAX_VALUES = 10000
const SENSITIVE_KEY = /password|passwd|token|secret|auth|text|credential|api.?key|cookie|session|bearer/i
const SAFE_KEY = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/
export const GAME_TESTER_REPORT_PRIVACY_WARNING = 'Report privacy filtering removed script or transformer values. Exact replay may be unavailable.'
const RUNTIME_UNSUPPORTED = 'Some runtime state is unsupported or could not be captured.'
const SCRIPT_UNSUPPORTED = 'Some script state is unsupported or could not be captured.'

/**
 * Produce a report-only copy. Free strings are replaced with null, sensitive keys are
 * removed, and deeply nested or oversized values are discarded. Entity ID references
 * survive. The original snapshot and world remain available for local reproduction.
 */
export function sanitizeGameTesterReportSnapshot(snapshot: GameTesterSnapshot): GameTesterSnapshot {
  const copy = structuredClone(snapshot)
  if (copy.simulation.input) {
    // Keep only game controls even if a future input provider adds extra fields.
    copy.simulation.input = collectGameTesterDiagnostics({ input: copy.simulation.input }).input ?? undefined
  }
  const ids = new Set(copy.simulation.entities.map(entity => entity.id))
  // Preserve the marker if an already filtered report is copied again. A legacy
  // privacy warning with potential script/transformer data is ambiguous: do not
  // upgrade it into an affirmative "no redaction" assertion.
  const legacyPrivacyWarning = copy.diagnostics.reportPrivacy === undefined && copy.diagnostics.unsupported.includes(GAME_TESTER_REPORT_PRIVACY_WARNING)
  let runtimeStateRedacted = copy.diagnostics.reportPrivacy?.runtimeStateRedacted === true || legacyPrivacyWarning && (
    (copy.simulation.scripts?.contexts?.length ?? 0) > 0 || (copy.simulation.transformers ?? []).some(stage => stage.custom !== null || stage.type === 'custom')
  )
  let visited = 0
  const markRedacted = (): void => { runtimeStateRedacted = true }
  const discard = (): null => { markRedacted(); return null }
  // Socket state contains only entity references already present in the
  // snapshot and numeric physics data. Copy the known fields so additional
  // properties cannot carry private values into a report.
  if (copy.simulation.grabs !== undefined) {
    if (!isSnapshotSocketGrabs(copy.simulation.grabs, ids)) {
      delete copy.simulation.grabs
      markRedacted()
    } else {
      copy.simulation.grabs = copy.simulation.grabs.map(grab => ({
        ownerId: grab.ownerId, targetId: grab.targetId, contactsEnabled: grab.contactsEnabled,
        anchor1: [...grab.anchor1], anchor2: [...grab.anchor2],
        frame1: [...grab.frame1], frame2: [...grab.frame2],
        ...(grab.motion ? { motion: {
          originalBodyType: grab.motion.originalBodyType,
          position: [...grab.motion.position], rotation: [...grab.motion.rotation],
          velocity: [...grab.motion.velocity], angularVelocity: [...grab.motion.angularVelocity],
        } } : {}),
      }))
    }
  }
  const sanitize = (value: unknown, depth: number): unknown => {
    if (++visited > MAX_VALUES || depth > MAX_DEPTH) return discard()
    if (value === null || typeof value === 'boolean' || typeof value === 'number' || value === undefined) return value
    if (typeof value === 'string') return ids.has(value) ? value : discard()
    if (Array.isArray(value)) {
      if (value.length > MAX_VALUES) return discard()
      return value.map(item => sanitize(item, depth + 1))
    }
    if (typeof value !== 'object') return discard()
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) return discard()
    const entries = Object.entries(value)
    if (entries.length > MAX_VALUES) return discard()
    const clean: [string, unknown][] = []
    for (const [key, item] of entries) {
      if (!SAFE_KEY.test(key) || SENSITIVE_KEY.test(key) || key === 'constructor' || key === 'prototype' || key === '__proto__') {
        markRedacted()
        continue
      }
      clean.push([key, sanitize(item, depth + 1)])
    }
    return Object.fromEntries(clean)
  }
  for (const context of copy.simulation.scripts?.contexts ?? []) {
    const values = sanitize(context.values, 0)
    if (values === null || typeof values !== 'object' || Array.isArray(values)) markRedacted()
    context.values = values !== null && typeof values === 'object' && !Array.isArray(values)
      ? values as Record<string, unknown> : {}
  }
  if (copy.simulation.scripts?.unsupported?.length) {
    copy.simulation.scripts.unsupported = [SCRIPT_UNSUPPORTED]
  }
  for (const stage of copy.simulation.transformers ?? []) {
    if (!stage.custom) continue
    const custom = stage.custom
    const safeRecord = (value: Record<string, unknown>): Record<string, unknown> => {
      const clean = sanitize(value, 0)
      if (clean === null || typeof clean !== 'object' || Array.isArray(clean)) markRedacted()
      return clean !== null && typeof clean === 'object' && !Array.isArray(clean) ? clean as Record<string, unknown> : {}
    }
    custom.state = safeRecord(custom.state)
    custom.params = safeRecord(custom.params)
    if (custom.scheduler.held !== null) {
      const held = sanitize(custom.scheduler.held, 0)
      if (held === null || typeof held !== 'object' || Array.isArray(held)) markRedacted()
      custom.scheduler.held = held !== null && typeof held === 'object' && !Array.isArray(held)
        ? held as typeof custom.scheduler.held : null
    }
    // Scheduler modes are generated by the runtime. Reject unexpected free-form values.
    if (!/^(?:|(?:frame|tick):(?:-?\d+(?:\.\d+)?|NaN))$/.test(custom.scheduler.mode)) {
      custom.scheduler.mode = ''
      markRedacted()
    }
  }
  const warnings = copy.diagnostics.unsupported
  if (warnings.length) {
    const hasPrivacyWarning = warnings.includes(GAME_TESTER_REPORT_PRIVACY_WARNING)
    const hasOtherWarning = warnings.some(warning => warning !== GAME_TESTER_REPORT_PRIVACY_WARNING)
    copy.diagnostics.unsupported = [
      ...(hasOtherWarning ? [RUNTIME_UNSUPPORTED] : []),
      ...(hasPrivacyWarning ? [GAME_TESTER_REPORT_PRIVACY_WARNING] : []),
    ]
  }
  if (runtimeStateRedacted && !copy.diagnostics.unsupported.includes(GAME_TESTER_REPORT_PRIVACY_WARNING)) copy.diagnostics.unsupported.push(GAME_TESTER_REPORT_PRIVACY_WARNING)
  copy.diagnostics.reportPrivacy = { runtimeStateRedacted }
  return copy
}
