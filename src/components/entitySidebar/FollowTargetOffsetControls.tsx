import { useEffect, useState } from 'react'
import type { Vec3 } from '@/types/world'
import { theme } from '@/config/theme'

interface Props {
  value?: Vec3
  onChange: (value: Vec3) => void
}

function OffsetAxis({ axis, value, onChange }: { axis: string; value: number; onChange: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  return (
    <label style={{ flex: 1, minWidth: 0, fontSize: 12, color: theme.text.secondary }}>
      {axis}
      <input aria-label={`Follow target offset ${axis}`} type="text" inputMode="decimal" value={draft}
        style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
        onChange={event => {
          const text = event.target.value
          if (!/^-?\d*(\.\d*)?$/.test(text)) return
          setDraft(text)
          const number = Number(text)
          if (text !== '' && text !== '-' && text !== '.' && text !== '-.' && Number.isFinite(number)) onChange(number)
        }}
        onBlur={() => setDraft(String(value))} />
    </label>
  )
}

export default function FollowTargetOffsetControls({ value = [0, 0, 0], onChange }: Props) {
  const [resetKey, setResetKey] = useState(0)
  return (
    <fieldset style={{ border: `1px solid ${theme.border.default}`, borderRadius: 6, margin: '8px 0', padding: 8 }}>
      <legend style={{ fontSize: 12, color: theme.text.secondary }}>Follow target offset</legend>
      <p style={{ fontSize: 11, color: theme.text.muted, margin: '0 0 6px' }}>
        Shift the focus point in world units on each axis. Applies to every follow mode.
      </p>
      <div style={{ display: 'flex', gap: 6 }}>
        {(['X', 'Y', 'Z'] as const).map((axis, index) => (
          <OffsetAxis key={`${axis}-${resetKey}`} axis={axis} value={value[index]!} onChange={number => {
            const next: Vec3 = [...value]
            next[index] = number
            onChange(next)
          }} />
        ))}
      </div>
      <button type="button" onClick={() => { setResetKey(key => key + 1); onChange([0, 0, 0]) }} style={{ marginTop: 6 }}>
        Reset target offset
      </button>
    </fieldset>
  )
}
