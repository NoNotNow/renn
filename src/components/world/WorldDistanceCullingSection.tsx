import type { RennWorld, DistanceCullingSettings } from '@/types/world'
import {
  DEFAULT_DISTANCE_CULLING,
  DEFAULT_HYSTERESIS_FRACTION,
  DEFAULT_MIN_SCREEN_PIXELS,
} from '@/types/world'
import NumberInput from '../form/NumberInput'
import { sidebarRowStyle, sidebarLabelStyle, sectionStyle, sectionTitleStyle } from '../sharedStyles'
import { theme } from '@/config/theme'
import type { WorldPanelEdits } from './useWorldPanelEdits'

export interface WorldDistanceCullingSectionProps {
  world: RennWorld
  edits: WorldPanelEdits
}

/**
 * The panel authors the pixel rule; `minSizeDistanceRatio` is only carried along because
 * `world-schema.json` still lists it as required. The resolver ignores it whenever
 * `minScreenPixels` is stated, so writing it cannot bring back the legacy ~20 px cut-off
 * unless a world states the ratio *and* omits the pixels (see `resolveDistanceCullingSettings`).
 */

export default function WorldDistanceCullingSection({
  world,
  edits,
}: WorldDistanceCullingSectionProps) {
  const { pushUndo, updateWorldSettings } = edits

  const cullingRaw = world.world.distanceCulling
  /** Omitted or object = on; `false` = user disabled. */
  const cullingEnabled = cullingRaw !== false
  const cullingValues: DistanceCullingSettings =
    typeof cullingRaw === 'object' && cullingRaw !== null ? cullingRaw : DEFAULT_DISTANCE_CULLING

  /** Effective pixel controls: engine defaults when the world does not state them. */
  const minScreenPixels = cullingValues.minScreenPixels ?? DEFAULT_MIN_SCREEN_PIXELS
  const hysteresisFraction = cullingValues.hysteresisFraction ?? DEFAULT_HYSTERESIS_FRACTION

  const toggleCulling = (enabled: boolean) => {
    pushUndo()
    if (enabled) {
      updateWorldSettings({
        distanceCulling: {
          maxDistance: DEFAULT_DISTANCE_CULLING.maxDistance,
          minScreenPixels: DEFAULT_MIN_SCREEN_PIXELS,
          hysteresisFraction: DEFAULT_HYSTERESIS_FRACTION,
        },
      })
    } else {
      updateWorldSettings({ distanceCulling: false })
    }
  }

  const updateCulling = (patch: Partial<DistanceCullingSettings>) => {
    updateWorldSettings({
      distanceCulling: {
        ...cullingValues,
        ...patch,
      },
    })
  }

  return (
    <div style={{ ...sectionStyle, marginTop: 12 }}>
      <div style={sectionTitleStyle}>Distance Culling</div>
      <p style={{ fontSize: 11, color: theme.text.muted, margin: '0 0 8px' }}>
        Objects are hidden when they are farther than Max distance <strong>or</strong> when their
        projected screen size falls below Min screen size: the bounding sphere is projected in CSS
        pixels for every camera drawing the object, and it is only culled when all of them show it
        smaller than that. Flicker hysteresis widens the threshold for objects that are already
        hidden so they cannot pop in and out at the boundary. A world that states a legacy
        size/distance ratio still maps to an equivalent pixel threshold.
      </p>
      <div style={{ ...sidebarRowStyle, marginBottom: 8 }}>
        <label
          htmlFor="culling-enabled"
          style={{ ...sidebarLabelStyle, cursor: 'help' }}
          title="When off, no distance-based hiding. When on, objects beyond max distance or smaller than the screen-size threshold can be culled."
        >
          Enabled
        </label>
        <input
          id="culling-enabled"
          type="checkbox"
          checked={cullingEnabled}
          onChange={(e) => toggleCulling(e.target.checked)}
          style={{ cursor: 'pointer' }}
        />
      </div>
      {cullingEnabled && (
        <>
          <NumberInput
            onBeforeCommit={pushUndo}
            id="culling-max-distance"
            label="Max distance"
            labelTitle="Hard cap: objects whose nearest point is farther than this from the camera (world units) are hidden."
            value={cullingValues.maxDistance}
            onChange={(v) => updateCulling({ maxDistance: v })}
            min={1}
            step={5}
            defaultValue={DEFAULT_DISTANCE_CULLING.maxDistance}
            logComponent="WorldPanel"
          />
          <NumberInput
            onBeforeCommit={pushUndo}
            id="culling-min-screen-pixels"
            label="Min screen size (px)"
            labelTitle="Size rule: the object's bounding sphere must project to at least this many CSS pixels on at least one active camera, otherwise it is hidden. 0 disables the size rule and leaves only Max distance."
            value={minScreenPixels}
            onChange={(v) => updateCulling({ minScreenPixels: v })}
            min={0}
            step={0.5}
            defaultValue={DEFAULT_MIN_SCREEN_PIXELS}
            logComponent="WorldPanel"
          />
          <NumberInput
            onBeforeCommit={pushUndo}
            id="culling-hysteresis-fraction"
            label="Flicker hysteresis"
            labelTitle="Hysteresis band as a fraction of the pixel threshold (0–1). Hidden objects stay hidden until they grow past the threshold plus this band, visible ones until they shrink below it. 0 disables hysteresis."
            value={hysteresisFraction}
            onChange={(v) => updateCulling({ hysteresisFraction: v, minScreenPixels })}
            min={0}
            max={1}
            step={0.05}
            defaultValue={DEFAULT_HYSTERESIS_FRACTION}
            logComponent="WorldPanel"
          />
          <div style={{ ...sidebarRowStyle, marginBottom: 8, alignItems: 'flex-start' }}>
            <label
              htmlFor="culling-sleep"
              style={{ ...sidebarLabelStyle, cursor: 'help' }}
              title="When culled, optionally freeze physics and skip transformers/scripts until the object is visible again (saves CPU)."
            >
              Sleep culled
            </label>
            <div style={{ flex: 1 }}>
              <input
                id="culling-sleep"
                type="checkbox"
                checked={cullingValues.sleepCulled === true}
                onChange={(e) => {
                  pushUndo()
                  updateCulling({ sleepCulled: e.target.checked })
                }}
                style={{ cursor: 'pointer' }}
              />
              <p style={{ fontSize: 10, color: theme.text.dim, margin: '4px 0 0' }}>
                Freeze physics for culled objects and skip their transformers and scripts until visible again.
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
