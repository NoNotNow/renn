import type { CSSProperties, RefObject } from 'react'
import { memo, useEffect, useId, useRef, useState } from 'react'
import type { RawDriveTouchState } from '@/types/transformer'
import { useTouchDriveStrip } from '@/input/touchDriveInput'
import {
  REAR_VIEW_BEZEL_PX,
  type RearViewPaneRect,
  resolveRearViewPaneRect,
} from '@/runtime/rearViewMirror'

import { DEFAULT_HUD_VISIBILITY, type HudVisibility } from '@/runtime/hudVisibility'

import steeringWheelImg from '@/assets/game-hud-steering-wheel.png'

export interface GameHudProps {
  visibility?: HudVisibility
  score: number
  damage: number
  /** Signed forward speed (m/s) along entity forward; from camera target + physics. */
  speedMs: number
  /** Car2 wheel angle −1…1; visual rotation scales this. */
  wheelAngle: number
  /** When set, dragging the wheel strip writes analog touch axes into it. */
  touchDriveRef?: RefObject<RawDriveTouchState>
}

const cardBase: CSSProperties = {
  position: 'relative',
  minWidth: 112,
  padding: '10px 14px 12px',
  borderRadius: 10,
  backdropFilter: 'blur(14px)',
  WebkitBackdropFilter: 'blur(14px)',
  boxShadow: '0 4px 24px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.06)',
}

const labelStyle: CSSProperties = {
  fontFamily: '"Orbitron", system-ui, sans-serif',
  fontSize: 9,
  letterSpacing: '0.22em',
  fontWeight: 600,
  marginBottom: 4,
  opacity: 0.92,
}

const valueStyle: CSSProperties = {
  fontFamily: '"Orbitron", system-ui, sans-serif',
  fontSize: 28,
  fontWeight: 700,
  lineHeight: 1,
  fontVariantNumeric: 'tabular-nums',
}

const MAX_KMH = 180
const STEER_VIS_DEG = 118

/** Fractions of scene (canvas) width — tach bottom-left; wheel bottom-center, larger. */
const TACH_WIDTH_FRAC = 0.15
const WHEEL_WIDTH_FRAC = 0.35
/** Bottom fraction of wheel image cropped (only top 1 − this is visible). */
const WHEEL_CLIP_BOTTOM_FRAC = 0.4
/** PNG intrinsic ratio (game-hud-steering-wheel.png); visible strip height = ratio_h × (1 − clip). */
const WHEEL_IMG_W = 156
const WHEEL_IMG_H = 112

const tachChromeBezel: CSSProperties = {
  width: '100%',
  aspectRatio: '1',
  borderRadius: '50%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  /** ~50% transparent metallic fill so the scene shows through slightly. */
  background:
    'radial-gradient(130% 108% at 50% 18%, rgba(74, 84, 104, 0.5) 0%, rgba(42, 49, 64, 0.5) 28%, rgba(24, 29, 40, 0.5) 58%, rgba(5, 7, 12, 0.5) 100%)',
  boxShadow: `
    0 0 0 1px rgba(255, 255, 255, 0.42),
    0 0 0 2px rgba(70, 76, 90, 0.98),
    0 0 0 3px rgba(160, 168, 188, 0.32),
    0 0 0 5px rgba(18, 20, 28, 0.95),
    0 0 0 7px rgba(90, 96, 112, 0.2),
    inset 0 2px 4px rgba(255, 255, 255, 0.26),
    inset 0 -8px 18px rgba(0, 0, 0, 0.78),
    0 12px 32px rgba(0, 0, 0, 0.55)
  `,
  padding: 'clamp(2px, 1.8%, 8px)',
  boxSizing: 'border-box',
}

/**
 * Upper semicircle (classic tach): center on chord, arc bulges upward.
 * u=0 → left end, u=1 → right end, u=0.5 → top (12 o’clock).
 */
const TACH_CX = 100
const TACH_CY = 84
const TACH_R = 72
const TACH_R_TICKS = 66
const TACH_R_NEEDLE = 58

/** Radians on upper arc: π (left) → 2π (right), passing through 3π/2 (top). */
function tachAngleRadForU(u: number): number {
  const clamped = Math.min(1, Math.max(0, u))
  return Math.PI * (1 + clamped)
}

/** Longer ticks toward the top of the dial (u≈0.5); sin peaks at apex. */
function tickInset(u: number, longMajor: boolean): number {
  const apex = Math.sin(u * Math.PI)
  const base = longMajor ? 9 : 6
  const apexExtra = longMajor ? 14 : 9
  return base + apex * apexExtra
}

function SpeedTachSvg({ speedMs }: { speedMs: number }) {
  const uid = useId().replace(/:/g, '_')
  const speedKmh = Math.min(MAX_KMH, Math.abs(speedMs) * 3.6)
  const t = MAX_KMH > 0 ? Math.min(1, speedKmh / MAX_KMH) : 0
  const tachAngleRad = tachAngleRadForU(t)
  /** Default needle along -Y; rotate so it aligns with (cos/sin of tachAngleRad) from center. */
  const needleRotateDeg = (tachAngleRad * 180) / Math.PI + 90

  const majorTicks: number[] = []
  for (let v = 0; v <= MAX_KMH; v += 20) majorTicks.push(v)

  return (
    <svg
      viewBox="0 0 200 118"
      aria-hidden
      preserveAspectRatio="xMidYMid meet"
      style={{ display: 'block', width: '100%', height: 'auto', maxHeight: '100%' }}
    >
      <defs>
        <linearGradient id={`${uid}-tachArc`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="rgba(90, 200, 255, 0.45)" />
          <stop offset="100%" stopColor="rgba(40, 120, 220, 0.25)" />
        </linearGradient>
        <linearGradient id={`${uid}-needle`} x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stopColor="#ff4d6a" />
          <stop offset="55%" stopColor="#ffb38a" />
          <stop offset="100%" stopColor="#fff5e6" />
        </linearGradient>
        <filter id={`${uid}-needleGlow`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="1.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <path
        d={`M ${TACH_CX - TACH_R} ${TACH_CY} A ${TACH_R} ${TACH_R} 0 0 0 ${TACH_CX + TACH_R} ${TACH_CY}`}
        fill="none"
        stroke={`url(#${uid}-tachArc)`}
        strokeWidth={5}
        strokeLinecap="round"
      />
      {majorTicks.map((v) => {
        const u = v / MAX_KMH
        const angle = tachAngleRadForU(u)
        const longMajor = v % 40 === 0
        const inset = tickInset(u, longMajor)
        const cos = Math.cos(angle)
        const sin = Math.sin(angle)
        const p0 = {
          x: TACH_CX + TACH_R_TICKS * cos,
          y: TACH_CY + TACH_R_TICKS * sin,
        }
        const p1 = {
          x: TACH_CX + (TACH_R_TICKS - inset) * cos,
          y: TACH_CY + (TACH_R_TICKS - inset) * sin,
        }
        return (
          <line
            key={v}
            x1={p0.x}
            y1={p0.y}
            x2={p1.x}
            y2={p1.y}
            stroke={longMajor ? 'rgba(200, 230, 255, 0.85)' : 'rgba(160, 190, 220, 0.45)'}
            strokeWidth={longMajor ? 2 : 1}
            strokeLinecap="round"
          />
        )
      })}
      {[10, 30, 50, 70, 90, 110, 130, 150, 170].map((v) => {
        const u = v / MAX_KMH
        const angle = tachAngleRadForU(u)
        const inset = tickInset(u, false)
        const cos = Math.cos(angle)
        const sin = Math.sin(angle)
        const p0 = {
          x: TACH_CX + TACH_R_TICKS * cos,
          y: TACH_CY + TACH_R_TICKS * sin,
        }
        const p1 = {
          x: TACH_CX + (TACH_R_TICKS - inset) * cos,
          y: TACH_CY + (TACH_R_TICKS - inset) * sin,
        }
        return (
          <line
            key={`m-${v}`}
            x1={p0.x}
            y1={p0.y}
            x2={p1.x}
            y2={p1.y}
            stroke="rgba(140, 170, 200, 0.35)"
            strokeWidth={1}
            strokeLinecap="round"
          />
        )
      })}
      <g
        className="rennTachNeedle"
        style={{
          transform: `rotate(${needleRotateDeg}deg)`,
          transformOrigin: `${TACH_CX}px ${TACH_CY}px`,
        }}
        filter={`url(#${uid}-needleGlow)`}
      >
        <polygon
          points={`${TACH_CX},${TACH_CY - 4} ${TACH_CX + 3},${TACH_CY + 2} ${TACH_CX},${TACH_CY - TACH_R_NEEDLE} ${TACH_CX - 3},${TACH_CY + 2}`}
          fill={`url(#${uid}-needle)`}
        />
        <circle
          cx={TACH_CX}
          cy={TACH_CY}
          r={5}
          fill="#1a1e28"
          stroke="rgba(255,255,255,0.25)"
          strokeWidth={1}
        />
      </g>
      <text
        x={TACH_CX}
        y={106}
        textAnchor="middle"
        fill="rgba(180, 210, 235, 0.9)"
        style={{ fontFamily: '"Orbitron", system-ui, sans-serif', fontSize: 11, fontWeight: 700 }}
      >
        {Math.round(speedKmh)}
        <tspan fill="rgba(140, 170, 200, 0.75)" fontSize={8} fontWeight={600}>
          {' '}
          KM/H
        </tspan>
      </text>
      <text
        x={TACH_CX}
        y={10}
        textAnchor="middle"
        fill="rgba(140, 215, 255, 0.82)"
        style={{
          fontFamily: '"Orbitron", system-ui, sans-serif',
          fontSize: 10,
          letterSpacing: '0.32em',
          fontWeight: 700,
        }}
      >
        SPEED
      </text>
    </svg>
  )
}

function SteeringWheelHud({ wheelAngle }: { wheelAngle: number }) {
  const rotDeg = -wheelAngle * STEER_VIS_DEG
  return (
    <div
      style={{
        width: '100%',
        position: 'relative',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
      }}
      aria-hidden
    >
      <img
        src={steeringWheelImg}
        alt=""
        draggable={false}
        style={{
          display: 'block',
          pointerEvents: 'none',
          WebkitTouchCallout: 'none',
          width: '100%',
          height: 'auto',
          maxWidth: '100%',
          aspectRatio: '156 / 112',
          objectFit: 'contain',
          transform: `rotate(${rotDeg}deg)`,
          transformOrigin: '50% 50%',
        }}
      />
    </div>
  )
}

const EMPTY_PANE: RearViewPaneRect = { x: 0, y: 0, width: 0, height: 0 }
const MIRROR_RADIUS_PX = 12

/**
 * Chrome around the rear-view pane. The pane itself is *not* DOM — `runSceneFrame` renders a second
 * WebGL pass into exactly this rectangle (`resolveRearViewPaneRect`), so the frame only draws the glass
 * tint and the bezel on top of the canvas.
 */
function RearViewMirrorFrame() {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [pane, setPane] = useState<RearViewPaneRect>(EMPTY_PANE)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const measure = (): void => {
      const next = resolveRearViewPaneRect(host.clientWidth, host.clientHeight)
      setPane((prev) =>
        prev.x === next.x && prev.y === next.y && prev.width === next.width && prev.height === next.height
          ? prev
          : next,
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  const bezel = REAR_VIEW_BEZEL_PX
  return (
    <div
      ref={hostRef}
      aria-hidden
      style={{ position: 'absolute', inset: 0, zIndex: 52, pointerEvents: 'none' }}
    >
      {pane.width > 0 ? (
        <div
          style={{
            position: 'absolute',
            left: pane.x - bezel,
            top: pane.y - bezel,
            width: pane.width + bezel * 2,
            height: pane.height + bezel * 2,
            boxSizing: 'border-box',
            borderRadius: MIRROR_RADIUS_PX,
            /* Border only — any background here would paint over the rendered pane (content box). */
            border: `${bezel}px solid rgba(206, 214, 230, 0.92)`,
            boxShadow: `
              0 0 0 1px rgba(255, 255, 255, 0.28),
              0 0 0 2px rgba(14, 17, 24, 0.8),
              0 10px 26px rgba(0, 0, 0, 0.5)
            `,
            overflow: 'hidden',
          }}
        >
          {/* Barely-there glass sheen: the pane must stay as bright as the main view. */}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: MIRROR_RADIUS_PX - bezel,
              background:
                'linear-gradient(180deg, rgba(255, 255, 255, 0.05) 0%, rgba(255, 255, 255, 0) 45%, rgba(0, 0, 0, 0.06) 100%)',
              boxShadow: 'inset 0 0 10px rgba(0, 0, 0, 0.16)',
            }}
          />
        </div>
      ) : null}
    </div>
  )
}

/**
 * Play-mode overlay: score (green), damage (red); tach bottom-left, wheel bottom-center (lower 40% clipped),
 * rear-view mirror top-center.
 */
function SteeringWheelStrip({ wheelAngle, touchDriveRef }: Pick<GameHudProps, 'wheelAngle' | 'touchDriveRef'>) {
  const wheelStripRef = useRef<HTMLDivElement | null>(null)
  useTouchDriveStrip(wheelStripRef, touchDriveRef)
  return (
    <div
      ref={wheelStripRef}
      aria-hidden
      onContextMenu={(event) => event.preventDefault()}
      style={{
        position: 'absolute',
        left: '50%',
        bottom: 0,
        width: `${WHEEL_WIDTH_FRAC * 100}cqw`,
        height: `calc(${WHEEL_WIDTH_FRAC * 100}cqw * ${WHEEL_IMG_H} / ${WHEEL_IMG_W} * ${1 - WHEEL_CLIP_BOTTOM_FRAC})`,
        minWidth: 0,
        transform: 'translateX(-50%)',
        overflow: 'hidden',
        pointerEvents: 'auto',
        touchAction: 'none',
        WebkitTouchCallout: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        filter: 'drop-shadow(0 10px 18px rgba(0,0,0,0.35))',
      }}
    >
      <SteeringWheelHud wheelAngle={wheelAngle} />
    </div>
  )
}

export const GameHud = memo(function GameHud({ score, damage, speedMs, wheelAngle, touchDriveRef, visibility = DEFAULT_HUD_VISIBILITY }: GameHudProps) {
  return (
    <>
      <style>
        {`
          /* opacity + transform — avoid animating filter (expensive repaint / compositor). */
          @keyframes rennHudPulseScore {
            0%, 100% { opacity: 0.92; transform: scale(1); }
            50% { opacity: 1; transform: scale(1.03); }
          }
          @keyframes rennHudPulseDamage {
            0%, 100% { opacity: 0.92; transform: scale(1); }
            50% { opacity: 1; transform: scale(1.03); }
          }
          .rennTachBezel {
            position: relative;
          }
          .rennTachBezel::after {
            content: '';
            position: absolute;
            inset: clamp(2px, 2.5%, 10px);
            border-radius: 50%;
            pointer-events: none;
            box-shadow:
              inset 0 0 0 1px rgba(255, 255, 255, 0.06),
              inset 0 10px 24px rgba(255, 255, 255, 0.04);
          }
          .rennTachNeedle {
            transition: transform 300ms;
            transform-box: view-box;
          }
        `}
      </style>
      {visibility.rearViewMirror && <RearViewMirrorFrame />}
      {(visibility.score || visibility.damage) && <div
        role="status"
        aria-label="Game status"
        style={{
          position: 'absolute',
          top: 14,
          left: 14,
          zIndex: 52,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          pointerEvents: 'none',
        }}
      >
        {visibility.score && <div
          style={{
            ...cardBase,
            border: '1px solid rgba(72, 220, 130, 0.45)',
            backgroundImage: `
              repeating-linear-gradient(-18deg, transparent, transparent 2px, rgba(72, 220, 130, 0.04) 2px, rgba(72, 220, 130, 0.04) 4px),
              linear-gradient(145deg, rgba(8, 22, 14, 0.82) 0%, rgba(6, 14, 10, 0.88) 100%)
            `,
          }}
        >
          <div style={{ ...labelStyle, color: 'rgba(160, 240, 190, 0.85)' }}>SCORE</div>
          <div
            style={{
              ...valueStyle,
              color: '#b8ffc8',
              textShadow: '0 0 20px rgba(80, 255, 140, 0.45), 0 0 40px rgba(60, 200, 100, 0.2)',
              transformOrigin: 'center center',
              animation: 'rennHudPulseScore 3.2s ease-in-out infinite',
            }}
          >
            {score}
          </div>
        </div>}
        {visibility.damage && <div
          style={{
            ...cardBase,
            border: '1px solid rgba(255, 90, 110, 0.5)',
            backgroundImage: `
              repeating-linear-gradient(12deg, transparent, transparent 2px, rgba(255, 90, 110, 0.05) 2px, rgba(255, 90, 110, 0.05) 4px),
              linear-gradient(145deg, rgba(22, 8, 10, 0.82) 0%, rgba(14, 6, 8, 0.88) 100%)
            `,
          }}
        >
          <div style={{ ...labelStyle, color: 'rgba(255, 180, 188, 0.88)' }}>DAMAGE</div>
          <div
            style={{
              ...valueStyle,
              color: '#ffb0b8',
              textShadow: '0 0 18px rgba(255, 80, 100, 0.5), 0 0 36px rgba(200, 40, 60, 0.2)',
              transformOrigin: 'center center',
              animation: 'rennHudPulseDamage 2.8s ease-in-out infinite',
            }}
          >
            {damage}
          </div>
        </div>}
      </div>}

      {(visibility.speedometer || visibility.steeringWheel) && <div
        role="group"
        aria-label="Speed and steering"
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          zIndex: 52,
          containerType: 'inline-size',
        }}
      >
        {visibility.speedometer && <div
          aria-hidden
          style={{
            position: 'absolute',
            left: 'max(12px, 1.5%)',
            bottom: 22,
            width: `${TACH_WIDTH_FRAC * 100}%`,
            minWidth: 0,
            filter: 'drop-shadow(0 3px 10px rgba(0,0,0,0.4))',
          }}
        >
          <div
            className="rennTachBezel"
            style={{
              ...tachChromeBezel,
              paddingTop: 'clamp(3px, 2.5%, 8px)',
              paddingBottom: 'clamp(4px, 3.5%, 10px)',
            }}
          >
            <div style={{ width: '100%', marginTop: 2 }}>
              <SpeedTachSvg speedMs={speedMs} />
            </div>
          </div>
        </div>}
        {visibility.steeringWheel && <SteeringWheelStrip wheelAngle={wheelAngle} touchDriveRef={touchDriveRef} />}
      </div>}
    </>
  )
})
GameHud.displayName = 'GameHud'
