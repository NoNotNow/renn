import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import Modal from '@/components/Modal'
import { theme } from '@/config/theme'
import type { Entity } from '@/types/world'
import { fitMapScale, mapBounds, placeMapLabels, worldMapFeatures, worldMapLabels, type MapPose } from '@/utils/worldMap'

const W = 800, H = 480
const colors = { road: '#89959f', water: '#408ab1', building: '#b89a70', landmark: '#ba86d2' }
const buttonStyle = {
  color: theme.text.primary, background: theme.bg.panel, border: `1px solid ${theme.border.default}`,
  borderRadius: 6, padding: '7px 12px', cursor: 'pointer',
}

export function GameWorldMap({ entities, readPose }: {
  entities: Entity[]
  readPose: () => MapPose | null
}) {
  const [open, setOpen] = useState(false)
  const [pose, setPose] = useState<MapPose | null>(null)
  const [follow, setFollow] = useState(true)
  const [center, setCenter] = useState<[number, number]>([0, 0])
  const [scale, setScale] = useState(2)
  const drag = useRef<{ x: number; y: number; cx: number; cz: number } | null>(null)
  const features = useMemo(() => worldMapFeatures(entities), [entities])
  const labels = useMemo(() => worldMapLabels(entities), [entities])
  const bounds = useMemo(() => mapBounds(features), [features])
  const close = useCallback(() => setOpen(false), [])

  useEffect(() => {
    if (!open) return
    const update = () => setPose(readPose())
    update()
    const timer = window.setInterval(update, 200)
    return () => window.clearInterval(timer)
  }, [open, readPose])

  const showMap = () => {
    const p = readPose()
    setPose(p)
    setCenter(p ? [p.position[0], p.position[2]] : [(bounds.minX + bounds.maxX) / 2, (bounds.minZ + bounds.maxZ) / 2])
    setScale(2)
    setFollow(true)
    setOpen(true)
  }
  const overview = () => {
    const b = mapBounds(features, pose?.position)
    setCenter([(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2])
    setScale(fitMapScale(b, W, H))
    setFollow(false)
  }
  const recenter = () => {
    if (pose) setCenter([pose.position[0], pose.position[2]])
    setFollow(true)
    setScale(2)
  }
  const [cx, cz] = follow && pose ? [pose.position[0], pose.position[2]] : center
  const px = (x: number) => W / 2 + (x - cx) * scale
  const pz = (z: number) => H / 2 + (z - cz) * scale
  const heading = pose ? Math.atan2(pose.forward[0], -pose.forward[2]) * 180 / Math.PI : 0
  const startDrag = (e: PointerEvent<SVGSVGElement>) => {
    drag.current = { x: e.clientX, y: e.clientY, cx, cz }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const moveDrag = (e: PointerEvent<SVGSVGElement>) => {
    if (!drag.current) return
    const ratio = W / Math.max(1, e.currentTarget.getBoundingClientRect().width) / scale
    const d = drag.current
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 3) return
    setFollow(false)
    setCenter([d.cx - (e.clientX - d.x) * ratio, d.cz - (e.clientY - d.y) * ratio])
  }
  const endDrag = () => { drag.current = null }
  return <>
    <button type="button" onClick={showMap} style={{
      ...buttonStyle, position: 'absolute', top: 62, right: 16, zIndex: 53,
      background: 'rgba(20, 28, 40, .9)', color: '#e5f3ff',
    }}>Game Hub · Map</button>
    <Modal isOpen={open} onClose={close} title="Game Hub · World map" width={860}
      portalTarget={document.fullscreenElement ?? undefined}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" style={buttonStyle} onClick={recenter}>My position</button>
          <button type="button" style={buttonStyle} onClick={overview}>World overview</button>
          <button type="button" style={buttonStyle} aria-label="Zoom in" onClick={() => setScale(s => Math.min(20, s * 1.5))}>+</button>
          <button type="button" style={buttonStyle} aria-label="Zoom out" onClick={() => setScale(s => Math.max(.02, s / 1.5))}>−</button>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Top-down world map"
          onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
          style={{ display: 'block', width: '100%', borderRadius: 8, touchAction: 'none', cursor: 'grab' }}>
          <defs>
            <pattern id="world-map-grid" width="40" height="40" patternUnits="userSpaceOnUse"
              x={((W / 2 - cx * scale) % 40 + 40) % 40} y={((H / 2 - cz * scale) % 40 + 40) % 40}>
              <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#30434a" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width={W} height={H} fill="#192c30" />
          <rect width={W} height={H} fill="url(#world-map-grid)" />
          {features.map(f => {
            const x = px(f.x), y = pz(f.z), w = f.width * scale, h = f.depth * scale
            const r = Math.hypot(w, h) / 2
            if (x + r < 0 || x - r > W || y + r < 0 || y - r > H) return null
            return <g key={f.id} transform={`translate(${x} ${y}) rotate(${f.angle})`} fill={colors[f.kind]}>
              {f.round ? <ellipse rx={w / 2} ry={h / 2} /> : <rect x={-w / 2} y={-h / 2} width={w} height={h} />}
            </g>
          })}
          {placeMapLabels(labels, cx, cz, scale, W, H).map(label => <g key={label.id}>
            {Math.abs(label.y - label.anchorY) > 20 &&
              <line x1={label.anchorX} y1={label.anchorY} x2={label.x} y2={label.y - 5}
                stroke="#91aaa9" strokeWidth="1" />}
            <text x={label.x} y={label.y} textAnchor="middle"
              fontSize="13" fontWeight="600" fill="#edf6f1" stroke="#192c30"
              strokeWidth="3" paintOrder="stroke">{label.name}</text>
          </g>)}
          {pose && <g transform={`translate(${px(pose.position[0])} ${pz(pose.position[2])}) rotate(${heading})`}>
            <circle r="13" fill="#63e6f4" opacity=".2" />
            <path d="M0 -12 L8 9 L0 5 L-8 9 Z" fill="#77f0ff" stroke="#10252e" strokeWidth="2" />
          </g>}
          <g transform="translate(765 34)" fill="#e0f6ff" textAnchor="middle">
            <text y="-10" fontSize="16" fontWeight="bold">N</text>
            <path d="M0 -5 L6 10 L0 7 L-6 10 Z" />
          </g>
        </svg>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 12, color: theme.text.primary }}>
          {Object.entries(colors).map(([kind, color]) => <span key={kind}>
            <span style={{ display: 'inline-block', width: 10, height: 10, background: color, marginRight: 5 }} />
            {kind[0]!.toUpperCase() + kind.slice(1)}
          </span>)}
          <span style={{ color: '#77f0ff' }}>▲ {pose?.source === 'camera' ? 'Camera' : 'Player'}</span>
        </div>
        <div style={{ fontSize: 13, color: theme.text.primary, fontVariantNumeric: 'tabular-nums' }}>
          {pose ? `${pose.source === 'player' ? 'Player' : 'Camera'} · X ${pose.position[0].toFixed(1)} · Y ${pose.position[1].toFixed(1)} · Z ${pose.position[2].toFixed(1)}` : 'Position unavailable'}
          <span style={{ marginLeft: 12 }}>Drag to pan</span>
        </div>
      </div>
    </Modal>
  </>
}
