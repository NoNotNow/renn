/**
 * Slim indeterminate progress strip (shared by SplashScreen and SceneView bootstrap overlay).
 */
export default function IndeterminateLoadingBar({
  value,
  label = 'Loading progress',
  width = 240,
  height = 4,
}: { value?: number; label?: string; width?: number | string; height?: number }) {
  const fraction = value === undefined ? undefined : Math.max(0, Math.min(1, value))
  return (
    <>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={fraction === undefined ? undefined : Math.round(fraction * 100)}
        style={{
          width,
          height,
          background: '#2f3545',
          borderRadius: 2,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            height: '100%',
            width: fraction === undefined ? '40%' : `${fraction * 100}%`,
            background: '#8ab4ff',
            borderRadius: 2,
            animation: fraction === undefined ? 'indeterminateBarSlide 1.2s ease-in-out infinite' : undefined,
          }}
        />
      </div>
      <style>{`
        @keyframes indeterminateBarSlide {
          0% { transform: translateX(-100%); }
          50% { transform: translateX(350%); }
          100% { transform: translateX(-100%); }
        }
      `}</style>
    </>
  )
}
