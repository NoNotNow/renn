import type { PointLightConfig, RennWorld, SpotLightConfig, Vec3 } from '@/types/world'
import { DEFAULT_POINT_LIGHT, DEFAULT_SPOT_LIGHT } from '@/types/world'
import { colorToHex, hexToColor } from '@/utils/colorUtils'
import NumberInput from '../form/NumberInput'
import { sidebarRowStyle, sidebarLabelStyle } from '../sharedStyles'

interface Props {
  world: RennWorld
  onWorldChange: (world: RennWorld) => void
  type: 'all' | 'entities' | 'point' | 'spot'
  query: string
  hidden: boolean
}

/** World-space lights live in world settings and have no entity physics body. */
export default function WorldLightList({ world, onWorldChange, type, query, hidden }: Props) {
  if (hidden || type === 'entities') return null
  const rows = [
    ...(world.world.pointLights ?? []).map((light, index) => ({ light, index, kind: 'point' as const })),
    ...(world.world.spotLights ?? []).map((light, index) => ({ light, index, kind: 'spot' as const })),
  ].filter(({ kind, index }) => (type === 'all' || type === kind) &&
    `${kind} light ${index + 1}`.includes(query.trim().toLowerCase()))
  if (!rows.length) return null

  function update(kind: 'point' | 'spot', index: number, patch: Partial<SpotLightConfig>) {
    const key = kind === 'point' ? 'pointLights' : 'spotLights'
    const lights = [...(world.world[key] ?? [])]
    lights[index] = { ...lights[index], ...patch }
    onWorldChange({ ...world, world: { ...world.world, [key]: lights } })
  }

  return (
    <div aria-label="World lights" style={{ maxHeight: '35vh', overflowY: 'auto', flexShrink: 0 }}>
      {rows.map(({ light, index, kind }) => {
        const id = `world-${kind}-light-${index}`
        const spot = light as SpotLightConfig
        const patch = (value: Partial<SpotLightConfig>) => update(kind, index, value)
        const vectorFields = (label: string, value: Vec3, commit: (next: Vec3) => void) =>
          <div>
            <div style={sidebarLabelStyle}>{label}</div>
            {(['X', 'Y', 'Z'] as const).map((axis, i) =>
              <NumberInput key={axis} id={`${id}-${label}-${axis}`} label={axis} value={value[i]}
                onChange={n => { const next = [...value] as Vec3; next[i] = n; commit(next) }} />)}
          </div>
        const target = spot.target ?? [light.position[0], light.position[1] - 1, light.position[2]] as Vec3
        const number = (label: keyof PointLightConfig | 'angle' | 'penumbra', value: number, max?: number) =>
          <NumberInput id={`${id}-${label}`} label={label} value={value} min={0} max={max}
            onChange={n => patch({ [label]: n })} />
        return (
          <details key={id} style={{ padding: '4px 0' }}>
            <summary style={{ cursor: 'pointer' }}>{kind === 'point' ? 'Point' : 'Spot'} light {index + 1}</summary>
            {vectorFields('Position', light.position, position => patch({ position }))}
            {kind === 'spot' && vectorFields('Target', target, next => patch({ target: next }))}
            <div style={sidebarRowStyle}>
              <label htmlFor={`${id}-color`} style={sidebarLabelStyle}>Color</label>
              <input id={`${id}-color`} type="color" value={colorToHex((light.color ?? DEFAULT_POINT_LIGHT.color).slice(0, 3) as Vec3)}
                onChange={event => patch({ color: hexToColor(event.target.value) })} />
            </div>
            {number('intensity', light.intensity ?? DEFAULT_POINT_LIGHT.intensity)}
            {number('distance', light.distance ?? DEFAULT_POINT_LIGHT.distance)}
            {number('decay', light.decay ?? DEFAULT_POINT_LIGHT.decay)}
            {kind === 'spot' && <>
              {number('angle', spot.angle ?? DEFAULT_SPOT_LIGHT.angle, Math.PI / 2)}
              {number('penumbra', spot.penumbra ?? DEFAULT_SPOT_LIGHT.penumbra, 1)}
            </>}
          </details>
        )
      })}
    </div>
  )
}
