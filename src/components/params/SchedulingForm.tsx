import type { TransformerConfig, TransformerScheduling } from '@/types/transformer'
import type { ParamDef } from '@/types/paramSchema'
import { theme } from '@/config/theme'
import { schedulingFromParams, stripSchedulingParams, SCHEDULING_KEYS } from '@/utils/transformerScheduling'
import ParamForm from './ParamForm'

export { SCHEDULING_KEYS }
const defaults: TransformerScheduling = { tickEvery: 1, tickEveryFrame: 0, tickMaxDt: 0 }
const defs: ParamDef[] = [
  { key: 'tickEvery', label: 'Run every N-th physics step', type: 'integer', default: 1, min: 1, step: 1, description: '1 runs every physics step. Higher values spread work over physics steps.' },
  { key: 'tickEveryFrame', label: 'Run every N-th animation frame', type: 'integer', default: 0, min: 0, step: 1, description: '0 uses the physics-step cadence. 1 runs once per displayed frame, including catch-up; higher values stagger work across frames.' },
  { key: 'tickMaxDt', label: 'Maximum refresh interval', type: 'number', default: 0, min: 0, unit: 's', description: 'Optional simulation-time deadline for frame scheduling. 0 disables the deadline.' },
]

export interface SchedulingContext {
  local: TransformerScheduling
  inherited: TransformerScheduling
  onChange?: (scheduling: TransformerScheduling) => void
}

/** Legacy settings remain readable, but edits promote them out of user-code params. */
export function stageSchedulingContext(stage: TransformerConfig, onUpdate?: (stage: TransformerConfig) => void): SchedulingContext {
  return {
    local: { ...(stage.type === 'custom' ? schedulingFromParams(stage.params) : {}), ...stage.scheduling },
    inherited: {},
    onChange: onUpdate ? (scheduling) => onUpdate({ ...stage, params: stripSchedulingParams(stage.params), scheduling }) : undefined,
  }
}

/** Preserve hidden legacy settings when a user changes ordinary script parameters. */
export function mergeScriptParams(before: Record<string, unknown> | undefined, after: Record<string, unknown>): Record<string, unknown> {
  return { ...stripSchedulingParams(after), ...schedulingFromParams(before) }
}

/** Framework settings are deliberately distinct from script-defined parameters. */
export default function SchedulingForm({ context, recursive = false }: { context: SchedulingContext; recursive?: boolean }) {
  return (
    <section aria-label="Framework scheduling" data-testid="framework-scheduling" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <p style={{ margin: 0, fontSize: 11, color: theme.text.muted, lineHeight: 1.4 }}>
        {recursive ? 'Execution settings apply to this node and its children. A child can override a setting; reset restores the inherited value.' : 'Execution settings are managed by the framework. Reset restores the inherited or default value.'}
      </p>
      <ParamForm
        defs={defs}
        values={{ ...context.local }}
        inheritedValues={{ ...defaults, ...context.inherited }}
        layout="form"
        testId="framework-scheduling-form"
        onChange={context.onChange ? (key, value) => {
          const k = key as keyof TransformerScheduling
          const next = { ...context.local }
          if (value === undefined) delete next[k]
          else if (typeof value === 'number' && Number.isFinite(value)) next[k] = k === 'tickMaxDt' ? Math.max(0, value) : Math.max(k === 'tickEvery' ? 1 : 0, Math.floor(value))
          context.onChange?.(next)
        } : undefined}
      />
    </section>
  )
}
