import type { CharacterVerticalMotionSettings } from '@/physics/characterController'
import NumberInput from './form/NumberInput'
import SelectInput from './form/SelectInput'

interface Props {
  id: string
  value?: CharacterVerticalMotionSettings
  disabled?: boolean
  onBeforeCommit: () => void
  onChange: (update: VerticalMotionUpdate) => void
}

export type VerticalMotionUpdate = (value: CharacterVerticalMotionSettings | undefined) => CharacterVerticalMotionSettings | undefined

const options = [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]

export default function CharacterVerticalMotionEditor({ id, value, disabled, onBeforeCommit, onChange }: Props) {
  const update = (patch: Partial<CharacterVerticalMotionSettings>) => onChange(previous => ({ ...previous, ...patch }))
  return (
    <>
      <SelectInput id={`${id}-vertical-motion`} label="Vertical motion" value={value ? 'on' : 'off'}
        options={options} disabled={disabled} onBeforeCommit={onBeforeCommit}
        onChange={next => onChange(previous => next === 'on' ? previous ?? {} : undefined)} />
      {value && (
        <div style={{ paddingLeft: 8 }}>
          {([
            ['traversal', 'Traversal'],
            ['cornerTransfer', 'Corner transfer'],
            ['automaticClimb', 'Automatic climb'],
          ] as const).map(([key, label]) => (
            <SelectInput key={key} id={`${id}-vertical-${key}`} label={label}
              value={value[key] ? 'on' : 'off'} options={options} disabled={disabled}
              onBeforeCommit={onBeforeCommit} onChange={next => update({ [key]: next === 'on' })} />
          ))}
          <SelectInput id={`${id}-ledge-grab`} label="Ledge grab" value={value.ledgeGrab ? 'on' : 'off'}
            options={options} disabled={disabled} onBeforeCommit={onBeforeCommit}
            onChange={next => onChange(previous => ({ ...previous, ledgeGrab: next === 'on'
              ? previous?.ledgeGrab ?? { shoulderHeightRatio: 0.78, armLengthRatio: 0.28 } : undefined }))} />
          {([
            ['jumpSpeed', 'Jump speed', 5.2, 0.01, undefined, 0.1],
            ['climbHeight', 'Climb height', 0, 0, 2, 0.05],
            ['mantleHeight', 'Mantle height', 0, 0, 2.5, 0.05],
            ['crouchHeightRatio', 'Crouch height ratio', 0.6, 0.1, 1, 0.05],
            ['crouchRate', 'Crouch rate', 8, 0.01, undefined, 0.5],
          ] as const).map(([key, label, fallback, min, max, step]) => (
            <NumberInput key={key} id={`${id}-vertical-${key}`} label={label}
              value={value[key] ?? fallback} defaultValue={fallback} min={min} max={max} step={step}
              disabled={disabled} onBeforeCommit={onBeforeCommit} onChange={next => update({ [key]: next })} />
          ))}
          {value.ledgeGrab && ([
            ['shoulderHeightRatio', 'Shoulder height ratio'],
            ['armLengthRatio', 'Arm length ratio'],
          ] as const).map(([key, label]) => (
            <NumberInput key={key} id={`${id}-ledge-${key}`} label={label}
              value={value.ledgeGrab![key]} min={0.01} max={1} step={0.01} disabled={disabled}
              onBeforeCommit={onBeforeCommit}
              onChange={next => onChange(previous => ({ ...previous, ledgeGrab: {
                shoulderHeightRatio: 0.78, armLengthRatio: 0.28, ...previous?.ledgeGrab, [key]: next,
              } }))} />
          ))}
        </div>
      )}
    </>
  )
}
