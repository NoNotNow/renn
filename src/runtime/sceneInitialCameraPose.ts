import type { PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { DEFAULT_ROTATION, type CameraConfig } from '@/types/world'
import { eulerToQuaternion } from '@/utils/rotationUtils'

export interface SavedSceneCameraPose {
  position: Vector3
  quaternion: Quaternion
  up: Vector3
}

/** Apply the initial pose in the same precedence as the runtime camera setup. */
export function applyInitialSceneCameraPose(
  cam: PerspectiveCamera,
  currentCameraConfig: CameraConfig | undefined,
  editNavigationMode: boolean,
  sessionSaved: SavedSceneCameraPose | null,
): void {
  const controlMode = currentCameraConfig?.control ?? 'free'
  const useFreePlacement = controlMode === 'free' || editNavigationMode
  const shouldRestoreSession = Boolean(sessionSaved && useFreePlacement)
  const editorPose = currentCameraConfig?.editorFreePose

  if (shouldRestoreSession && sessionSaved) {
    cam.position.copy(sessionSaved.position)
    cam.quaternion.copy(sessionSaved.quaternion)
    cam.up.copy(sessionSaved.up)
  } else if (useFreePlacement && editorPose) {
    const [px, py, pz] = editorPose.position
    cam.position.set(px, py, pz)
    const [qx, qy, qz, qw] = editorPose.quaternion
    cam.quaternion.set(qx, qy, qz, qw)
    cam.up.set(0, 1, 0)
  } else if (currentCameraConfig?.defaultPosition) {
    const [px, py, pz] = currentCameraConfig.defaultPosition
    cam.position.set(px, py, pz)
    const quat = eulerToQuaternion(currentCameraConfig.defaultRotation ?? DEFAULT_ROTATION)
    cam.quaternion.copy(quat)
    cam.up.set(0, 1, 0)
  } else {
    cam.position.set(0, 5, 10)
    cam.lookAt(0, 0, 0)
  }
}
