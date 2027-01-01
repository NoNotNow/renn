import { useState } from 'react'
import type { CameraConfig, CameraControl, CameraMode } from '@/types/world'
import {
  ADAPTIVE_FOLLOW_CONTROLS, ADAPTIVE_FOLLOW_KEYS, adaptiveFollowSettings,
} from '@/camera/adaptiveFollowSettings'
import { theme } from '@/config/theme'

interface Props {
  camera?: CameraConfig
  control: CameraControl
  mode: CameraMode
  onChange: (patch: Partial<CameraConfig>) => void
}

export default function AdaptiveFollowControls({ camera, control, mode, onChange }: Props) {
  const [expanded, setExpanded] = useState(false)
  const settings = adaptiveFollowSettings(camera?.adaptiveFollow)
  return (
    <section aria-label="Adaptive camera" style={{ margin: '10px 0', padding: 8, border: `1px solid ${theme.border.default}`, borderRadius: 6 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
        <input type="checkbox" role="switch" checked={camera?.safeFollow ?? false}
          onChange={event => onChange({ safeFollow: event.target.checked })} />
        Adaptive camera
      </label>
      <p style={{ color: theme.text.muted, fontSize: 11, margin: '5px 0' }}>
        Avoids obstacles and keeps the target visible in Follow → Third person. Press V in play for an overview.
      </p>
      {camera?.safeFollow && (control !== 'follow' || mode !== 'thirdPerson') && (
        <p role="status" style={{ color: theme.text.muted, fontSize: 11, margin: '5px 0' }}>
          Enabled. Active when Control is Follow and Mode is Third person.
        </p>
      )}
      <button type="button" aria-expanded={expanded} aria-controls="adaptive-camera-settings"
        onClick={() => setExpanded(!expanded)}
        style={{ background: 'transparent', border: 0, color: theme.text.secondary, cursor: 'pointer', padding: '4px 0', fontSize: 12 }}>
        {expanded ? '▾' : '▸'} Adaptive camera settings
      </button>
      {expanded && (
        <div id="adaptive-camera-settings" style={{ marginTop: 6 }}>
          {ADAPTIVE_FOLLOW_KEYS.map(key => {
            const control = ADAPTIVE_FOLLOW_CONTROLS[key]
            return (
              <div key={key} style={{ marginBottom: 8 }}>
                <label htmlFor={`adaptive-${key}`} style={{ fontSize: 12, color: theme.text.secondary }}>{control.label}</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input id={`adaptive-${key}`} type="range" min={control.min} max={control.max} step={control.step}
                    value={settings[key]} style={{ flex: 1, minWidth: 0 }}
                    onChange={event => onChange({ adaptiveFollow: { ...settings, [key]: Number(event.target.value) } })} />
                  <output htmlFor={`adaptive-${key}`} style={{ fontSize: 11, color: theme.text.muted }}>
                    {Number(settings[key].toFixed(2))}{control.unit}
                  </output>
                </div>
              </div>
            )
          })}
          <p style={{ color: theme.text.muted, fontSize: 11, margin: '4px 0 8px' }}>
            Higher responsiveness moves the camera toward its goal faster.
          </p>
          <button type="button" onClick={() => onChange({ adaptiveFollow: adaptiveFollowSettings() })}>
            Reset adaptive settings
          </button>
        </div>
      )}
    </section>
  )
}
