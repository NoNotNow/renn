import type { ExposureSettings, ExposureToneMapping, RennWorld } from '@/types/world'
import {
  DEFAULT_EXPOSURE_ADAPT_SECONDS,
  DEFAULT_EXPOSURE_ADAPT_TO_DARK_SECONDS,
  DEFAULT_EXPOSURE_COVER_DISTANCE,
  DEFAULT_EXPOSURE_MAX,
  DEFAULT_EXPOSURE_MIN,
  DEFAULT_EXPOSURE_REFERENCE_LUMINANCE,
  DEFAULT_EXPOSURE_WAKE_UP_FROM,
  DEFAULT_EXPOSURE_WAKE_UP_SECONDS,
  resolveExposureSettings,
} from '@/types/world'
import { theme } from '@/config/theme'
import NumberInput from '../form/NumberInput'
import { sidebarRowStyle, sidebarLabelStyle, sectionStyle, sectionTitleStyle } from '../sharedStyles'
import type { WorldPanelEdits } from './useWorldPanelEdits'

export interface WorldExposureSectionProps {
  world: RennWorld
  edits: WorldPanelEdits
}

const TONE_MAPPINGS: { value: ExposureToneMapping; label: string }[] = [
  { value: 'linear', label: 'Linear (identity at 1)' },
  { value: 'aces', label: 'ACES filmic' },
  { value: 'agx', label: 'AgX' },
  { value: 'neutral', label: 'Neutral' },
]

/** Camera exposure (eye adaptation): meters the light at the player and drives the renderer. */
export default function WorldExposureSection({ world, edits }: WorldExposureSectionProps) {
  const { pushUndo, updateWorldSettings } = edits

  const raw = world.world.exposure
  const enabled = raw !== undefined && raw !== false
  const authored: ExposureSettings = typeof raw === 'object' && raw !== null ? raw : {}
  // The panel shows resolved values, so a fresh `{}` already reads as a usable setting.
  const resolved = resolveExposureSettings(authored)!

  const update = (patch: Partial<ExposureSettings>) => {
    updateWorldSettings({ exposure: { ...authored, ...patch } })
  }

  const toggle = (on: boolean) => {
    pushUndo()
    if (on) {
      updateWorldSettings({
        exposure: {
          referenceLuminance: DEFAULT_EXPOSURE_REFERENCE_LUMINANCE,
          minExposure: DEFAULT_EXPOSURE_MIN,
          maxExposure: DEFAULT_EXPOSURE_MAX,
        },
      })
    } else {
      updateWorldSettings({ exposure: false })
    }
  }

  const wakeUp = resolved.wakeUp
  const wakeEnabled = wakeUp !== null

  const toggleWakeUp = (on: boolean) => {
    pushUndo()
    update({
      wakeUp: on
        ? { from: DEFAULT_EXPOSURE_WAKE_UP_FROM, seconds: DEFAULT_EXPOSURE_WAKE_UP_SECONDS }
        : false,
    })
  }

  return (
    <div style={{ ...sectionStyle, marginTop: 12 }}>
      <div style={sectionTitleStyle}>Exposure</div>
      <p style={{ fontSize: 11, color: theme.text.muted, margin: '0 0 8px' }}>
        Meters the light that reaches the player (ambient, the sun while the sky above is open, and
        every point/spot light) and moves the renderer exposure toward it. Dark rooms are lifted,
        bright courts are stopped down; the change eases in, faster into light than into darkness.
      </p>
      <div style={{ ...sidebarRowStyle, marginBottom: 8 }}>
        <label
          htmlFor="exposure-enabled"
          style={{ ...sidebarLabelStyle, cursor: 'help' }}
          title="When off, the renderer stays on NoToneMapping and every frame looks exactly as before."
        >
          Enabled
        </label>
        <input
          id="exposure-enabled"
          type="checkbox"
          checked={enabled}
          onChange={(e) => toggle(e.target.checked)}
          style={{ cursor: 'pointer' }}
        />
      </div>
      {enabled && (
        <>
          <div style={sidebarRowStyle}>
            <label htmlFor="exposure-tone-mapping" style={sidebarLabelStyle}>
              Curve
            </label>
            <select
              id="exposure-tone-mapping"
              value={resolved.toneMapping}
              onChange={(e) => {
                pushUndo()
                update({ toneMapping: e.target.value as ExposureToneMapping })
              }}
              style={{ fontSize: 12, cursor: 'pointer' }}
            >
              {TONE_MAPPINGS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <NumberInput
            onBeforeCommit={pushUndo}
            id="exposure-reference"
            label="Reference light"
            labelTitle="Local light level that maps to exposure 1. Raise to sit brighter, lower to sit darker."
            value={resolved.referenceLuminance}
            onChange={(v) => update({ referenceLuminance: v })}
            min={0.01}
            step={0.1}
            defaultValue={DEFAULT_EXPOSURE_REFERENCE_LUMINANCE}
            logComponent="WorldPanel"
          />
          <NumberInput
            onBeforeCommit={pushUndo}
            id="exposure-min"
            label="Min exposure"
            labelTitle="Darkest allowed exposure, used in very bright places."
            value={resolved.minExposure}
            onChange={(v) => update({ minExposure: v })}
            min={0.01}
            step={0.05}
            defaultValue={DEFAULT_EXPOSURE_MIN}
            logComponent="WorldPanel"
          />
          <NumberInput
            onBeforeCommit={pushUndo}
            id="exposure-max"
            label="Max exposure"
            labelTitle="Brightest allowed exposure, used in dark rooms."
            value={resolved.maxExposure}
            onChange={(v) => update({ maxExposure: v })}
            min={0.01}
            step={0.05}
            defaultValue={DEFAULT_EXPOSURE_MAX}
            logComponent="WorldPanel"
          />
          <NumberInput
            onBeforeCommit={pushUndo}
            id="exposure-adapt"
            label="Adapt (brighter)"
            labelTitle="Seconds to adapt when the scene gets brighter."
            value={resolved.adaptSeconds}
            onChange={(v) => update({ adaptSeconds: v })}
            min={0.05}
            step={0.1}
            defaultValue={DEFAULT_EXPOSURE_ADAPT_SECONDS}
            logComponent="WorldPanel"
          />
          <NumberInput
            onBeforeCommit={pushUndo}
            id="exposure-adapt-dark"
            label="Adapt (darker)"
            labelTitle="Seconds to adapt when the scene gets darker; usually the slower one."
            value={resolved.adaptToDarkSeconds}
            onChange={(v) => update({ adaptToDarkSeconds: v })}
            min={0.05}
            step={0.1}
            defaultValue={DEFAULT_EXPOSURE_ADAPT_TO_DARK_SECONDS}
            logComponent="WorldPanel"
          />
          <NumberInput
            onBeforeCommit={pushUndo}
            id="exposure-cover"
            label="Cover probe"
            labelTitle="How far above the player a ceiling still counts as covered. A hit inside it hides the sun from the meter."
            value={resolved.coverDistance}
            onChange={(v) => update({ coverDistance: v })}
            min={0.5}
            step={1}
            defaultValue={DEFAULT_EXPOSURE_COVER_DISTANCE}
            logComponent="WorldPanel"
          />
          <div style={{ ...sidebarRowStyle, marginTop: 6 }}>
            <label
              htmlFor="exposure-wake-up"
              style={{ ...sidebarLabelStyle, cursor: 'help' }}
              title="Opens the world from a dark frame and eases to the metered exposure."
            >
              Wake-up
            </label>
            <input
              id="exposure-wake-up"
              type="checkbox"
              checked={wakeEnabled}
              onChange={(e) => toggleWakeUp(e.target.checked)}
              style={{ cursor: 'pointer' }}
            />
          </div>
          {wakeUp && (
            <>
              <NumberInput
                onBeforeCommit={pushUndo}
                id="exposure-wake-from"
                label="Wake-up from"
                labelTitle="Exposure written on the first frame."
                value={wakeUp.from}
                onChange={(v) => update({ wakeUp: { ...wakeUp, from: v } })}
                min={0}
                step={0.05}
                defaultValue={DEFAULT_EXPOSURE_WAKE_UP_FROM}
                logComponent="WorldPanel"
              />
              <NumberInput
                onBeforeCommit={pushUndo}
                id="exposure-wake-seconds"
                label="Wake-up time"
                labelTitle="Seconds until the metered exposure is reached."
                value={wakeUp.seconds}
                onChange={(v) => update({ wakeUp: { ...wakeUp, seconds: v } })}
                min={0.1}
                step={0.1}
                defaultValue={DEFAULT_EXPOSURE_WAKE_UP_SECONDS}
                logComponent="WorldPanel"
              />
            </>
          )}
        </>
      )}
    </div>
  )
}
