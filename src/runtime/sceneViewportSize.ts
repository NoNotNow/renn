import type { PerspectiveCamera } from 'three'

type ViewportContainer = Pick<HTMLElement, 'clientWidth' | 'clientHeight'>
type SizeTarget = { setSize: (width: number, height: number) => void }

export interface SceneViewportSize {
  width: number
  height: number
}

/** Initial renderer setup uses a full-size fallback while a resize uses a minimal surface. */
export function resolveSceneViewportSize(
  container: ViewportContainer,
  mode: 'initial' | 'resize',
): SceneViewportSize {
  return {
    width: Math.max(container.clientWidth || (mode === 'initial' ? 800 : 1), 1),
    height: Math.max(container.clientHeight || (mode === 'initial' ? 600 : 1), 1),
  }
}

/** Apply dimensions to the available viewport components in projection, canvas, label order. */
export function applySceneViewportSize(
  { width, height }: SceneViewportSize,
  targets: { camera?: PerspectiveCamera; renderer?: SizeTarget; css2d?: SizeTarget },
): void {
  if (targets.camera) {
    targets.camera.aspect = width / height
    targets.camera.updateProjectionMatrix()
  }
  targets.renderer?.setSize(width, height)
  targets.css2d?.setSize(width, height)
}
