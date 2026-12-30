import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import Modal from '@/components/Modal'
import { usePointerDrag } from '@/hooks/usePointerDrag'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { resolveRearViewPaneRect } from '@/runtime/rearViewMirror'
import { clampDrawerPosition } from '@/components/workspace/floatingDrawerLayout'
import type { Entity, Vec3 } from '@/types/world'
import {
  fitMapScale, mapBounds, mapWorldBounds, mapFeaturesAtLivePositions, placeMapLabels, worldMapFeatures,
  worldMapLabels, type MapFeature, type MapLabel, type MapPose
} from '@/utils/worldMap'
import './GameWorldMap.css'

const FULL_W = 800, FULL_H = 480
const WIDTHS = { small: 190, medium: 256, large: 324 } as const
const COLORS = {
  road: { fill: '#a3a99f', stroke: '#c4c6b6' },
  water: { fill: '#287f9e', stroke: '#55abc0' },
  building: { fill: '#bd956c', stroke: '#e1be8f' },
  landmark: { fill: '#986eb6', stroke: '#c5a1df' },
}
type MapSize = keyof typeof WIDTHS
interface MapOptions { range: number; headingUp: boolean; labels: boolean; size: MapSize; world: boolean }
interface Point { x: number; y: number }
const DEFAULT_OPTIONS: MapOptions = { range: 90, headingUp: false, labels: true, size: 'medium', world: false }
const POSITION_KEY = 'gameHubMapPosition'
const OPTIONS_KEY = 'gameHubMapOptions'

function safeOptions(value: MapOptions): MapOptions {
  return {
    range: Number.isFinite(value?.range) ? Math.max(25, Math.min(300, value.range)) : 90,
    headingUp: value?.headingUp === true,
    world: value?.world === true,
    labels: value?.labels !== false,
    size: value?.size in WIDTHS ? value.size : 'medium',
  }
}

function headingDegrees(pose: MapPose | null): number {
  return pose ? Math.atan2(pose.forward[0], -pose.forward[2]) * 180 / Math.PI : 0
}

function tooltipLines(name: string): string[] {
  const lines: string[] = []
  for (const word of name.match(/.{1,24}(?:\s|$)|\S{1,24}/g) ?? []) {
    const text = word.trim()
    if (!text) continue
    const last = lines.length - 1
    if (last >= 0 && lines[last]!.length + text.length + 1 <= 24) lines[last] += ' ' + text
    else lines.push(text)
  }
  return lines
}

// In world view the map geometry stays fixed as the player marker moves.
const MapFeatureLayer = memo(function MapFeatureLayer({ features, cx, cz, scale, width, height, mapAngle }: {
  features: MapFeature[]; cx: number; cz: number; scale: number; width: number; height: number; mapAngle: number
}) {
  const rad = -mapAngle * Math.PI / 180
  const cos = Math.cos(rad), sin = Math.sin(rad)
  const featureOrder = ['water', 'road', 'building', 'landmark'] as const
  return <>{featureOrder.map(kind => <g key={kind}>
    {features.filter(f => f.kind === kind).map(f => {
      const dx = f.x - cx, dz = f.z - cz
      const x = width / 2 + (dx * cos - dz * sin) * scale
      const y = height / 2 + (dx * sin + dz * cos) * scale
      const w = f.width * scale, h = f.depth * scale
      const radius = Math.hypot(w, h) / 2
      if (x + radius < 0 || x - radius > width || y + radius < 0 || y - radius > height) return null
      const color = COLORS[f.kind]
      return <g key={f.id} transform={`translate(${x} ${y}) rotate(${f.angle - mapAngle})`}
        fill={color.fill} stroke={color.stroke} strokeWidth={f.kind === 'road' ? .45 : .8} opacity={f.kind === 'road' ? .91 : 1}>
        {f.round ? <ellipse rx={w / 2} ry={h / 2} /> :
          <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={Math.min(2, w / 4, h / 4)} />}
      </g>
    })}
  </g>)}</>
})

function MapDrawing({ features, labels, pose, center, scale, width, height, headingUp = false,
  showLabels = true, compact = false }: {
  features: MapFeature[]; labels: MapLabel[]; pose: MapPose | null; center: [number, number]
  scale: number; width: number; height: number; headingUp?: boolean; showLabels?: boolean; compact?: boolean
}) {
  const id = 'map-' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [hovered, setHovered] = useState<string | null>(null)
  const [pinned, setPinned] = useState<string | null>(null)
  const heading = headingDegrees(pose)
  const mapAngle = headingUp ? heading : 0
  const grid = compact ? 24 : 40
  const rad = -mapAngle * Math.PI / 180
  const cos = Math.cos(rad), sin = Math.sin(rad)
  const [cx, cz] = center
  const project = (x: number, z: number): [number, number] => {
    const dx = x - cx, dz = z - cz
    return [width / 2 + (dx * cos - dz * sin) * scale, height / 2 + (dx * sin + dz * cos) * scale]
  }
  // Rotate label anchors into the same map space, keeping the lettering upright.
  const projectedLabels = showLabels ? labels.map(label => {
    const [x, y] = project(label.x, label.z)
    return { ...label, x: cx + (x - width / 2) / scale, z: cz + (y - height / 2) / scale }
  }) : []
  const marker = pose ? project(pose.position[0], pose.position[2]) : null
  const markers = compact && showLabels ? labels.map(label => {
    const [x, y] = project(label.x, label.z)
    return { ...label, x, y }
  }).filter(label => label.x >= 0 && label.x <= width && label.y >= 0 && label.y <= height) : []
  const selected = markers.find(label => label.id === (hovered ?? pinned))
  const lines = selected ? tooltipLines(selected.name) : []
  const tipWidth = Math.min(width - 8, Math.max(40, ...lines.map(line => line.length * 7.3 + 12)))
  const tipHeight = lines.length * 16 + 8
  const tipX = selected ? Math.max(4, Math.min(width - tipWidth - 4, selected.x - tipWidth / 2)) : 0
  const tipY = selected ? (selected.y >= tipHeight + 10 ? selected.y - tipHeight - 8 : selected.y + 10) : 0
  return <svg viewBox={`0 0 ${width} ${height}`} role={compact ? 'group' : 'img'}
    aria-label={compact ? 'Live mini-map' : 'Top-down world map'} className="game-hub-map-drawing"
    onClick={() => setPinned(null)}>
    <defs>
      <radialGradient id={id + '-bg'}>
        <stop offset="0%" stopColor="#263c40" /><stop offset="100%" stopColor="#17272e" />
      </radialGradient>
      <pattern id={id + '-grid'} width={compact ? 24 : 40} height={compact ? 24 : 40}
        patternUnits="userSpaceOnUse" x={((width / 2 - cx * scale) % grid + grid) % grid}
        y={((height / 2 - cz * scale) % grid + grid) % grid}>
        <path d={compact ? 'M24 0H0V24' : 'M40 0H0V40'} fill="none" stroke="#68858a" strokeOpacity=".22" />
      </pattern>
      <clipPath id={id + '-clip'}><rect width={width} height={height} rx={compact ? 5 : 8} /></clipPath>
    </defs>
    <g clipPath={`url(#${id}-clip)`}>
      <rect width={width} height={height} fill={`url(#${id}-bg)`} />
      <rect width={width} height={height} fill={`url(#${id}-grid)`} />
      <MapFeatureLayer features={features} cx={cx} cz={cz} scale={scale} width={width} height={height} mapAngle={mapAngle} />
      {!compact && placeMapLabels(projectedLabels, cx, cz, scale, width, height).map(label => <g key={label.id}>
        {!compact && Math.abs(label.y - label.anchorY) > 20 &&
          <line x1={label.anchorX} y1={label.anchorY} x2={label.x} y2={label.y - 5} stroke="#91aaa9" />}
        <text x={label.x} y={label.y} textAnchor="middle" fontSize={compact ? 9 : 13}
          fontWeight="600" fill="#f3f5e5" stroke="#1b2b30" strokeWidth="3" paintOrder="stroke">{label.name}</text>
      </g>)}
      {markers.map(label => <g key={label.id} transform={`translate(${label.x} ${label.y})`}
        role="button" tabIndex={0} aria-label={label.name} className="game-hub-map-marker"
        onPointerDown={e => e.stopPropagation()}
        onMouseEnter={() => setHovered(label.id)} onMouseLeave={() => setHovered(null)}
        onFocus={() => setHovered(label.id)} onBlur={() => setHovered(null)}
        onClick={e => {
          e.stopPropagation()
          setHovered(null)
          setPinned(old => old === label.id ? null : label.id)
        }}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setHovered(null)
            setPinned(old => old === label.id ? null : label.id)
          } else if (e.key === 'Escape') { setHovered(null); setPinned(null) }
        }}>
        <circle r="9" fill="transparent" />
        {label.kind === 'landmark'
          ? <path d="M0 -6 L6 0 L0 6 L-6 0 Z" fill="#efc474" stroke="#382c19" strokeWidth="1.5" />
          : <path d="M-5 5 V-1 L0 -6 L5 -1 V5 Z" fill="#b9d8c6" stroke="#263c40" strokeWidth="1.5" />}
      </g>)}
      {marker && <g transform={`translate(${marker[0]} ${marker[1]}) rotate(${heading - mapAngle})`}>
        <circle r={compact ? 11 : 15} fill="#65e5e6" opacity=".23" />
        <path d={compact ? 'M0 -9 L6 7 L0 4 L-6 7 Z' : 'M0 -12 L8 9 L0 5 L-8 9 Z'}
          fill="#89f5ee" stroke="#12353e" strokeWidth="1.5" />
      </g>}
      <g transform={`translate(${width - (compact ? 14 : 25)} ${compact ? 17 : 30})`}
        fill="#d2e6df" textAnchor="middle">
        <text y={compact ? -3 : -7} fontSize={compact ? 9 : 15} fontWeight="700">N</text>
        <path transform={`rotate(${-mapAngle})`} d={compact ? 'M0 0 L4 8 L0 6 L-4 8 Z' : 'M0 -2 L6 10 L0 7 L-6 10 Z'} />
      </g>
      {selected && <g pointerEvents="none" role="tooltip" transform={`translate(${tipX} ${tipY})`}>
        <rect width={tipWidth} height={tipHeight} rx="4" fill="#10232b" stroke="#89a9a7" />
        <text x="6" y="16" fill="#f3f5e5" fontSize="14">
          {lines.map((line, i) => <tspan key={i} x="6" dy={i ? 16 : 0}>{line}</tspan>)}
        </text>
      </g>}
    </g>
  </svg>
}

export interface GameWorldMapProps {
  entities: Entity[]
  readPose: () => MapPose | null
  readEntityPosition?: (id: string) => Vec3 | null
  reserveTopRight?: boolean
}

export function GameWorldMap({ entities, readPose, readEntityPosition, reserveTopRight = false }: GameWorldMapProps) {
  const baseFeatures = useMemo(() => worldMapFeatures(entities), [entities])
  const labels = useMemo(() => worldMapLabels(entities), [entities])
  const [pose, setPose] = useState<MapPose | null>(() => readPose())
  const [liveFeatures, setLiveFeatures] = useState<MapFeature[]>(baseFeatures)
  const [storedOptions, setStoredOptions] = useLocalStorageState(OPTIONS_KEY, DEFAULT_OPTIONS)
  const options = safeOptions(storedOptions)
  const [storedPosition, setStoredPosition] = useLocalStorageState<Point | null>(POSITION_KEY, null)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [mobileExpanded, setMobileExpanded] = useState(false)
  const [open, setOpen] = useState(false)
  const [follow, setFollow] = useState(true)
  const [fullCenter, setFullCenter] = useState<[number, number]>([0, 0])
  const [scale, setScale] = useState(2)
  const panelRef = useRef<HTMLDivElement>(null)
  const [dimensions, setDimensions] = useState({ hostW: 0, hostH: 0, panelW: 0, panelH: 0 })
  const [dragPosition, setDragPosition] = useState<Point | null>(null)
  const dragStart = useRef<Point>({ x: 0, y: 0 })
  const lastDrag = useRef<Point | null>(null)
  const mapPanStart = useRef<{ center: [number, number]; scale: number; pixelWidth: number }>({
    center: [0, 0], scale: 1, pixelWidth: FULL_W,
  })
  const hasMoving = useMemo(() => baseFeatures.some(f => f.moving), [baseFeatures])

  useEffect(() => {
    const update = () => {
      setPose(readPose())
      setLiveFeatures(hasMoving && readEntityPosition
        ? mapFeaturesAtLivePositions(baseFeatures, readEntityPosition) : baseFeatures)
    }
    update()
    const timer = window.setInterval(update, 200)
    return () => window.clearInterval(timer)
  }, [readPose, readEntityPosition, baseFeatures, hasMoving])

  useEffect(() => {
    const panel = panelRef.current
    const host = panel?.parentElement
    if (!panel || !host) return
    const measure = () => {
      const hostRect = host.getBoundingClientRect()
      const panelRect = panel.getBoundingClientRect()
      setDimensions(old => {
        const next = { hostW: hostRect.width, hostH: hostRect.height, panelW: panelRect.width, panelH: panelRect.height }
        return Object.keys(next).every(key => next[key as keyof typeof next] === old[key as keyof typeof old]) ? old : next
      })
    }
    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(host)
    observer?.observe(panel)
    window.addEventListener('resize', measure)
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure) }
  }, [])

  const width = Math.min(WIDTHS[options.size], dimensions.hostW > 0 ? Math.max(1, dimensions.hostW - 24) : WIDTHS[options.size])
  const panelW = dimensions.panelW || width
  const panelH = dimensions.panelH || 36 + width * 164 / 256 + 29 + (optionsOpen ? 145 : 0)
  const mirror = resolveRearViewPaneRect(dimensions.hostW, dimensions.hostH)
  const defaultX = Math.max(0, dimensions.hostW - panelW - 12)
  const overlapsMirror = defaultX < mirror.x + mirror.width && defaultX + panelW > mirror.x && 12 < mirror.y + mirror.height
  const defaultPosition = { x: defaultX, y: Math.max(overlapsMirror ? mirror.y + mirror.height + 8 : 12, reserveTopRight ? 64 : 0) }
  const validStored = storedPosition && Number.isFinite(storedPosition.x) && Number.isFinite(storedPosition.y)
    ? storedPosition : null
  const clampPosition = (point: Point) => clampDrawerPosition(point,
    { width: panelW, height: panelH }, { width: dimensions.hostW, height: dimensions.hostH })
  const position = dimensions.hostW > 0 && dimensions.hostH > 0
    ? clampPosition(dragPosition ?? validStored ?? defaultPosition) : null

  const movePanel = usePointerDrag({
    onStart: () => {
      if (!position) return false
      dragStart.current = position
      lastDrag.current = position
    },
    onMove: ({ dx, dy }) => {
      const next = clampPosition({ x: dragStart.current.x + dx, y: dragStart.current.y + dy })
      lastDrag.current = next
      setDragPosition(next)
    },
    onEnd: ({ cancelled }) => {
      if (!cancelled && lastDrag.current) setStoredPosition(lastDrag.current)
      lastDrag.current = null
      setDragPosition(null)
    },
  })
  const documentBounds = useMemo(() => mapWorldBounds(baseFeatures, entities), [baseFeatures, entities])
  const bounds = useMemo(() => {
    const liveBounds = mapBounds(liveFeatures, pose?.position)
    return {
      minX: Math.min(documentBounds.minX, liveBounds.minX), maxX: Math.max(documentBounds.maxX, liveBounds.maxX),
      minZ: Math.min(documentBounds.minZ, liveBounds.minZ), maxZ: Math.max(documentBounds.maxZ, liveBounds.maxZ),
    }
  }, [documentBounds, liveFeatures, pose])
  const overviewCenter: [number, number] = [(bounds.minX + bounds.maxX) / 2, (bounds.minZ + bounds.maxZ) / 2]
  const playerCenter: [number, number] = pose ? [pose.position[0], pose.position[2]] : overviewCenter
  const currentFullCenter = follow ? playerCenter : fullCenter
  const fullScale = scale
  const panMap = usePointerDrag({
    onStart: e => {
      mapPanStart.current = {
        center: currentFullCenter, scale: fullScale, pixelWidth: e.currentTarget.getBoundingClientRect().width || FULL_W,
      }
      setFullCenter(currentFullCenter)
      setFollow(false)
    },
    onMove: ({ dx, dy }) => {
      const start = mapPanStart.current
      const factor = FULL_W / start.pixelWidth / start.scale
      setFullCenter([start.center[0] - dx * factor, start.center[1] - dy * factor])
    },
    onEnd: () => {},
  })
  const changeOptions = (patch: Partial<MapOptions>) => setStoredOptions(prev => ({ ...safeOptions(prev), ...patch }))
  const openFullMap = useCallback(() => { setFollow(true); setScale(2); setOpen(true) }, [])
  const closeFullMap = useCallback(() => setOpen(false), [])
  return <>
    <button type="button" className="game-hub-map-mobile-toggle"
      style={{ top: reserveTopRight ? 'max(64px, calc(env(safe-area-inset-top, 0px) + 56px))' : undefined }}
      aria-label="Show mini-map" aria-expanded={mobileExpanded} onClick={() => setMobileExpanded(true)}>
      Map
    </button>
    <div ref={panelRef} className={`game-hub-map${mobileExpanded ? '' : ' game-hub-map-mobile-collapsed'}`} style={{
      width, ...(position ? { left: position.x, top: position.y } : { right: 12, top: reserveTopRight ? 64 : 12 }),
      ...(reserveTopRight && !validStored && !dragPosition && !overlapsMirror ? {
        top: 'max(64px, calc(env(safe-area-inset-top, 0px) + 56px))',
      } : {}),
    }} onPointerDown={e => e.stopPropagation()}>
      <div className="game-hub-map-header">
        <div className="game-hub-map-handle" {...movePanel} role="button" tabIndex={0} aria-label="Move mini-map"
          onKeyDown={e => {
            const delta: Record<string, Point> = { ArrowLeft: { x: -10, y: 0 }, ArrowRight: { x: 10, y: 0 },
              ArrowUp: { x: 0, y: -10 }, ArrowDown: { x: 0, y: 10 } }
            if (!position || !delta[e.key]) return
            e.preventDefault()
            setStoredPosition(clampPosition({ x: position.x + delta[e.key].x, y: position.y + delta[e.key].y }))
          }}>
          <span className="game-hub-map-grip" aria-hidden="true">⠿</span><strong>Navigation</strong>
        </div>
        <button type="button" title="Map options" aria-label="Map options" aria-expanded={optionsOpen}
          onClick={() => setOptionsOpen(v => !v)}>⚙</button>
        <button type="button" title="Expand world map" aria-label="Expand world map" onClick={openFullMap}>⛶</button>
        <button type="button" className="game-hub-map-mobile-collapse" aria-label="Hide mini-map"
          onClick={() => { setMobileExpanded(false); setOptionsOpen(false) }}>×</button>
      </div>
      <MapDrawing features={liveFeatures} labels={labels} pose={pose} center={options.world ? overviewCenter : playerCenter}
        scale={options.world ? fitMapScale(bounds, 256, 164) : 256 / options.range} width={256} height={164} compact headingUp={!options.world && options.headingUp} showLabels={options.labels} />
      <div className="game-hub-map-footer">
        <span className="game-hub-map-live"><i />{pose?.source === 'player' ? 'Live' : pose ? 'Camera' : 'Overview'}</span>
        <div className="game-hub-map-zoom">
          <button type="button" aria-label="Zoom out mini-map" disabled={options.world} onClick={() => {
            const range = options.range * 1.25
            changeOptions(range > 300 ? { world: true } : { range })
          }}>−</button>
          <span>{options.world ? 'World' : `${Math.round(options.range)} m`}</span>
          <button type="button" aria-label="Zoom in mini-map" onClick={() => {
            if (options.world) {
              const worldRange = 256 / fitMapScale(bounds, 256, 164)
              changeOptions({ world: false, range: Math.max(25, Math.min(300, worldRange / 1.25)) })
            } else changeOptions({ range: Math.max(25, options.range / 1.25) })
          }}>+</button>
        </div>
      </div>
      {optionsOpen && <div className="game-hub-map-options">
        <label><input type="checkbox" checked={options.headingUp} onChange={e => changeOptions({ headingUp: e.target.checked })} /> Heading up</label>
        <label><input type="checkbox" checked={options.labels} onChange={e => changeOptions({ labels: e.target.checked })} /> Place markers</label>
        <label>Size <select value={options.size} onChange={e => changeOptions({ size: e.target.value as MapSize })}>
          <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option>
        </select></label>
        <button type="button" onClick={() => changeOptions(options.world
          ? { world: false, range: 90 } : { world: true })}>{options.world ? 'Local view' : 'World overview'}</button>
        <button type="button" onClick={() => setStoredPosition(null)}>Reset position</button>
      </div>}
    </div>
    <Modal isOpen={open} onClose={closeFullMap} title="Game Hub · World map" width={860}
      portalTarget={typeof document !== 'undefined' ? document.fullscreenElement ?? undefined : undefined}>
      <div className="game-hub-full-map">
        <div className="game-hub-full-map-controls">
          <button type="button" onClick={() => { setFollow(true); setScale(2) }}>My position</button>
          <button type="button" onClick={() => { setFollow(false); setFullCenter(overviewCenter); setScale(fitMapScale(bounds, FULL_W, FULL_H)) }}>World overview</button>
          <button type="button" aria-label="Zoom out world map" onClick={() => setScale(v => Math.max(.0001, v / 1.5))}>−</button>
          <button type="button" aria-label="Zoom in world map" onClick={() => setScale(v => Math.min(20, v * 1.5))}>+</button>
        </div>
        <div className="game-hub-full-map-pan" {...panMap}>
          <MapDrawing features={liveFeatures} labels={labels} pose={pose} center={currentFullCenter}
            scale={fullScale} width={FULL_W} height={FULL_H} />
        </div>
        <div className="game-hub-map-legend">
          {Object.entries(COLORS).map(([kind, color]) => <span key={kind}>
            <i style={{ background: color.fill }} />{kind[0]!.toUpperCase() + kind.slice(1)}
          </span>)}
          <span><i style={{ background: '#89f5ee' }} />{pose?.source === 'camera' ? 'Camera' : 'Player'}</span>
        </div>
        <p>{pose ? `${pose.source === 'player' ? 'Player' : 'Camera'} · X ${pose.position[0].toFixed(1)} · Y ${pose.position[1].toFixed(1)} · Z ${pose.position[2].toFixed(1)}` : 'Position unavailable'} · Drag to pan</p>
      </div>
    </Modal>
  </>
}
